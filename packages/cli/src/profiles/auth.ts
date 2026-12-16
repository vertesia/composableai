import { AuthRefreshLockError, withProfileAuthLock } from './auth-lock.js';
import type { OnResultCallback } from './commands.js';
import type { ConfigResult } from './config-result.js';
import type { Profile } from './index.js';
import { config } from './index.js';
import { readAuthBundle, readUsableProfileToken, type StoredAuthBundle, selectUsableProfileToken } from './keyring.js';
import { canUseOAuthProfile, refreshOAuthSession } from './oauth.js';

export async function ensureProfileAccessToken(
    profile: Profile,
    onResult?: OnResultCallback,
): Promise<string | undefined> {
    const currentBundle = await readAuthBundle(profile.name);
    const currentToken = selectUsableProfileToken(profile, currentBundle, 30);
    if (currentToken) return currentToken;
    if (!currentBundle?.refreshToken || !canUseOAuthProfile(profile)) return undefined;
    return withProfileAuthLock(profile.name, async () => {
        // Re-read under the lock: another process may have refreshed while we waited.
        const bundle = await readAuthBundle(profile.name);
        const token = selectUsableProfileToken(profile, bundle, 30);
        if (token) {
            return token;
        }
        const result = await refreshProfileAccessTokenUnlocked(profile, bundle, onResult);
        return result?.token;
    });
}

/**
 * Build an authorization callback that resolves the profile access token at call time.
 *
 * Long-running commands (streaming an agent run for hours, tailing a workflow) outlive the access
 * token TTL. Pinning the token captured when the command started makes every later request — and
 * every stream reconnect — fail with 401/403. This callback goes back through the same profile
 * refresh path as `vertesia auth token` on each call, and collapses concurrent callers onto a
 * single refresh.
 */
export function createProfileAuthProvider(profile: Profile): () => Promise<string> {
    let pending: Promise<string | undefined> | undefined;

    return async () => {
        if (!pending) {
            pending = resolveProfileToken(profile).finally(() => {
                pending = undefined;
            });
        }
        const token = await pending;
        if (!token) {
            throw new Error(
                `No auth token is available for profile "${profile.name}". Run \`vertesia auth refresh\` to authenticate again.`,
            );
        }
        return `Bearer ${token}`;
    };
}

async function resolveProfileToken(profile: Profile): Promise<string | undefined> {
    try {
        const token = await ensureProfileAccessToken(profile);
        if (token) {
            return token;
        }
    } catch (error: unknown) {
        // A proactive refresh may fail while the old token is still usable. Never
        // hide the refresh error behind a subsequent request with an expired JWT.
        const token = await readUsableProfileToken(profile, 5).catch(() => undefined);
        if (!token) {
            throw error;
        }
        console.warn(
            `Failed to refresh the access token for profile "${profile.name}": ${
                error instanceof Error ? error.message : String(error)
            }`,
        );
        return token;
    }
    return undefined;
}

export async function refreshProfileAccessToken(
    profile: Profile,
    onResult?: OnResultCallback,
    options: {
        projectId?: string;
    } = {},
): Promise<ConfigResult | undefined> {
    if (!(await canRefreshProfile(profile))) return undefined;
    return withProfileAuthLock(profile.name, async () => {
        const bundle = await readAuthBundle(profile.name);
        return refreshProfileAccessTokenUnlocked(profile, bundle, onResult, options);
    });
}

async function canRefreshProfile(profile: Profile): Promise<boolean> {
    return canUseOAuthProfile(profile) && Boolean((await readAuthBundle(profile.name))?.refreshToken);
}

/** Caller must hold the profile lock until the rotated credentials have been persisted. */
async function refreshProfileAccessTokenUnlocked(
    profile: Profile,
    bundle: StoredAuthBundle | undefined,
    onResult?: OnResultCallback,
    options: { projectId?: string } = {},
): Promise<ConfigResult | undefined> {
    if (!bundle?.refreshToken || !canUseOAuthProfile(profile)) {
        return undefined;
    }

    const result = await refreshOAuthSession(profile, bundle.refreshToken, bundle, options);
    const updater = config.updateProfile(profile.name);
    updater.onResultCallback = onResult;
    await updater.persistConfigResult(result, { requireKeyring: true, previousBundle: bundle });
    return result;
}

export interface RefreshProfileAuthenticationOptions {
    projectId?: string;
    /**
     * `false` only renews the stored sign-in: when that is not possible, throw instead of starting an interactive
     * sign-in, which opens a browser. For callers with nobody at the screen.
     */
    browser?: boolean;
}

export async function refreshProfileAuthentication(
    profileName: string,
    onResult?: OnResultCallback,
    signal?: AbortSignal,
    options: RefreshProfileAuthenticationOptions = {},
): Promise<ConfigResult | undefined> {
    const profile = config.getProfile(profileName);
    if (!profile) {
        throw new Error(`Profile ${profileName} not found.`);
    }
    const withoutBrowser = (reason: string) =>
        new Error(
            `Could not renew the sign-in of profile "${profileName}" without a browser: ${reason} ` +
                `Run \`vertesia auth login ${profileName}\` to sign in again.`,
        );

    try {
        const refreshed = await refreshProfileAccessToken(profile, onResult, options);
        if (refreshed) {
            logRefreshSuccess(profileName, refreshed);
            return refreshed;
        }
    } catch (error) {
        // Without coordination we cannot safely start another credential writer.
        if (error instanceof AuthRefreshLockError) throw error;
        if (options.projectId) {
            throw error;
        }
        const message = error instanceof Error ? error.message : String(error);
        if (options.browser === false) throw withoutBrowser(message);
        console.error(message);
        console.error('Falling back to interactive authentication.');
    }
    if (options.browser === false) {
        throw withoutBrowser('it has no stored refresh token, or cannot renew one for this endpoint.');
    }

    if (options.projectId) {
        throw new Error(
            'Project switching requires a stored OAuth refresh token. Run `vertesia auth refresh` without --project to authenticate again.',
        );
    }
    if (canUseOAuthProfile(profile) && !(await readAuthBundle(profile.name))?.refreshToken) {
        // Without this, a refresh that opens the browser looks like the CLI ignoring the stored login.
        console.log(
            `Profile "${profileName}" has no stored refresh token, so it has to sign in again. ` +
                'Tick "Renew access" on the approval page to let this profile renew itself from now on.',
        );
    }

    const updater = config.updateProfile(profileName);
    await updater.start(onResult, signal);
    return undefined;
}

function logRefreshSuccess(profileName: string, result: ConfigResult): void {
    const expiresAtMs =
        typeof result.access_token_expires_at === 'number'
            ? result.access_token_expires_at
            : typeof result.expires_in === 'number'
              ? Date.now() + result.expires_in * 1000
              : undefined;
    const suffix = expiresAtMs ? ` (expires ${new Date(expiresAtMs).toISOString()})` : '';
    console.log(`Refreshed access token for profile "${profileName}"${suffix}.`);
}

export async function refreshCurrentProfileAuthentication(
    onResult?: OnResultCallback,
    signal?: AbortSignal,
    options: RefreshProfileAuthenticationOptions = {},
): Promise<ConfigResult | undefined> {
    if (!config.current) {
        console.log('No profile is selected. Run `vertesia profiles use <name>` to select a profile');
        process.exit(1);
    }
    return refreshProfileAuthentication(config.current.name, onResult, signal, options);
}
