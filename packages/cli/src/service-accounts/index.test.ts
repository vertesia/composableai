import { Command } from 'commander';
import { beforeEach, expect, it, vi } from 'vitest';
import { registerServiceAccountsCommand } from './index.js';

const serviceAccounts = vi.hoisted(() => ({ list: vi.fn(), retrieve: vi.fn(), listConnections: vi.fn() }));
vi.mock('../client.js', () => ({ getClient: async () => ({ serviceAccounts }) }));

async function command(...args: string[]) {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const program = new Command().exitOverride();
    registerServiceAccountsCommand(program);
    await program.parseAsync(['service-accounts', ...args], { from: 'user' });
    return JSON.parse(log.mock.calls.at(-1)?.[0] as string);
}

beforeEach(() => vi.restoreAllMocks());

it('lists the service accounts, shows one, and lists its connections', async () => {
    serviceAccounts.list.mockResolvedValue([{ id: 'sa-1' }]);
    serviceAccounts.retrieve.mockResolvedValue({ id: 'sa-1' });
    serviceAccounts.listConnections.mockResolvedValue([{ id: 'connection-1' }]);
    expect(await command('list')).toEqual([{ id: 'sa-1' }]);
    expect(await command('get', 'sa-1')).toEqual({ id: 'sa-1' });
    expect(await command('connections', 'sa-1')).toEqual([{ id: 'connection-1' }]);
    expect(serviceAccounts.retrieve).toHaveBeenCalledWith('sa-1');
    expect(serviceAccounts.listConnections).toHaveBeenCalledWith('sa-1');
});
