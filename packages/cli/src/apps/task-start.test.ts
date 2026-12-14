import { VertesiaClient } from '@vertesia/client';
import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { registerAppsCommand } from './index.js';

const mocks = vi.hoisted(() => ({ getClient: vi.fn() }));
vi.mock('../client.js', () => ({ getClient: mocks.getClient }));

const TEMPLATE = 't'.repeat(40);
const LIVE = 'a'.repeat(40);
const TASK_HEAD = 'c'.repeat(40);

let requests: { method: string; path: string; body?: unknown }[];
let promoted: boolean;
let existingTasks: string[];
/** Tasks an App Builder run has started on. */
let startedTasks: string[];
let startFails: boolean;

function respond(method: string, path: string, body: unknown): Response {
    if (path === '/api/v1/apps/versions') {
        return Response.json([
            {
                id: 'record-1',
                account: 'account-1',
                project: 'project-1',
                app_id: 'site',
                app_name: 'site',
                version_id: 'v1',
                kind: 'version',
                state: 'ready',
                promoted,
                source_commit: LIVE,
                development_task_id: 'initial',
                storage: { source_git: { branch: 'agent/initial' } },
                built_at: '2026-11-20T10:00:00.000Z',
                created_at: '2026-11-20T10:00:00.000Z',
                updated_at: '2026-11-20T10:00:00.000Z',
            },
        ]);
    }
    if (path === '/api/v1/apps/site/development-tasks') {
        return Response.json({
            default_branch: 'main',
            tasks: [
                {
                    id: 'blog',
                    branch: 'agent/blog',
                    source_commit: TASK_HEAD,
                    commit_date: '2026-11-22T09:00:00.000Z',
                },
            ],
        });
    }
    if (path === '/api/v1/apps/site/repo/refs') {
        return Response.json({ default_branch: 'main', branches: [{ name: 'main', commit: TEMPLATE }], tags: [] });
    }
    const task = path.match(/^\/api\/v1\/apps\/site\/development-tasks\/([^/]+)$/)?.[1];
    if (task) {
        return existingTasks.includes(task)
            ? Response.json({
                  id: task,
                  branch: `agent/${task}`,
                  source_commit: TASK_HEAD,
                  ...(startedTasks.includes(task)
                      ? {
                            agent_run: { id: `run-${task}`, score: 1, status: 'running', started_at: '' },
                            task_outcome: { state: 'done' },
                        }
                      : {}),
              })
            : Response.json({ message: `Development task branch agent/${task} does not exist` }, { status: 404 });
    }
    if (method === 'POST' && path === '/api/v1/apps/site/repo/branches') {
        const request = body as { name: string; source_ref: string };
        if (existingTasks.includes(request.name.slice('agent/'.length))) {
            return Response.json(
                { message: `git server 409: branch already exists: ${request.name}` },
                { status: 409 },
            );
        }
        return Response.json({ name: request.name, commit: request.source_ref, source_ref: request.source_ref });
    }
    if (method === 'POST' && path.endsWith('/runs')) {
        if (startFails) return Response.json({ message: 'The App Builder could not be started' }, { status: 503 });
        return Response.json({ id: 'run-1', status: 'running', workflow_id: 'wf-1', first_workflow_run_id: 'r-1' });
    }
    return Response.json({ message: `unexpected ${method} ${path}` }, { status: 500 });
}

async function command(...args: string[]) {
    const program = new Command().exitOverride().configureOutput({ writeErr: () => undefined });
    registerAppsCommand(program);
    await program.parseAsync(['apps', 'development-tasks', ...args], { from: 'user' });
}

function output(): string {
    return vi
        .mocked(console.log)
        .mock.calls.map((call) => String(call[0]))
        .join('\n');
}

function taskDetailRequests() {
    return requests.filter((request) => /\/development-tasks\/[^/]+$/.test(request.path));
}

const stdoutIsTTY = process.stdout.isTTY;
function setTerminal(isTTY: boolean | undefined) {
    Object.defineProperty(process.stdout, 'isTTY', { value: isTTY, configurable: true, writable: true });
}

function branchRequests() {
    return requests.filter((request) => request.method === 'POST' && request.path.endsWith('/repo/branches'));
}

beforeEach(() => {
    requests = [];
    promoted = true;
    existingTasks = ['blog'];
    startedTasks = ['blog'];
    startFails = false;
    setTerminal(true);
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const client = new VertesiaClient({
        serverUrl: 'https://api.example.com',
        storeUrl: 'https://store.example.com',
        fetch: vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
            const request = input instanceof Request ? input : new Request(String(input), init);
            const path = new URL(request.url).pathname;
            const text = request.method === 'GET' ? '' : await request.clone().text();
            const body = text ? JSON.parse(text) : undefined;
            requests.push({ method: request.method, path, body });
            return respond(request.method, path, body);
        }),
    });
    vi.spyOn(client, 'getProject').mockResolvedValue({ id: 'project-1' } as never);
    mocks.getClient.mockResolvedValue(client);
});

afterEach(() => {
    vi.restoreAllMocks();
    setTerminal(stdoutIsTTY);
});

describe('development-tasks create --from', () => {
    it('creates the task branch at the commit of the live version and says what it starts from', async () => {
        await command('create', 'site', 'footer', '--from', 'live');
        expect(branchRequests().map((request) => request.body)).toEqual([{ name: 'agent/footer', source_ref: LIVE }]);
        expect(output()).toContain('Task branch agent/footer starts at aaaaaaaaaaaa: live version v1');
        expect(output()).toContain('(--from live)');
        // Whether each task's work is done is only for a listing of the choices: a start point that exists reads none.
        expect(taskDetailRequests()).toEqual([]);
    });

    it('prints the branch as JSON on stdout, and where it starts and how to start it on stderr, when piped', async () => {
        setTerminal(undefined);
        await command('create', 'site', 'footer', '--from', 'live');
        expect(vi.mocked(console.log).mock.calls).toHaveLength(1);
        expect(JSON.parse(output())).toEqual({ name: 'agent/footer', commit: LIVE, source_ref: LIVE });
        const notes = vi.mocked(console.error).mock.calls.map((call) => String(call[0]));
        expect(notes).toHaveLength(2);
        expect(notes[0]).toMatch(
            /^Task branch agent\/footer starts at aaaaaaaaaaaa: live version v1 .*\(--from live\)$/,
        );
        expect(notes[1]).toBe(
            "Start it with: apps builder development-tasks start site footer --build-version --prompt '<what to build>'",
        );
    });

    it('says a task that exists already exists, and how to continue it', async () => {
        const message = await command('create', 'site', 'blog', '--from', 'live').catch(
            (error: Error) => error.message,
        );
        expect(message).toContain('Development task blog already exists: its branch agent/blog is at cccccccccccc');
        expect(message).toContain(
            "To continue it, start it without --from or --source-ref: apps builder development-tasks start site blog --prompt '<what to do>'",
        );
        expect(message).toContain('Its App Builder conversation run-blog is open');
        expect(message).not.toContain('409');
    });

    it('creates it at the head of another task, and at the template', async () => {
        await command('create', 'site', 'footer', '--from', 'task:blog');
        await command('create', 'site', 'restart', '--from', 'template');
        expect(branchRequests().map((request) => request.body)).toEqual([
            { name: 'agent/footer', source_ref: TASK_HEAD },
            { name: 'agent/restart', source_ref: TEMPLATE },
        ]);
    });

    it('sends a raw --source-ref as it is', async () => {
        await command('create', 'site', 'footer', '--source-ref', 'refs/tags/v1');
        expect(branchRequests().map((request) => request.body)).toEqual([
            { name: 'agent/footer', source_ref: 'refs/tags/v1' },
        ]);
    });

    it('without a starting point, creates nothing and lists the choices with their flags', async () => {
        const failure = command('create', 'site', 'footer');
        await expect(failure).rejects.toThrow('A new task needs a starting point');
        const message = await failure.catch((error: Error) => error.message);
        expect(message).toContain('--from live');
        expect(message).toContain('--from task:blog');
        expect(message).toContain('work done');
        expect(message).toContain('--from template');
        expect(message).toContain('the empty template');
        expect(message).toContain('--source-ref <ref>');
        expect(message).toContain('To continue the app as end users have it, use --from live.');
        expect(branchRequests()).toEqual([]);
    });

    it('when nothing is promoted, says so and offers the task work instead of live', async () => {
        promoted = false;
        const message = await command('create', 'site', 'footer', '--from', 'live').catch(
            (error: Error) => error.message,
        );
        expect(message).toContain('site has no live version: no version is promoted');
        // The choices it lists say whether each task's work is done.
        expect(message).toContain('work done');
        expect(message).toContain('--from task:blog');
        expect(message).toContain('--from version:v1');
        expect(message).not.toContain('--from live ');
        expect(message).toContain(
            'No version is promoted, so to continue the app, start from the work you want to continue: the newest is --from task:blog.',
        );
        expect(branchRequests()).toEqual([]);
    });

    it('refuses both --from and --source-ref', async () => {
        await expect(command('create', 'site', 'footer', '--from', 'live', '--source-ref', 'main')).rejects.toThrow(
            /cannot be used with/,
        );
        expect(requests).toEqual([]);
    });
});

describe('development-tasks start', () => {
    it('starts an existing task without a starting point', async () => {
        await command('start', 'site', 'blog', '--prompt', 'More posts', '-e', 'env-1', '-m', 'model-1', '--no-follow');
        expect(branchRequests()).toEqual([]);
        expect(requests.some((request) => request.path === '/api/v1/apps/site/development-tasks/blog/runs')).toBe(true);
    });

    it('starts the run in the approval mode given, and in the platform default without one', async () => {
        const start = [
            'start',
            'site',
            'blog',
            '--prompt',
            'More posts',
            '-e',
            'env-1',
            '-m',
            'model-1',
            '--no-follow',
        ];
        const runRequest = () => requests.findLast((request) => request.path.endsWith('/blog/runs'))?.body;
        await command(...start, '--approval-mode', 'auto_review');
        expect(runRequest()).toMatchObject({ tool_approval_mode: 'auto_review' });
        await command(...start);
        expect(runRequest()).not.toHaveProperty('tool_approval_mode');
    });

    it('refuses an approval mode the platform does not know', async () => {
        const start = ['start', 'site', 'blog', '--prompt', 'More posts', '--no-follow'];
        await expect(command(...start, '--approval-mode', 'approve_for_me')).rejects.toThrow(/Allowed choices/);
        expect(requests.some((request) => request.path.endsWith('/runs'))).toBe(false);
    });

    it('refuses a new task without a starting point, with the choices', async () => {
        const message = await command(
            'start',
            'site',
            'footer',
            '--prompt',
            'Add a footer',
            '-e',
            'env-1',
            '-m',
            'model-1',
            '--no-follow',
        ).catch((error: Error) => error.message);
        expect(message).toContain('Development task branch agent/footer does not exist');
        expect(message).toContain('--from live');
        expect(requests.some((request) => request.path.endsWith('/runs'))).toBe(false);
    });

    it('creates a new task from --from, then starts it', async () => {
        await command(
            'start',
            'site',
            'footer',
            '--from',
            'live',
            '--prompt',
            'Add a footer',
            '-e',
            'env-1',
            '-m',
            'model-1',
            '--no-follow',
        );
        expect(branchRequests().map((request) => request.body)).toEqual([{ name: 'agent/footer', source_ref: LIVE }]);
        expect(output()).toContain('Task branch agent/footer starts at aaaaaaaaaaaa: live version v1');
    });

    const startArgs = ['--prompt', 'Add a $HOME footer', '-e', 'env-1', '-m', 'model-1', '--no-follow'];

    it('when the start fails after creating the branch, says the task exists and how to start it', async () => {
        startFails = true;
        const message = await command('start', 'site', 'footer', '--from', 'live', ...startArgs).catch(
            (error: Error) => error.message,
        );
        expect(message).toContain('The App Builder could not be started');
        expect(message).toContain("The task's branch agent/footer was created at aaaaaaaaaaaa");
        expect(message).toContain(
            "start it without --from or --source-ref: apps builder development-tasks start site footer --prompt 'Add a $HOME footer'",
        );
    });

    it('repeats the build and approval choices in the command it gives to start the task again', async () => {
        startFails = true;
        const message = await command(
            'start',
            'site',
            'footer',
            '--from',
            'live',
            '--build-version',
            '--approval-mode',
            'ask',
            ...startArgs,
        ).catch((error: Error) => error.message);
        expect(message).toContain(
            "apps builder development-tasks start site footer --build-version --approval-mode ask --prompt 'Add a $HOME footer'",
        );
    });

    // The same start again, after one that failed once its branch was created: the unused branch is the task's.
    it('starts a task whose branch is unused at the same commit, as a retry of a failed start', async () => {
        startedTasks = [];
        await command('start', 'site', 'blog', '--from', 'task:blog', ...startArgs);
        expect(output()).toContain('Task branch agent/blog already exists at cccccccccccc, the same commit');
        expect(requests.some((request) => request.path === '/api/v1/apps/site/development-tasks/blog/runs')).toBe(true);
    });

    it('refuses to start a task that exists from another starting point, and says how to continue it', async () => {
        startedTasks = [];
        const message = await command('start', 'site', 'blog', '--from', 'live', ...startArgs).catch(
            (error: Error) => error.message,
        );
        expect(message).toContain('Development task blog already exists');
        expect(message).toContain('no App Builder run has started on it yet');
        expect(message).toContain("apps builder development-tasks start site blog --prompt 'Add a $HOME footer'");
        expect(requests.some((request) => request.path.endsWith('/runs'))).toBe(false);
    });
});
