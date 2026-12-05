import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MockActivityEnvironment } from '@temporalio/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { markdownWithPandoc } from './pandoc.js';

const originalPath = process.env.PATH;
const originalLog = process.env.PANDOC_TEST_LOG;
let testDirectory: string;
let logPath: string;

async function lines(): Promise<string[]> {
    try {
        return (await readFile(logPath, 'utf8')).trim().split('\n').filter(Boolean);
    } catch {
        return [];
    }
}

async function waitForLine(expected: string): Promise<void> {
    const deadline = Date.now() + 2_000;
    while (Date.now() < deadline) {
        if ((await lines()).includes(expected)) return;
        await new Promise((resolve) => setTimeout(resolve, 10));
    }
    throw new Error(`Timed out waiting for ${expected}`);
}

async function resetLog(): Promise<void> {
    await writeFile(logPath, '');
}

function createEnv(): MockActivityEnvironment {
    return new MockActivityEnvironment({ startToCloseTimeoutMs: 60_000 });
}

describe('markdownWithPandoc concurrency', () => {
    beforeAll(async () => {
        testDirectory = await mkdtemp(join(tmpdir(), 'pandoc-concurrency-'));
        logPath = join(testDirectory, 'events.log');
        const executable = join(testDirectory, 'pandoc');
        await writeFile(
            executable,
            `#!/usr/bin/env node
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
const args = process.argv.slice(2);
const outIdx = args.indexOf('-o');
const outputFile = outIdx >= 0 ? args[outIdx + 1] : undefined;
const inputFile = args[args.length - 1];
const input = readFileSync(inputFile, 'utf8');
const [behavior, id] = input.trim().split(':');
const record = (event) => appendFileSync(process.env.PANDOC_TEST_LOG, event + ':' + id + '\\n');
if (behavior === 'running') {
    const keepAlive = setInterval(() => {}, 1_000);
    process.on('SIGTERM', () => {
        record('signal');
        setTimeout(() => {
            clearInterval(keepAlive);
            record('close');
            process.exit(143);
        }, 100);
    });
    record('start');
} else if (behavior === 'unicode') {
    record('start');
    writeFileSync(outputFile, 'A😀B', 'utf8');
    record('close');
} else {
    record('start');
    setTimeout(() => {
        record('close');
        if (behavior === 'error') {
            process.exit(2);
            return;
        }
        writeFileSync(outputFile, id, 'utf8');
    }, behavior === 'slow' ? 100 : 0);
}
`,
        );
        await chmod(executable, 0o755);
        process.env.PATH = `${testDirectory}:${originalPath ?? ''}`;
        process.env.PANDOC_TEST_LOG = logPath;
    });

    afterAll(async () => {
        process.env.PATH = originalPath;
        if (originalLog === undefined) delete process.env.PANDOC_TEST_LOG;
        else process.env.PANDOC_TEST_LOG = originalLog;
        await rm(testDirectory, { recursive: true, force: true });
    });

    it('runs only one Pandoc process at a time', async () => {
        await resetLog();
        const first = createEnv().run(markdownWithPandoc, Buffer.from('slow:first'), 'plain');
        await waitForLine('start:first');
        const second = createEnv().run(markdownWithPandoc, Buffer.from('fast:second'), 'plain');

        await expect(first).resolves.toBe('first');
        await expect(second).resolves.toBe('second');
        expect(await lines()).toEqual(['start:first', 'close:first', 'start:second', 'close:second']);
    });

    it('preserves multibyte UTF-8 characters', async () => {
        await resetLog();
        await expect(createEnv().run(markdownWithPandoc, Buffer.from('unicode:unicode'), 'plain')).resolves.toBe(
            'A😀B',
        );
    });

    it('does not spawn work canceled while queued', async () => {
        await resetLog();
        const first = createEnv().run(markdownWithPandoc, Buffer.from('slow:first'), 'plain');
        await waitForLine('start:first');
        const queuedEnv = createEnv();
        const queued = queuedEnv.run(markdownWithPandoc, Buffer.from('fast:queued'), 'plain');
        const rejection = queued.catch((error: unknown) => error);
        queuedEnv.cancel();

        await first;
        await expect(rejection).resolves.toBeTruthy();
        expect(await lines()).toEqual(['start:first', 'close:first']);
    });

    it('waits for a canceled child to close before releasing the slot', async () => {
        await resetLog();
        const runningEnv = createEnv();
        const running = runningEnv.run(markdownWithPandoc, Buffer.from('running:running'), 'plain');
        const rejection = running.catch((error: unknown) => error);
        await waitForLine('start:running');
        runningEnv.cancel();
        const after = createEnv().run(markdownWithPandoc, Buffer.from('fast:after'), 'plain');

        await expect(rejection).resolves.toBeTruthy();
        await expect(after).resolves.toBe('after');
        expect(await lines()).toEqual([
            'start:running',
            'signal:running',
            'close:running',
            'start:after',
            'close:after',
        ]);
    });

    it('releases the slot after a failed child closes', async () => {
        await resetLog();
        const failing = createEnv().run(markdownWithPandoc, Buffer.from('error:failing'), 'plain');
        const rejection = failing.catch((error: unknown) => error);
        await waitForLine('start:failing');
        const after = createEnv().run(markdownWithPandoc, Buffer.from('fast:after'), 'plain');

        await expect(rejection).resolves.toBeInstanceOf(Error);
        await expect(after).resolves.toBe('after');
        expect(await lines()).toEqual(['start:failing', 'close:failing', 'start:after', 'close:after']);
    });
});
