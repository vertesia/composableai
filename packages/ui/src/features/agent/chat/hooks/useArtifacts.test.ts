import { renderHook, waitFor } from '@testing-library/react';
import type { VertesiaClient } from '@vertesia/client';
import { describe, expect, it, vi } from 'vitest';
import { useArtifacts } from './useArtifacts.js';

function clientListing(listing: { files: string[]; items?: { path: string; version?: string }[] }) {
    return { files: { list: vi.fn().mockResolvedValue(listing) } } as unknown as VertesiaClient;
}

describe('useArtifacts', () => {
    it('keys the listed versions by run-relative path', async () => {
        const client = clientListing({
            files: ['bucket/agents/run-1/out/report.pdf', 'bucket/agents/run-1/notes.md'],
            items: [
                { path: 'bucket/agents/run-1/out/report.pdf', version: '17' },
                { path: 'bucket/agents/run-1/notes.md' },
            ],
        });

        const { result } = renderHook(() => useArtifacts(client, 'run-1'));

        await waitFor(() => expect(result.current.flatFiles).toEqual(['out/report.pdf', 'notes.md']));
        expect(client.files.list).toHaveBeenCalledWith('agents/run-1/');
        expect(result.current.versions).toEqual({ 'out/report.pdf': '17' });
    });

    it('lists the paths of a server that sends no items, without versions', async () => {
        const client = clientListing({ files: ['bucket/agents/run-1/out/report.pdf'] });

        const { result } = renderHook(() => useArtifacts(client, 'run-1'));

        await waitFor(() => expect(result.current.flatFiles).toEqual(['out/report.pdf']));
        expect(result.current.versions).toEqual({});
    });
});
