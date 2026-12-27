import { chmodSync, existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import { join } from 'node:path';
import { hasErrorCode } from '../utils/options.js';
import { readJsonFile } from '../utils/stdio.js';
import type { OnResultCallback } from './commands.js';
import type { ConfigResult } from './config-result.js';
import {
    deleteAuthBundle,
    hasStoredAccessToken,
    isKeyringAvailable,
    readAuthBundle,
    readUsableProfileToken,
    type StoredAuthBundle,
    writeAuthBundle,
    writeRefreshedAuthBundle,
} from './keyring.js';
import { canUseOAuthProfile, discoverCliConfiguration, OAuthUnavailableError, startOAuthSession } from './oauth.js';
import { signInWarnings } from './sign-in-warnings.js';
import { readInlineTokenExpiry, readResultAccessTokenExpiry, readResultRefreshTokenExpiry } from './token-expiry.js';

export function getConfigFile(path?: string) {
    const dir = join(os.homedir(), '.vertesia');
    if (!path || path === '/') {
        return dir;
    } else {
        return join(dir, path);
    }
}

export type Region = 'us1' | 'eu1' | 'jp1' | 'dev1';
export const DEFAULT_REGION: Region = 'us1';
export const AVAILABLE_REGIONS: readonly Region[] = ['us1', 'eu1', 'jp1'];

/**
 * Adds `dev1`, our own cluster rather than a customer deployment. Offered only in dev mode
 * (`Config.isDevMode`, set from the `~/.vertesia/dev` marker), the same gate the dev target
 * choices use. The URL templates below already resolve it (`cloud.dev1`, `api.dev1`,
 * `sts.dev1`).
 */
export const DEV_REGIONS: readonly Region[] = [...AVAILABLE_REGIONS, 'dev1'];

export type ConfigUrlRef = 'local' | 'dev-main' | 'preview' | 'prod' | string;
export function getConfigUrl(value: ConfigUrlRef, region: Region = DEFAULT_REGION): string {
    if (isDevDeploymentTarget(value)) {
        return `https://${value}.ui.dev1.vertesia.io/cli`;
    }
    switch (value) {
        case 'local':
            return 'https://localhost:5173/cli';
        case 'dev-main':
            return 'https://dev-main.ui.dev1.vertesia.io/cli';
        case 'preview':
            return `https://preview.cloud.${region}.vertesia.io/cli`;
        case 'prod':
            return `https://cloud.${region}.vertesia.io/cli`;
        default:
            if (value.startsWith('http://') || value.startsWith('https://')) {
                return value;
            } else {
                throw new InvalidConfigUrlError('Custom targets must be a valid http or https URL.');
            }
    }
}

function isDevDeploymentTarget(value: string): boolean {
    return value.startsWith('dev-');
}
export function getServerUrls(
    value: ConfigUrlRef,
    region: Region = DEFAULT_REGION,
): { studio_server_url: string; zeno_server_url: string; oauth_server_url?: string } {
    if (isDevDeploymentTarget(value)) {
        return {
            studio_server_url: `https://studio-server-${value}.api.dev1.vertesia.io`,
            zeno_server_url: `https://zeno-server-${value}.api.dev1.vertesia.io`,
            oauth_server_url: 'https://sts.dev1.vertesia.io',
        };
    }
    switch (value) {
        case 'local':
            return {
                studio_server_url: 'http://localhost:8091',
                zeno_server_url: 'http://localhost:8092',
                // Local CLI dev still authenticates against the shared dev1 STS.
                oauth_server_url: 'https://sts.dev1.vertesia.io',
            };
        case 'dev-main':
            return {
                studio_server_url: 'https://studio-server-dev-main.api.dev1.vertesia.io',
                zeno_server_url: 'https://zeno-server-dev-main.api.dev1.vertesia.io',
                oauth_server_url: 'https://sts.dev1.vertesia.io',
            };
        case 'preview':
            return {
                studio_server_url: `https://api-preview.${region}.vertesia.io`,
                zeno_server_url: `https://api-preview.${region}.vertesia.io`,
                oauth_server_url: `https://sts-preview.${region}.vertesia.io`,
            };
        case 'prod':
            return {
                studio_server_url: `https://api.${region}.vertesia.io`,
                zeno_server_url: `https://api.${region}.vertesia.io`,
                oauth_server_url: `https://sts.${region}.vertesia.io`,
            };
        default: {
            const custom = parseCustomServerUrls(value);
            if (custom) return custom;
            throw new Error('Unable to detect server urls from custom target.');
        }
    }
}

function parseCustomServerUrls(
    value: string,
): { studio_server_url: string; zeno_server_url: string; oauth_server_url?: string } | undefined {
    if (!value.startsWith('http://') && !value.startsWith('https://')) {
        return undefined;
    }
    let parsed: URL;
    try {
        parsed = new URL(value);
    } catch {
        return undefined;
    }
    const host = parsed.hostname.toLowerCase();
    const origin = parsed.origin;

    const devUiMatch = host.match(/^([a-z0-9-]+)\.ui\.dev1\.vertesia\.io$/);
    if (devUiMatch) {
        const env = devUiMatch[1];
        return {
            studio_server_url: `https://studio-server-${env}.api.dev1.vertesia.io`,
            zeno_server_url: `https://zeno-server-${env}.api.dev1.vertesia.io`,
            oauth_server_url: 'https://sts.dev1.vertesia.io',
        };
    }
    const previewCloudMatch = host.match(/^preview\.cloud\.([a-z0-9-]+)\.vertesia\.io$/);
    if (previewCloudMatch) {
        const r = previewCloudMatch[1];
        return {
            studio_server_url: `https://api-preview.${r}.vertesia.io`,
            zeno_server_url: `https://api-preview.${r}.vertesia.io`,
            oauth_server_url: `https://sts-preview.${r}.vertesia.io`,
        };
    }
    const prodCloudMatch = host.match(/^cloud\.([a-z0-9-]+)\.vertesia\.io$/);
    if (prodCloudMatch) {
        const r = prodCloudMatch[1];
        return {
            studio_server_url: `https://api.${r}.vertesia.io`,
            zeno_server_url: `https://api.${r}.vertesia.io`,
            oauth_server_url: `https://sts.${r}.vertesia.io`,
        };
    }
    const previewApiMatch = host.match(/^api-preview\.([a-z0-9-]+)\.vertesia\.io$/);
    if (previewApiMatch) {
        return {
            studio_server_url: origin,
            zeno_server_url: origin,
            oauth_server_url: `https://sts-preview.${previewApiMatch[1]}.vertesia.io`,
        };
    }
    const prodApiMatch = host.match(/^api\.([a-z0-9-]+)\.vertesia\.io$/);
    if (prodApiMatch) {
        return {
            studio_server_url: origin,
            zeno_server_url: origin,
            oauth_server_url: `https://sts.${prodApiMatch[1]}.vertesia.io`,
        };
    }
    // Custom BYOC / self-hosted gateway URL: use its origin directly for both Studio and Zeno APIs.
    return {
        studio_server_url: origin,
        zeno_server_url: origin,
    };
}

export function getCloudTypeFromConfigUrl(url: string) {
    let parsedUrl: URL;
    try {
        parsedUrl = new URL(url);
    } catch {
        throw new Error('Unknown cloud env type');
    }

    const { hostname, protocol } = parsedUrl;
    if ((protocol === 'http:' || protocol === 'https:') && hostname === 'localhost') {
        return 'staging';
    } else if (hostname.endsWith('.ui.dev1.vertesia.io')) {
        return 'staging';
    } else if (protocol === 'https:' && hostname.startsWith('preview.')) {
        return 'preview';
    } else if (protocol === 'https:' && hostname.startsWith('cloud.')) {
        return 'production';
    } else {
        throw new Error('Unknown cloud env type');
    }
}

export interface Profile {
    name: string;
    config_url: string;
    apikey?: string;
    account: string;
    project: string;
    studio_server_url: string;
    zeno_server_url: string;
    // Optional: when set, the CLI uses this URL directly as the OAuth authorization server
    // (no fallback derivation from studio_server_url). Old profiles without this field keep
    // working via the legacy derivation in oauth.ts.
    oauth_server_url?: string;
    region?: Region;
    session_tags?: string;
}

interface ProfilesData {
    default: string;
    profiles: Profile[];
}

export async function shouldRefreshProfileToken(profile: Profile, thresholdInSeconds = 1) {
    return !(await readUsableProfileToken(profile, thresholdInSeconds));
}

export class ConfigureProfile {
    onResultCallback?: OnResultCallback;
    constructor(
        public config: Config,
        public data: Partial<Profile>,
        public isNew: boolean,
    ) {
        this.data = data;
        this.isNew = !data.name;
    }

    async persistConfigResult(
        result: ConfigResult | undefined,
        options: { requireKeyring?: boolean; previousBundle?: StoredAuthBundle } = {},
    ) {
        if (!result) {
            return;
        }
        const oldName = this.data.name;
        const previousBundle = options.previousBundle ?? (oldName ? await readAuthBundle(oldName) : undefined);
        this.data.name = result.profile;
        this.data.account = result.account;
        this.data.project = result.project;
        this.data.studio_server_url = result.studio_server_url;
        this.data.zeno_server_url = result.zeno_server_url;
        if (result.oauth_server_url) {
            this.data.oauth_server_url = result.oauth_server_url;
        }
        try {
            const write = options.requireKeyring ? writeRefreshedAuthBundle : writeAuthBundle;
            await write(result.profile, {
                accessToken: result.token,
                accessTokenExpiresAt: readResultAccessTokenExpiry(result),
                idToken: result.id_token || previousBundle?.idToken,
                refreshToken: result.refresh_token || previousBundle?.refreshToken,
                refreshTokenExpiresAt: readResultRefreshTokenExpiry(result, previousBundle),
                oauthClientId: result.oauth_client_id || previousBundle?.oauthClientId,
                oauthResource: result.oauth_resource || previousBundle?.oauthResource,
            });
            delete this.data.apikey;
        } catch (error: unknown) {
            const message = error instanceof Error ? error.message : String(error);
            if (options.requireKeyring) {
                throw new Error(`Unable to save refreshed credentials in the native keychain: ${message}`, {
                    cause: error,
                });
            }
            console.warn(
                `Unable to store credentials in the native keychain; falling back to profile file storage: ${message}`,
            );
            this.data.apikey = result.token;
        }
        if (oldName && oldName !== result.profile) {
            await deleteAuthBundle(oldName);
        }
        if (oldName) {
            this.config.remove(oldName, { keepDefault: oldName === result.profile });
        }
        this.config.add(this.data as Profile);
        if (this.isNew) {
            this.config.use(result.profile);
        }
        await this.config.save();
        if (this.onResultCallback) {
            await this.onResultCallback(result);
            this.onResultCallback = undefined;
        }
    }

    async applyConfigResult(result: ConfigResult | undefined, options: { logCompletion?: boolean } = {}) {
        if (!result) {
            console.log('\nAuthentication canceled or failed.');
            process.exit(1);
            return;
        }
        await this.persistConfigResult(result);
        if (options.logCompletion) {
            console.log('\n');
            console.log('Authentication completed.');
            for (const warning of signInWarnings(result)) console.warn(`Warning: ${warning}`);
        }
    }

    async start(onResult?: OnResultCallback, signal?: AbortSignal) {
        this.onResultCallback = onResult;
        if (this.data.config_url) {
            const discovered = await discoverCliConfiguration(this.data.config_url);
            if (discovered) Object.assign(this.data, discovered);
        }
        // The CLI signs in with OAuth only. The browser login it used to fall back to handed it a full user token,
        // and it is retired: the STS refuses it and Studio's /cli page only says to upgrade.
        const endpoint = this.data.studio_server_url ?? this.data.config_url ?? 'this profile';
        if (!canUseOAuthProfile(this.data)) {
            throw new OAuthUnavailableError(oauthRequiredMessage(`no OAuth server is known for ${endpoint}`));
        }
        try {
            const result = await startOAuthSession(
                this.data as Pick<Profile, 'name' | 'studio_server_url' | 'zeno_server_url'> &
                    Partial<Pick<Profile, 'account' | 'config_url' | 'project'>>,
                signal,
            );
            await this.applyConfigResult(result, { logCompletion: true });
        } catch (error: unknown) {
            if (error instanceof OAuthUnavailableError) {
                throw new OAuthUnavailableError(oauthRequiredMessage(error.message), { cause: error });
            }
            throw error;
        }
    }
}

function oauthRequiredMessage(reason: string): string {
    return (
        `Cannot sign in: ${reason.replace(/\.$/, '')}. The Vertesia CLI signs in with OAuth only. ` +
        'Check the server URL of this profile, or that the server runs a Vertesia release with OAuth sign-in.'
    );
}

export class Config {
    current?: Profile;
    profiles: Profile[];
    isDevMode = false;
    explicitProfile = false;
    /** The default written to profiles.json. A per-command `--profile` changes `current` but never this. */
    private defaultName?: string;
    /** The profile a `--profile` override selected; it survives the remove/add of a token refresh. */
    private overrideName?: string;

    constructor(data?: ProfilesData) {
        this.profiles = data?.profiles || [];
        if (data?.default) {
            this.current = this.profiles.find((p) => p.name === data.default);
            this.defaultName = this.current?.name;
        }
    }

    hasProfile(name: string) {
        return this.profiles.some((p) => p.name === name);
    }

    getProfile(name: string) {
        return this.profiles.find((p) => p.name === name);
    }

    use(name: string, options: { explicit?: boolean } = {}) {
        this.current = this.profiles.find((p) => p.name === name);
        if (!this.current) {
            console.error(`No configuration named ${name} found`);
            process.exit(1);
        }
        this.explicitProfile = Boolean(options.explicit);
        if (this.explicitProfile) {
            this.overrideName = name;
        } else {
            this.defaultName = name;
            this.overrideName = undefined;
        }
        return this;
    }

    add(profile: Profile) {
        if (this.profiles.some((p) => p.name === profile.name)) {
            console.error(`A configuration named ${profile.name} already exists`);
        } else {
            this.profiles.push(profile);
        }
        // Keep a `--profile` override per-command: re-adding the refreshed override must not make it the default.
        this.use(profile.name, { explicit: this.overrideName === profile.name });
        return this;
    }

    update(profile: Profile) {
        const existingProfile = this.profiles.find((p) => p.name === profile.name);
        if (existingProfile) {
            Object.assign(existingProfile, profile);
        } else {
            console.error(`Configuration named ${profile.name} doesn't exists`);
        }
        return this;
    }

    replace(existingProfile: Profile, newProfile: Profile) {
        const index = this.profiles.indexOf(existingProfile);
        if (index > -1) {
            this.profiles[index] = newProfile;
        }
        return this;
    }

    /** `keepDefault`: the profile is added back at once, as a token refresh does, and stays the default if it was. */
    remove(name: string, options: { keepDefault?: boolean } = {}) {
        const i = this.profiles.findIndex((p) => p.name === name);
        if (i > -1) {
            this.profiles.splice(i, 1);
            if (this.current?.name === name) {
                this.current = undefined;
            }
            if (this.defaultName === name && !options.keepDefault) {
                this.defaultName = undefined;
            }
        }
        return this;
    }

    createProfile(
        name: string,
        target: ConfigUrlRef,
        region: Region = DEFAULT_REGION,
        refs: Partial<Pick<Profile, 'account' | 'project'>> = {},
    ) {
        const config_url = getConfigUrl(target, region);
        const data: Partial<Profile> = { name, config_url, region, ...readKnownServerUrls(target, region) };
        // `--account` / `--project` pick what the sign-in authorizes; unset, the sign-in result supplies them.
        if (refs.account) data.account = refs.account;
        if (refs.project) data.project = refs.project;
        return new ConfigureProfile(this, data, true);
    }

    updateProfile(name: string) {
        const profile = this.getProfile(name);
        if (!profile) {
            throw new ProfileNotFoundError(`Profile not found: ${name}.`);
        }
        return new ConfigureProfile(this, profile, false);
    }

    createOrUpdateProfile(name: string, target?: ConfigUrlRef): ConfigureProfile {
        const config_url = target && getConfigUrl(target);
        const knownServerUrls = target ? readKnownServerUrls(target) : {};
        const data = this.getProfile(name);
        if (config_url) {
            // create a new profile on config_url
            if (data) {
                throw new ProfileAlreadyExistsError(`Profile ${name} already exists.`);
            } else {
                return new ConfigureProfile(this, { name, config_url, ...knownServerUrls }, true);
            }
        } else {
            // update an existing profile
            if (data) {
                return new ConfigureProfile(this, data, false);
            } else {
                throw new ProfileNotFoundError(`Profile not found: ${name}.`);
            }
        }
    }

    async save() {
        writePrivateJsonFile(getConfigFile('profiles.json'), {
            default: this.defaultName,
            profiles: await Promise.all(
                this.profiles.map(async (profile) => {
                    if (profile.apikey && !(await hasStoredAccessToken(profile.name))) {
                        return profile;
                    }
                    const { apikey, ...safeProfile } = profile;
                    void apikey;
                    return safeProfile;
                }),
            ),
        });
        return this;
    }

    async load() {
        try {
            const stats = statSync(getConfigFile('dev'));
            if (stats.isFile()) {
                this.isDevMode = true;
            }
        } catch (err: unknown) {
            if (!hasErrorCode(err, 'ENOENT')) {
                throw err;
            }
        }
        try {
            const data = readJsonFile(getConfigFile('profiles.json')) as ProfilesData;
            this.profiles = data.profiles;
            let needsSave = false;
            if (isKeyringAvailable()) {
                for (const profile of this.profiles) {
                    if (!profile.apikey) {
                        continue;
                    }
                    const existingBundle = await readAuthBundle(profile.name);
                    if (!existingBundle?.accessToken) {
                        try {
                            await writeAuthBundle(profile.name, {
                                accessToken: profile.apikey,
                                accessTokenExpiresAt: readInlineTokenExpiry(profile.apikey),
                                refreshToken: existingBundle?.refreshToken,
                                refreshTokenExpiresAt: existingBundle?.refreshTokenExpiresAt,
                            });
                        } catch {
                            continue;
                        }
                    }
                    delete profile.apikey;
                    needsSave = true;
                }
            }
            if (data.default) {
                this.current = this.profiles.find((p) => p.name === data.default);
                if (!this.current) {
                    needsSave = true;
                }
            } else {
                this.current = undefined;
            }
            this.defaultName = this.current?.name;
            if (needsSave) {
                await this.save();
            }
        } catch (err: unknown) {
            if (!hasErrorCode(err, 'ENOENT')) {
                throw err;
            }
        }
        return this;
    }
}

/**
 * profiles.json can hold a bearer token (the fallback when no native credential store is available), so the
 * configuration directory and the file are owner-only. The modes are enforced on every write, not only on creation,
 * so that a file or directory created by an older CLI under a permissive umask is tightened before a token lands.
 */
function writePrivateJsonFile(file: string, data: object) {
    const dir = getConfigFile();
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    chmodSync(dir, 0o700);
    if (existsSync(file)) {
        chmodSync(file, 0o600);
    }
    writeFileSync(file, JSON.stringify(data, null, 4), { encoding: 'utf8', mode: 0o600 });
}

export class ProfileAlreadyExistsError extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'ProfileAlreadyExistsError';
    }
}

export class ProfileNotFoundError extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'ProfileNotFoundError';
    }
}

export class InvalidConfigUrlError extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'InvalidConfigUrlError';
    }
}

const config = await new Config().load();

export { config };

function readKnownServerUrls(
    target: ConfigUrlRef,
    region: Region = DEFAULT_REGION,
): Partial<Pick<Profile, 'studio_server_url' | 'zeno_server_url'>> {
    try {
        return getServerUrls(target, region);
    } catch {
        return {};
    }
}
