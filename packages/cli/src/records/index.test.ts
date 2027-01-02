import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Command } from 'commander';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { registerRecordsCommand } from './index.js';

const records = vi.hoisted(() => ({
    saveSeries: vi.fn(),
    listProposals: vi.fn(),
    openMatter: vi.fn(),
    addMatterDocuments: vi.fn(),
    releaseMatter: vi.fn(),
    downloadMatterExport: vi.fn(),
    approveBatch: vi.fn(),
}));
vi.mock('../client.js', () => ({ getClient: async () => ({ store: { records } }) }));

const log = vi.spyOn(console, 'log');
beforeEach(() => {
    log.mockImplementation(() => undefined);
});
afterEach(() => vi.clearAllMocks());

async function run(...args: string[]) {
    const program = new Command();
    registerRecordsCommand(program);
    await program.parseAsync(['records', ...args], { from: 'user' });
}

it('forwards filters, pages and payloads, and prints JSON', async () => {
    records.listProposals.mockResolvedValue({ proposals: [] });
    await run('proposals', 'list', '--series', 'CONTRACT', '--limit', '20');
    expect(records.listProposals).toHaveBeenCalledWith({ series_code: 'CONTRACT', limit: 20 });
    expect(JSON.parse(String(log.mock.calls[0][0]))).toEqual({ proposals: [] });

    await run('matters', 'open', 'Case', '--filter', '{"name":"a"}');
    expect(records.openMatter).toHaveBeenCalledWith({ name: 'Case', filter: { name: 'a' } });
    await run('matters', 'add', 'm1', 'd1', 'd2');
    expect(records.addMatterDocuments).toHaveBeenCalledWith('m1', ['d1', 'd2']);
    await expect(run('series', 'save', '[]')).rejects.toThrow('Expected a JSON object');
});

it('releases a matter and approves a destruction only with --yes', async () => {
    await expect(run('matters', 'release', 'm1')).rejects.toThrow('--yes');
    await expect(run('batches', 'approve', 'b1', '--content-hash', 'h')).rejects.toThrow('--yes');
    expect(records.releaseMatter).not.toHaveBeenCalled();
    expect(records.approveBatch).not.toHaveBeenCalled();

    await run('matters', 'release', 'm1', '--yes');
    expect(records.releaseMatter).toHaveBeenCalledWith('m1');
    await run('batches', 'approve', 'b1', '--content-hash', 'h', '--yes');
    expect(records.approveBatch).toHaveBeenCalledWith('b1', { content_hash: 'h' });
});

it('writes an export to a file', async () => {
    const folder = await mkdtemp(join(tmpdir(), 'records-'));
    try {
        records.downloadMatterExport.mockResolvedValue(new Response('zip'));
        await run('matters', 'download', 'e1', '-o', join(folder, 'e1.zip'));
        expect(await readFile(join(folder, 'e1.zip'), 'utf8')).toBe('zip');
    } finally {
        await rm(folder, { recursive: true });
    }
});
