import { Command } from 'commander';
import { afterEach, expect, it, vi } from 'vitest';
import { registerAppSourceTokenCommand } from './source-token.js';

const mocks = vi.hoisted(() => ({ createGithubSourceToken: vi.fn() }));
vi.mock('../client.js', () => ({ getClient: async () => ({ apps: mocks }) }));

afterEach(() => vi.restoreAllMocks());

it.each([false, true])('prints source credentials with json=%s', async (json) => {
    const result = {
        token: 'test-secret',
        expires_at: '2026-12-10T12:00:00Z',
        repository: 'example/tools',
        repository_url: 'https://github.com/example/tools.git',
    };
    mocks.createGithubSourceToken.mockResolvedValue(result);
    const output = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const program = new Command().exitOverride();
    registerAppSourceTokenCommand(program.command('apps'), program);
    await program.parseAsync(['apps', 'source-token', 'target-app', ...(json ? ['--json'] : [])], { from: 'user' });
    expect(mocks.createGithubSourceToken).toHaveBeenLastCalledWith('target-app');
    expect(output).toHaveBeenCalledWith(json ? JSON.stringify(result, null, 2) : result.token);
});

it('propagates authorization failures without printing credentials', async () => {
    mocks.createGithubSourceToken.mockRejectedValue(new Error('403 Forbidden'));
    const output = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const program = new Command().exitOverride();
    registerAppSourceTokenCommand(program.command('apps'), program);
    await expect(program.parseAsync(['apps', 'source-token', 'target-app'], { from: 'user' })).rejects.toThrow('403');
    expect(output).not.toHaveBeenCalled();
});
