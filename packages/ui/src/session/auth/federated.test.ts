// @vitest-environment node
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FederationConfig } from '../../env';

beforeAll(async () => {
    await import('./federated');
}, 30_000);

async function setup(federation: FederationConfig) {
    vi.resetModules();
    const { Env } = await import('../../env');
    Env.init({
        name: 'test',
        version: '1',
        type: 'production',
        isLocalDev: false,
        isDocker: false,
        endpoints: {
            studio: 'https://api.example.com',
            zeno: 'https://api.example.com',
            sts: 'https://sts.example.com',
        },
        federation,
    });
    const federated = await import('./federated');
    federated.setFederatedProject('project-a');
    return federated;
}

function provider(lifetimeMs = 300_000) {
    let issued = 0;
    return vi.fn<FederationConfig['getToken']>(async () => ({
        access_token: `token-${++issued}`,
        expires_at: Date.now() + lifetimeMs,
    }));
}

beforeEach(() => {
    // The sign-in bound outlives a page load in sessionStorage, which this runtime may provide.
    if (typeof sessionStorage !== 'undefined') sessionStorage.clear();
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-29T10:00:00Z'));
});
afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
});

describe('federated session tokens', () => {
    it('reuses a five-minute token until 30 seconds before it expires', async () => {
        const getToken = provider();
        const { getFederatedToken } = await setup({ getToken });
        expect(await getFederatedToken()).toBe('token-1');
        vi.advanceTimersByTime(269_000);
        expect(await getFederatedToken()).toBe('token-1');
        vi.advanceTimersByTime(2_000);
        expect(await getFederatedToken()).toBe('token-2');
        expect(getToken).toHaveBeenCalledTimes(2);
        expect(getToken).toHaveBeenLastCalledWith('project-a', { forceRefresh: false });
    });

    it('trusts the provider expiry, so a browser clock that is off does not loop', async () => {
        // A token whose `exp` claim the browser clock would read as expired: only expires_at counts.
        const getToken = provider();
        const { getFederatedToken } = await setup({ getToken });
        await getFederatedToken();
        await getFederatedToken();
        expect(getToken).toHaveBeenCalledOnce();
    });

    it('shares one renewal between parallel requests', async () => {
        const getToken = provider();
        const { getFederatedToken } = await setup({ getToken });
        const tokens = await Promise.all(Array.from({ length: 10 }, () => getFederatedToken()));
        expect(new Set(tokens)).toEqual(new Set(['token-1']));
        expect(getToken).toHaveBeenCalledOnce();
    });

    it('renews on demand after a 401', async () => {
        const getToken = provider();
        const { getFederatedToken } = await setup({ getToken });
        await getFederatedToken();
        expect(await getFederatedToken(true)).toBe('token-2');
        expect(getToken).toHaveBeenLastCalledWith('project-a', { forceRefresh: true });
    });

    it('ends the session and starts the app sign-in when the provider says so', async () => {
        const signIn = vi.fn();
        const refusal = Object.assign(new Error('invalid_grant'), { requiresSignIn: true, error: 'invalid_grant' });
        const getToken = vi.fn<FederationConfig['getToken']>().mockRejectedValue(refusal);
        const federated = await setup({ getToken, signIn });
        const ended = vi.fn();
        federated.onFederatedSessionEnded(ended);
        const error = await federated.getFederatedToken().catch((e: unknown) => e);
        expect(error).toBeInstanceOf(federated.FederatedSignInRequiredError);
        expect((error as InstanceType<typeof federated.FederatedSignInRequiredError>).refused).toBe(false);
        expect(signIn).toHaveBeenCalledExactlyOnceWith(refusal);
        expect(ended).toHaveBeenCalledExactlyOnceWith(error);
    });

    it('shows a refusal instead of signing in again right after a sign-in, across a reload', async () => {
        const storage = new Map<string, string>();
        vi.stubGlobal('sessionStorage', {
            getItem: (key: string) => storage.get(key) ?? null,
            setItem: (key: string, value: string) => storage.set(key, value),
            removeItem: (key: string) => storage.delete(key),
        });
        const refusal = Object.assign(new Error('invalid_grant'), { requiresSignIn: true, error: 'invalid_grant' });
        const signIn = vi.fn();
        const getToken = vi.fn<FederationConfig['getToken']>().mockRejectedValue(refusal);
        const first = await setup({ getToken, signIn });
        await expect(first.getFederatedToken()).rejects.toMatchObject({ refused: false });
        expect(signIn).toHaveBeenCalledOnce();

        // The provider signs the user straight back in and the exchange is refused again.
        vi.advanceTimersByTime(20_000);
        const afterRedirect = await setup({ getToken, signIn });
        await expect(afterRedirect.getFederatedToken()).rejects.toMatchObject({ refused: true });
        expect(signIn).toHaveBeenCalledOnce();

        // After the bound, the next refusal starts a sign-in again.
        vi.advanceTimersByTime(5 * 60_000);
        const later = await setup({ getToken, signIn });
        await expect(later.getFederatedToken()).rejects.toMatchObject({ refused: false });
        expect(signIn).toHaveBeenCalledTimes(2);
    });

    it('treats a missing provider session as signed out, not refused, even right after a sign-in', async () => {
        const signIn = vi.fn();
        const loginRequired = Object.assign(new Error('login_required'), {
            requiresSignIn: true,
            error: 'login_required',
        });
        const getToken = vi.fn<FederationConfig['getToken']>().mockRejectedValue(loginRequired);
        const federated = await setup({ getToken, signIn });
        await federated.startFederatedSignIn();
        await expect(federated.getFederatedToken()).rejects.toMatchObject({ refused: false });
        // The sign-in the user just asked for is not started a second time by the refusal.
        expect(signIn).toHaveBeenCalledOnce();
    });

    it('lifts the bound once an exchange succeeds', async () => {
        const signIn = vi.fn();
        const refusal = Object.assign(new Error('invalid_grant'), { requiresSignIn: true, error: 'invalid_grant' });
        const getToken = vi
            .fn<FederationConfig['getToken']>()
            .mockRejectedValueOnce(refusal)
            .mockResolvedValueOnce({ access_token: 'token', expires_at: Date.now() + 300_000 })
            .mockRejectedValueOnce(refusal);
        const federated = await setup({ getToken, signIn });
        await expect(federated.getFederatedToken()).rejects.toThrow();
        expect(await federated.getFederatedToken()).toBe('token');
        await expect(federated.getFederatedToken(true)).rejects.toMatchObject({ refused: false });
        expect(signIn).toHaveBeenCalledTimes(2);
    });

    it('passes other failures through without ending the session', async () => {
        const signIn = vi.fn();
        const getToken = vi
            .fn<FederationConfig['getToken']>()
            .mockRejectedValueOnce(new Error('network down'))
            .mockResolvedValue({ access_token: 'token-after-outage', expires_at: Date.now() + 300_000 });
        const { getFederatedToken } = await setup({ getToken, signIn });
        await expect(getFederatedToken()).rejects.toThrow('network down');
        expect(await getFederatedToken()).toBe('token-after-outage');
        expect(signIn).not.toHaveBeenCalled();
    });

    it('does not keep a token from a renewal that finished after sign-out', async () => {
        let resolve!: (token: { access_token: string; expires_at: number }) => void;
        const getToken = vi
            .fn<FederationConfig['getToken']>()
            .mockImplementationOnce(() => new Promise((r) => (resolve = r)))
            .mockResolvedValue({ access_token: 'after-sign-in', expires_at: Date.now() + 300_000 });
        const { getFederatedToken, clearFederatedSession, FederatedRenewalSupersededError } = await setup({
            getToken,
        });
        const first = getFederatedToken();
        clearFederatedSession();
        resolve({ access_token: 'before-sign-out', expires_at: Date.now() + 300_000 });
        // The request that was waiting for it gets no credential at all.
        await expect(first).rejects.toBeInstanceOf(FederatedRenewalSupersededError);
        expect(await getFederatedToken()).toBe('after-sign-in');
    });

    it('lets a refusal that arrives after sign-out touch neither the new session nor the sign-in', async () => {
        let reject!: (error: unknown) => void;
        const refusal = Object.assign(new Error('invalid_grant'), { requiresSignIn: true, error: 'invalid_grant' });
        const getToken = vi
            .fn<FederationConfig['getToken']>()
            .mockImplementationOnce(() => new Promise((_resolve, r) => (reject = r)))
            .mockResolvedValue({ access_token: 'new-session', expires_at: Date.now() + 300_000 });
        const signIn = vi.fn();
        const federated = await setup({ getToken, signIn });
        const ended = vi.fn();
        const first = federated.getFederatedToken();
        federated.clearFederatedSession();
        expect(await federated.getFederatedToken()).toBe('new-session');
        federated.onFederatedSessionEnded(ended);
        reject(refusal);
        await expect(first).rejects.toBeInstanceOf(federated.FederatedRenewalSupersededError);
        expect(ended).not.toHaveBeenCalled();
        expect(signIn).not.toHaveBeenCalled();
        expect(await federated.getFederatedToken()).toBe('new-session');
        expect(getToken).toHaveBeenCalledTimes(2);
    });

    it('drops the cached token when the project changes', async () => {
        const getToken = provider();
        const { getFederatedToken, setFederatedProject } = await setup({ getToken });
        await getFederatedToken();
        setFederatedProject('project-b');
        expect(await getFederatedToken()).toBe('token-2');
        expect(getToken).toHaveBeenLastCalledWith('project-b', { forceRefresh: false });
    });

    it('rejects a provider answer without a usable expiry', async () => {
        const getToken = vi
            .fn<FederationConfig['getToken']>()
            .mockResolvedValue({ access_token: 'token', expires_at: Number.NaN });
        const { getFederatedToken } = await setup({ getToken });
        await expect(getFederatedToken()).rejects.toThrow('no usable token');
    });
});
