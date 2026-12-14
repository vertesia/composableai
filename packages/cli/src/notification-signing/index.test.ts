import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { registerNotificationSigningCommand } from './index.js';

const mocks = vi.hoisted(() => ({
    retrieve: vi.fn(),
    rotateSecret: vi.fn(),
    disable: vi.fn(),
    getClient: vi.fn(),
}));
vi.mock('../client.js', () => ({ getClient: mocks.getClient }));

async function command(...args: string[]) {
    const program = new Command().exitOverride();
    registerNotificationSigningCommand(program);
    await program.parseAsync(['notification-signing', ...args], { from: 'user' });
}

beforeEach(() => {
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    mocks.getClient.mockResolvedValue({ notificationSigning: mocks });
    mocks.rotateSecret.mockResolvedValue({ signing: { enabled: true }, secret: 'whsec_x' });
});
afterEach(() => {
    vi.restoreAllMocks();
    vi.clearAllMocks();
});

describe('notification-signing CLI', () => {
    it('shows the signing', async () => {
        await command('get');
        expect(mocks.retrieve).toHaveBeenCalledOnce();
    });

    it('rotates the secret and prints it', async () => {
        await command('rotate-secret');
        expect(mocks.rotateSecret).toHaveBeenCalledOnce();
        expect(console.log).toHaveBeenCalledWith(expect.stringContaining('whsec_x'));
    });

    it('turns signing off only with --yes', async () => {
        await expect(command('disable')).rejects.toThrow('--yes');
        expect(mocks.disable).not.toHaveBeenCalled();
        await command('disable', '--yes');
        expect(mocks.disable).toHaveBeenCalledOnce();
    });
});
