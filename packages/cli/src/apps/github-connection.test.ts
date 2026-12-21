import { Command } from 'commander';
import { afterEach, expect, it, vi } from 'vitest';
import { registerAppGithubConnectionCommands } from './github-connection.js';

const api = vi.hoisted(() => ({
    getGithubConnection: vi.fn(),
    selectGithubConnection: vi.fn(),
    disconnectGithubConnection: vi.fn(),
}));
vi.mock('../client.js', () => ({ getClient: async () => ({ apps: api }) }));
afterEach(() => vi.restoreAllMocks());

it.each([
    { args: ['status', 'my-app'], method: 'getGithubConnection' as const, expected: ['my-app'] },
    {
        args: ['select', 'my-app', 'connection-id'],
        method: 'selectGithubConnection' as const,
        expected: ['my-app', 'connection-id'],
    },
    { args: ['disconnect', 'my-app'], method: 'disconnectGithubConnection' as const, expected: ['my-app'] },
])('routes $args to the SDK and prints metadata as JSON', async ({ args, method, expected }) => {
    const status = { connections: [], can_read: false, can_write: false, access_error: 'Connect GitHub' };
    api[method].mockResolvedValue(status);
    const output = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const program = new Command().exitOverride();
    registerAppGithubConnectionCommands(program.command('apps'), program);
    await program.parseAsync(['apps', 'github-connection', ...args, '--json'], { from: 'user' });
    expect(api[method]).toHaveBeenLastCalledWith(...expected);
    expect(output).toHaveBeenCalledWith(JSON.stringify(status, null, 2));
});
