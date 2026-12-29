import { Readable } from 'node:stream';
import { ApplicationFailure, CancelledFailure, log } from '@temporalio/activity';
import { MockActivityEnvironment } from '@temporalio/testing';
import type { VertesiaClient } from '@vertesia/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { saveAgentArtifact } from './storage.js';

function clientWithUpload(uploadFile: () => Promise<string>) {
    return { files: { uploadFile } } as unknown as VertesiaClient;
}

function save(client: VertesiaClient) {
    return saveAgentArtifact(client, 'tools.json', Readable.from(['{}']), 'application/json', 'run-1');
}

afterEach(() => {
    vi.restoreAllMocks();
});

describe('saveAgentArtifact', () => {
    it('logs a failed upload and fails without retry', async () => {
        const error = vi.spyOn(log, 'error');
        const client = clientWithUpload(() => Promise.reject(new Error('upload refused')));

        const failure = await new MockActivityEnvironment().run(save, client).catch((err: unknown) => err);

        expect(failure).toBeInstanceOf(ApplicationFailure);
        expect(failure).toMatchObject({ type: 'SaveAgentArtifactError', nonRetryable: true });
        expect(error).toHaveBeenCalledTimes(1);
    });

    it('throws the cancellation without an error log when the activity was cancelled during the upload', async () => {
        const error = vi.spyOn(log, 'error');
        const env = new MockActivityEnvironment();
        const client = clientWithUpload(async () => {
            env.cancel();
            throw new Error('Failed to connect to server: The activity was cancelled');
        });

        await expect(env.run(save, client)).rejects.toBeInstanceOf(CancelledFailure);
        expect(error).not.toHaveBeenCalled();
    });
});
