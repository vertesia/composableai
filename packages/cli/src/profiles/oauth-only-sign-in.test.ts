import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ discover: vi.fn(), startOAuth: vi.fn() }));

vi.mock('./oauth.js', async (importOriginal) => {
    const actual = await importOriginal<typeof import('./oauth.js')>();
    return { ...actual, discoverCliConfiguration: mocks.discover, startOAuthSession: mocks.startOAuth };
});

const { Config, ConfigureProfile } = await import('./index.js');
const { OAuthUnavailableError } = await import('./oauth.js');

describe('ConfigureProfile.start', () => {
    beforeEach(() => {
        mocks.discover.mockReset().mockResolvedValue(undefined);
        mocks.startOAuth.mockReset();
    });

    // A custom URL on a server too old for discovery used to open Studio's /cli page instead.
    it('fails with a clear error when no OAuth server is known, instead of the retired browser login', async () => {
        const profile = new ConfigureProfile(new Config(), { config_url: 'https://studio.example.test/cli' }, true);

        const started = profile.start();

        await expect(started).rejects.toBeInstanceOf(OAuthUnavailableError);
        await expect(started).rejects.toThrow(/signs in with OAuth only/);
        expect(mocks.startOAuth).not.toHaveBeenCalled();
    });

    it('says why when the OAuth server cannot be reached, keeping the cause', async () => {
        const unreachable = new OAuthUnavailableError('OAuth discovery is not reachable at https://sts.example.test.');
        mocks.startOAuth.mockRejectedValue(unreachable);
        const profile = new ConfigureProfile(
            new Config(),
            {
                name: 'custom',
                studio_server_url: 'https://api.example.test',
                zeno_server_url: 'https://api.example.test',
                oauth_server_url: 'https://sts.example.test',
            },
            false,
        );

        const error = await profile.start().catch((caught: unknown) => caught);

        expect(error).toBeInstanceOf(OAuthUnavailableError);
        expect((error as Error).message).toContain('OAuth discovery is not reachable at https://sts.example.test');
        expect((error as Error).message).toContain('signs in with OAuth only');
        expect((error as Error).cause).toBe(unreachable);
    });
});
