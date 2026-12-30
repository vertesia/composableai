import { Command } from 'commander';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { registerSchedulesCommand } from './index.js';

const list = vi.hoisted(() => vi.fn());
vi.mock('../client.js', () => ({ getClient: async () => ({ store: { schedules: { list } } }) }));

const schedule = {
    id: 'schedule-1',
    name: 'Nightly',
    enabled: false,
    interaction_name: 'InvoiceAgent',
    cron_expression: '0 0 * * *',
};

const log = vi.spyOn(console, 'log');
beforeEach(() => {
    log.mockImplementation(() => undefined);
    list.mockResolvedValue([schedule]);
});
afterEach(() => vi.clearAllMocks());

async function run(...args: string[]) {
    const program = new Command();
    registerSchedulesCommand(program);
    await program.parseAsync(['schedules', 'list', ...args], { from: 'user' });
}

it('lists every schedule without options, one per line', async () => {
    await run();
    expect(list).toHaveBeenCalledWith({ enabled: undefined });
    expect(log.mock.calls).toEqual([['schedule-1\tpaused\tNightly\tInvoiceAgent\t0 0 * * * (UTC)']]);
});

it('forwards the filters and prints JSON', async () => {
    await run('--name', 'night', '--target', 'process', '--status', 'paused', '--process', 'p1', 'p2', '--json');
    expect(list).toHaveBeenCalledWith({ name: 'night', target: 'process', enabled: false, process: ['p1', 'p2'] });
    expect(JSON.parse(String(log.mock.calls[0][0]))).toEqual([schedule]);
});
