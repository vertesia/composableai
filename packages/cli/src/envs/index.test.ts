import { Command } from 'commander';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { registerEnvsCommand } from './index.js';

const mocks = vi.hoisted(() => ({ getSpend: vi.fn(), setSpendLimit: vi.fn(), removeSpendLimit: vi.fn() }));
vi.mock('../client.js', () => ({
    getClient: async () => ({ environments: mocks }),
}));
afterEach(() => {
    vi.restoreAllMocks();
    vi.clearAllMocks();
});

const status = {
    environment_id: 'env',
    month: '2026-12',
    month_spent_usd: 3.5,
    monthly_limit_usd: 20,
    unpriced_calls: 0,
    limit_reached: false,
};

async function command(...args: string[]) {
    const program = new Command();
    registerEnvsCommand(program);
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    await program.parseAsync(['envs', ...args], { from: 'user' });
}

describe('envs spend-limit CLI', () => {
    it('sets the monthly limit in US dollars', async () => {
        mocks.setSpendLimit.mockResolvedValue(status);
        await command('spend-limit', 'env', '20');
        expect(mocks.setSpendLimit).toHaveBeenCalledWith('env', { monthly_limit_usd: 20 });
    });

    it('rejects a limit that is not a positive amount', async () => {
        await expect(command('spend-limit', 'env', '-5')).rejects.toThrow('Invalid monthly limit');
        await expect(command('spend-limit', 'env', 'ten')).rejects.toThrow('Invalid monthly limit');
        expect(mocks.setSpendLimit).not.toHaveBeenCalled();
    });

    it('prints the spend as JSON', async () => {
        mocks.getSpend.mockResolvedValue(status);
        await command('spend', 'env', '--json');
        expect(JSON.parse(vi.mocked(console.log).mock.calls[0][0])).toEqual(status);
    });

    it('removes the monthly limit', async () => {
        mocks.removeSpendLimit.mockResolvedValue({ ...status, monthly_limit_usd: undefined });
        await command('remove-spend-limit', 'env');
        expect(mocks.removeSpendLimit).toHaveBeenCalledWith('env');
    });
});
