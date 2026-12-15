import type { VertesiaClient } from '@vertesia/client';
import type { AgentRun } from '@vertesia/common';
import { describe, expect, it, vi } from 'vitest';
import { retrieveAgentRunShared } from './sharedReads';

function deferred<T>() {
    let resolve!: (value: T) => void;
    let reject!: (reason: unknown) => void;
    const promise = new Promise<T>((res, rej) => {
        resolve = res;
        reject = rej;
    });
    return { promise, resolve, reject };
}

function clientWith(retrieve: (id: string) => Promise<AgentRun>): VertesiaClient {
    return { agents: { retrieve } } as unknown as VertesiaClient;
}

describe('retrieveAgentRunShared', () => {
    it('shares one request between simultaneous reads of the same run', async () => {
        const pending = deferred<AgentRun>();
        const retrieve = vi.fn(() => pending.promise);
        const client = clientWith(retrieve);

        const first = retrieveAgentRunShared(client, 'run-1');
        const second = retrieveAgentRunShared(client, 'run-1');
        pending.resolve({ id: 'run-1' } as AgentRun);

        await expect(first).resolves.toEqual({ id: 'run-1' });
        await expect(second).resolves.toEqual({ id: 'run-1' });
        expect(retrieve).toHaveBeenCalledTimes(1);
    });

    it('fetches again once the earlier request has settled', async () => {
        const retrieve = vi.fn((id: string) => Promise.resolve({ id } as AgentRun));
        const client = clientWith(retrieve);

        await retrieveAgentRunShared(client, 'run-1');
        await retrieveAgentRunShared(client, 'run-1');

        expect(retrieve).toHaveBeenCalledTimes(2);
    });

    it('lets a read after a failure try again', async () => {
        const retrieve = vi
            .fn<(id: string) => Promise<AgentRun>>()
            .mockRejectedValueOnce(new Error('offline'))
            .mockResolvedValueOnce({ id: 'run-1' } as AgentRun);
        const client = clientWith(retrieve);

        await expect(retrieveAgentRunShared(client, 'run-1')).rejects.toThrow('offline');
        await expect(retrieveAgentRunShared(client, 'run-1')).resolves.toEqual({ id: 'run-1' });
    });

    it('keeps runs and clients apart', async () => {
        const retrieve = vi.fn((id: string) => Promise.resolve({ id } as AgentRun));
        const client = clientWith(retrieve);
        const otherClient = clientWith(retrieve);

        await Promise.all([
            retrieveAgentRunShared(client, 'run-1'),
            retrieveAgentRunShared(client, 'run-2'),
            retrieveAgentRunShared(otherClient, 'run-1'),
        ]);

        expect(retrieve).toHaveBeenCalledTimes(3);
    });
});
