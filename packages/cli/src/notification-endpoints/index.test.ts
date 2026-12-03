import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { registerNotificationEndpointsCommand } from './index.js';

const mocks = vi.hoisted(() => ({
    list: vi.fn(),
    retrieve: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    rotateSecret: vi.fn(),
    verify: vi.fn(),
    delete: vi.fn(),
    getClient: vi.fn(),
}));
vi.mock('../client.js', () => ({ getClient: mocks.getClient }));

async function command(...args: string[]) {
    const program = new Command().exitOverride();
    registerNotificationEndpointsCommand(program);
    await program.parseAsync(['notification-endpoints', ...args], { from: 'user' });
}

beforeEach(() => {
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    mocks.getClient.mockResolvedValue({ notificationEndpoints: mocks });
    mocks.create.mockResolvedValue({ endpoint: { id: 'ep1' }, secret: 'whsec_x' });
});
afterEach(() => {
    vi.restoreAllMocks();
    vi.clearAllMocks();
});

describe('notification-endpoints CLI', () => {
    it('lists and inspects endpoints', async () => {
        await command('list');
        await command('get', 'ep1');
        expect(mocks.list).toHaveBeenCalledOnce();
        expect(mocks.retrieve).toHaveBeenCalledWith('ep1');
    });

    it('registers an endpoint and prints its secret', async () => {
        await command('create', 'https://example.com/hooks', '--name', 'Orders');
        expect(mocks.create).toHaveBeenCalledWith({ url: 'https://example.com/hooks', name: 'Orders' });
        expect(console.log).toHaveBeenCalledWith(expect.stringContaining('whsec_x'));
    });

    it('renames, rotates and verifies', async () => {
        await command('rename', 'ep1', 'Billing');
        await command('rotate-secret', 'ep1');
        await command('verify', 'ep1');
        expect(mocks.update).toHaveBeenCalledWith('ep1', { name: 'Billing' });
        expect(mocks.rotateSecret).toHaveBeenCalledWith('ep1');
        expect(mocks.verify).toHaveBeenCalledWith('ep1');
    });

    it('deletes only with --yes', async () => {
        await expect(command('delete', 'ep1')).rejects.toThrow('--yes');
        expect(mocks.delete).not.toHaveBeenCalled();
        await command('delete', 'ep1', '--yes');
        expect(mocks.delete).toHaveBeenCalledWith('ep1');
    });
});
