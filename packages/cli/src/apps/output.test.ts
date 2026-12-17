import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { shellWord } from '../utils/output.js';
import { registerAppsCommand } from './index.js';

const mocks = vi.hoisted(() => ({ getClient: vi.fn() }));
vi.mock('../client.js', () => ({ getClient: mocks.getClient }));

const task = {
    id: 'blog',
    branch: 'agent/blog',
    source_commit: 'c'.repeat(40),
    task_outcome: {
        state: 'done',
        summary: 'Version v2 holds the work.',
        process_run_id: 'run-1',
        process_run_status: 'completed',
        version: { id: 'rec-2', version_id: 'v2', promoted: false },
    },
};
const scaffold = {
    status: 'completed',
    step: 'done',
    app_id: 'site',
    development_task: { task_id: 'initial', branch: 'agent/initial' },
    initial_version_build: { app_id: 'site', workflow_id: 'AppBuild:1', run_id: 'run-b' },
};
const build = { status: 'completed', step: 'ready', version_id: 'v1', app_url: 'https://apps.example/site/v1/' };

const stdoutIsTTY = process.stdout.isTTY;
function setTerminal(isTTY: boolean | undefined) {
    Object.defineProperty(process.stdout, 'isTTY', { value: isTTY, configurable: true, writable: true });
}
async function command(...args: string[]) {
    const program = new Command().exitOverride().configureOutput({ writeErr: () => undefined });
    registerAppsCommand(program);
    await program.parseAsync(['apps', ...args], { from: 'user' });
}
function printed(): string[] {
    return vi.mocked(console.log).mock.calls.map(([line]) => String(line));
}
function notes(): string[] {
    return vi.mocked(console.error).mock.calls.map(([line]) => String(line));
}

beforeEach(() => {
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    mocks.getClient.mockResolvedValue({
        apps: {
            getDevelopmentTask: vi.fn(async () => task),
            getScaffoldProgress: vi.fn(async () => scaffold),
            getBuildProgress: vi.fn(async () => build),
        },
    });
});
afterEach(() => {
    vi.restoreAllMocks();
    setTerminal(stdoutIsTTY);
});

// Scripts read these commands' JSON from a pipe, as they did before the readable lines were added. The lines (what
// the result means, what to do next) go to stderr then, so a reader of both streams, such as an agent, still gets them.
describe('commands that print readable lines in a terminal, and JSON on stdout with the lines on stderr otherwise', () => {
    const next = 'Next: to make it the version end users get, run: apps builder versions promote rec-2';

    it('development-tasks get', async () => {
        setTerminal(true);
        await command('development-tasks', 'get', 'site', 'blog');
        expect(printed()).toHaveLength(1);
        expect(printed()[0]).toContain('Task: done');
        expect(printed()[0]).toContain(next);
        expect(notes()).toEqual([]);

        vi.mocked(console.log).mockClear();
        setTerminal(undefined);
        await command('development-tasks', 'get', 'site', 'blog');
        expect(printed()).toHaveLength(1);
        expect(JSON.parse(printed()[0])).toEqual(task);
        expect(notes()).toHaveLength(1);
        expect(notes()[0]).toContain('Task: done');
        expect(notes()[0]).toContain(next);

        vi.mocked(console.log).mockClear();
        vi.mocked(console.error).mockClear();
        setTerminal(true);
        await command('development-tasks', 'get', 'site', 'blog', '--json');
        expect(printed()).toHaveLength(1);
        expect(JSON.parse(printed()[0])).toEqual(task);
        expect(notes()[0]).toContain(next);
    });

    it('scaffolds status', async () => {
        const lines = [
            'Scaffold: completed (done)',
            'Development task initial: follow it with apps builder development-tasks get site initial',
            'Template version build: completed (ready), version v1, open it at https://apps.example/site/v1/',
        ];
        setTerminal(true);
        await command('scaffolds', 'status', 'AppScaffold:1', 'run-0');
        expect(printed()[0].split('\n')).toEqual(lines);
        expect(notes()).toEqual([]);

        vi.mocked(console.log).mockClear();
        setTerminal(false);
        await command('scaffolds', 'status', 'AppScaffold:1', 'run-0');
        expect(printed()).toHaveLength(1);
        expect(JSON.parse(printed()[0])).toEqual({ scaffold, build });
        expect(notes()[0].split('\n')).toEqual(lines);
    });
});

describe('shellWord', () => {
    it('quotes a value so a shell passes it as it is', () => {
        expect(shellWord('A blog for $HOME `whoami` !')).toBe("'A blog for $HOME `whoami` !'");
        expect(shellWord("it's")).toBe('"it\'s"');
        expect(shellWord("it's $5")).toBe('"it\'s \\$5"');
    });
});
