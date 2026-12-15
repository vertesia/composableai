import type {
    AppDevelopmentTaskDetails,
    AppDevelopmentTaskList,
    AppRepoRefs,
    AppVersionRecord,
} from '@vertesia/common';
import { describe, expect, it, vi } from 'vitest';
import {
    APP_TASK_DETAILS_LIMIT,
    AppTaskExistsError,
    AppTaskStartError,
    appTaskStartAdvice,
    buildAppTaskStartingPoints,
    formatAppTaskStart,
    listAppTaskStartingPoints,
    parseAppTaskStart,
    readAppTaskStates,
    selectAppTaskStartingPoint,
} from './AppTaskStart.js';
import { VertesiaClient } from './client.js';

const TEMPLATE = 't'.repeat(40);
const LIVE = 'a'.repeat(40);
const NEWER = 'b'.repeat(40);
const TASK_HEAD = 'c'.repeat(40);

function version(overrides: Partial<AppVersionRecord>): AppVersionRecord {
    return {
        id: 'record-1',
        account: 'account-1',
        project: 'project-1',
        app_id: 'site',
        app_name: 'site',
        version_id: 'v1',
        kind: 'version',
        state: 'ready',
        created_at: '2026-11-20T10:00:00.000Z',
        updated_at: '2026-11-20T10:00:00.000Z',
        ...overrides,
    };
}

const refs: AppRepoRefs = {
    default_branch: 'main',
    branches: [
        { name: 'main', commit: TEMPLATE, commit_date: '2026-11-19T09:00:00.000Z' },
        { name: 'agent/blog', commit: TASK_HEAD },
    ],
    tags: [],
};

const tasks: AppDevelopmentTaskList = {
    default_branch: 'main',
    tasks: [
        { id: 'initial', branch: 'agent/initial', source_commit: LIVE, commit_date: '2026-11-20T09:00:00.000Z' },
        { id: 'blog', branch: 'agent/blog', source_commit: TASK_HEAD, commit_date: '2026-11-22T09:00:00.000Z' },
    ],
};

const versions = [
    version({ id: 'record-0', version_id: 'v0', source_commit: TEMPLATE, built_at: '2026-11-19T09:30:00.000Z' }),
    version({
        id: 'record-1',
        version_id: 'v1',
        source_commit: LIVE,
        promoted: true,
        development_task_id: 'initial',
        built_at: '2026-11-20T10:00:00.000Z',
        storage: { source_git: { branch: 'agent/initial' } },
    }),
    version({ id: 'record-2', version_id: 'v2', source_commit: NEWER, built_at: '2026-11-21T10:00:00.000Z' }),
    version({ id: 'record-3', version_id: 'v3', state: 'failed', source_commit: TASK_HEAD }),
    version({ id: 'record-4', version_id: 'v4' }),
];

const points = buildAppTaskStartingPoints({
    app_id: 'site',
    versions,
    tasks,
    refs,
    task_states: new Map([['blog', 'blocked']]),
});

describe('parseAppTaskStart', () => {
    it('reads every named form and refuses anything else', () => {
        expect(parseAppTaskStart('live')).toEqual({ kind: 'live' });
        expect(parseAppTaskStart(' template ')).toEqual({ kind: 'template' });
        expect(parseAppTaskStart('version:v3')).toEqual({ kind: 'version', version: 'v3' });
        expect(parseAppTaskStart('task:blog')).toEqual({ kind: 'task', task: 'blog' });
        expect(parseAppTaskStart('task:agent/blog')).toEqual({ kind: 'task', task: 'blog' });
        for (const value of ['main', 'agent/blog', 'version:', 'task:', 'task:agent/', 'commit:abc', 'Live', '']) {
            expect(parseAppTaskStart(value)).toBeUndefined();
        }
    });

    it('formats what it parses back to the same name', () => {
        for (const value of ['live', 'template', 'version:v3', 'task:blog']) {
            const start = parseAppTaskStart(value);
            expect(start && formatAppTaskStart(start)).toBe(value);
        }
    });
});

describe('buildAppTaskStartingPoints', () => {
    it('resolves the live version, the other ready versions, the task heads and the template to commits', () => {
        expect(points.live).toMatchObject({ from: 'live', commit: LIVE, branch: 'agent/initial' });
        expect(points.versions.map((point) => point.from)).toEqual(['version:v2', 'version:v0']);
        expect(points.tasks.map((point) => [point.from, point.commit])).toEqual([
            ['task:blog', TASK_HEAD],
            ['task:initial', LIVE],
        ]);
        expect(points.template).toMatchObject({ from: 'template', commit: TEMPLATE, branch: 'main' });
    });

    it('says which starting points are the empty template, or newer than the live version', () => {
        const v0 = points.versions.find((point) => point.from === 'version:v0');
        expect(v0?.same_as_template).toBe(true);
        expect(v0?.summary).toContain('no work beyond the empty scaffold');
        expect(points.versions.find((point) => point.from === 'version:v2')?.summary).toContain(
            'built after the live version',
        );
        const blog = points.tasks.find((point) => point.from === 'task:blog');
        expect(blog?.after_live).toBe(true);
        expect(blog?.summary).toContain('work blocked');
        expect(blog?.summary).not.toContain('the same commit as version');
        const withVersion = buildAppTaskStartingPoints({
            app_id: 'site',
            versions: [version({ version_id: 'v5', source_commit: TASK_HEAD })],
            tasks,
            refs,
        });
        expect(withVersion.tasks.find((point) => point.from === 'task:blog')?.summary).toContain(
            'the same commit as version v5',
        );
        expect(points.tasks.find((point) => point.from === 'task:initial')?.summary).toContain(
            'the same commit as the live version',
        );
        expect(points.live?.same_as_template).toBe(false);
    });

    it('marks a live version that is only the template', () => {
        const templateLive = buildAppTaskStartingPoints({
            app_id: 'site',
            versions: [version({ source_commit: TEMPLATE, promoted: true })],
            tasks: { tasks: [] },
            refs,
        });
        expect(templateLive.live?.same_as_template).toBe(true);
        expect(templateLive.live?.summary).toContain('no work beyond the empty scaffold');
    });

    it('lists live first and the template last', () => {
        expect(listAppTaskStartingPoints(points).map((point) => point.from)).toEqual([
            'live',
            'task:blog',
            'task:initial',
            'version:v2',
            'version:v0',
            'template',
        ]);
    });
});

describe('selectAppTaskStartingPoint', () => {
    it('picks a version by version id or record id, and a task by id or branch', () => {
        expect(selectAppTaskStartingPoint(points, 'version:v2').commit).toBe(NEWER);
        expect(selectAppTaskStartingPoint(points, 'version:record-2').commit).toBe(NEWER);
        expect(selectAppTaskStartingPoint(points, 'version:v1').from).toBe('live');
        expect(selectAppTaskStartingPoint(points, 'task:agent/blog').commit).toBe(TASK_HEAD);
        expect(selectAppTaskStartingPoint(points, 'template').commit).toBe(TEMPLATE);
    });

    it('refuses a starting point that does not exist, with every choice the app has', () => {
        const unpromoted = buildAppTaskStartingPoints({
            app_id: 'site',
            versions: versions.map((entry) => ({ ...entry, promoted: false })),
            tasks,
            refs,
        });
        const attempt = () => selectAppTaskStartingPoint(unpromoted, 'live');
        expect(attempt).toThrow(AppTaskStartError);
        expect(attempt).toThrow('no version is promoted');
        try {
            attempt();
        } catch (error: unknown) {
            expect((error as AppTaskStartError).choices.tasks.map((point) => point.from)).toContain('task:blog');
        }
        expect(() => selectAppTaskStartingPoint(points, 'version:v3')).toThrow('no ready version v3');
        expect(() => selectAppTaskStartingPoint(points, 'version:v4')).toThrow('no ready version v4');
        expect(() => selectAppTaskStartingPoint(points, 'task:missing')).toThrow('no development task missing');
        expect(() => selectAppTaskStartingPoint(points, 'main')).toThrow('"main" is not a starting point');
    });

    it('says the promoted version has no recorded source commit, rather than that none is promoted', () => {
        const withoutCommit = buildAppTaskStartingPoints({
            app_id: 'site',
            versions: versions.map((entry) =>
                entry.promoted ? { ...entry, source_commit: undefined, storage: undefined } : entry,
            ),
            tasks,
            refs,
        });
        expect(withoutCommit.live).toBeUndefined();
        expect(withoutCommit.promoted_without_commit).toEqual({ id: 'record-1', version_id: 'v1' });
        const attempt = () => selectAppTaskStartingPoint(withoutCommit, 'live');
        expect(attempt).toThrow('the promoted version v1 has no recorded source commit');
        expect(attempt).not.toThrow('no version is promoted');
        expect(appTaskStartAdvice(withoutCommit, (from) => from)).toContain(
            'The promoted version v1 has no recorded source commit, so to continue the app',
        );
    });

    it("reads a version's branch and commit as every surface does: from its git source when not on the record", () => {
        const fromRef = buildAppTaskStartingPoints({
            app_id: 'site',
            versions: [
                version({
                    promoted: true,
                    built_at: '2026-11-20T10:00:00.000Z',
                    storage: { source_git: { ref: 'agent/initial', ref_type: 'branch', commit: LIVE } },
                }),
            ],
            tasks,
            refs,
        });
        expect(fromRef.live).toMatchObject({ commit: LIVE, branch: 'agent/initial' });
    });
});

describe('AppsApi task starting points', () => {
    const appRecordId = '0123456789abcdef0123abcd';
    function apiClient(options: { branchExists?: { agentRun?: boolean; head?: string } } = {}) {
        const requests: string[] = [];
        const client = new VertesiaClient({
            serverUrl: 'https://api.example.com',
            storeUrl: 'https://store.example.com',
            fetch: vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
                const request = input instanceof Request ? input : new Request(String(input), init);
                const url = new URL(request.url);
                requests.push(`${request.method} ${url.pathname}${url.search}`);
                if (url.pathname === '/api/v1/apps') return Response.json([{ id: appRecordId, name: 'site' }]);
                if (url.pathname.endsWith('/apps/versions')) {
                    // A server of an earlier release reads app_id as the app's name only.
                    return Response.json(url.searchParams.get('app_id') === 'site' ? versions : []);
                }
                if (url.pathname.endsWith('/development-tasks')) return Response.json(tasks);
                if (url.pathname.endsWith('/repo/refs')) return Response.json(refs);
                if (url.pathname.endsWith('/repo/branches')) {
                    if (options.branchExists) {
                        return Response.json({ message: 'git server 409: branch already exists' }, { status: 409 });
                    }
                    const body = (await request.json()) as { name: string; source_ref: string };
                    return Response.json({ name: body.name, commit: body.source_ref, source_ref: body.source_ref });
                }
                if (url.pathname.endsWith('/development-tasks/blog')) {
                    return Response.json({
                        ...tasks.tasks[1],
                        source_commit: options.branchExists?.head ?? TASK_HEAD,
                        ...(options.branchExists?.agentRun
                            ? { agent_run: { id: 'run-1', score: 1, status: 'running', started_at: '' } }
                            : {}),
                        task_outcome: { state: 'done' },
                    });
                }
                return Response.json({ message: 'not found' }, { status: 404 });
            }),
        });
        return { client, requests };
    }

    it('resolves a starting point to its commit without reading any task outcome', async () => {
        const { client, requests } = apiClient();

        const point = await client.apps.resolveTaskStartingPoint('site', 'task:blog');

        expect(point).toMatchObject({ commit: TASK_HEAD, task: { id: 'blog' } });
        expect(point.task?.state).toBeUndefined();
        expect(requests).toContain('GET /api/v1/apps/versions?app_id=site&kind=version&limit=200');
        expect(requests).toContain('GET /api/v1/apps/site/repo/refs');
        expect(requests.filter((request) => request.includes('/development-tasks/'))).toEqual([]);
    });

    it('reads the task outcomes only for the choices of a starting point that does not exist', async () => {
        const { client, requests } = apiClient();

        const error = await client.apps.resolveTaskStartingPoint('site', 'task:nope').catch((e: unknown) => e);

        expect(error).toBeInstanceOf(AppTaskStartError);
        const blog = (error as AppTaskStartError).choices.tasks.find((point) => point.task?.id === 'blog');
        expect(blog?.task?.state).toBe('done');
        expect(requests).toContain('GET /api/v1/apps/site/development-tasks/blog');
    });

    it('takes the task states a caller already read, instead of reading them', async () => {
        const { client, requests } = apiClient();

        const listed = await client.apps.listTaskStartingPoints('site', {
            task_outcomes: true,
            task_states: new Map([['blog', 'blocked']]),
        });

        expect(listed.tasks.find((point) => point.task?.id === 'blog')?.task?.state).toBe('blocked');
        expect(requests.filter((request) => request.includes('/development-tasks/'))).toEqual([]);
    });

    // A server of an earlier release lists no versions for a record id, which read as "no live version".
    it('lists the versions of an app named by its record id by its name', async () => {
        const { client, requests } = apiClient();

        const listed = await client.apps.listTaskStartingPoints(appRecordId);

        expect(listed.live?.commit).toBe(LIVE);
        expect(requests).toContain('GET /api/v1/apps/versions?app_id=site&kind=version&limit=200');
    });

    it('creates the branch of a new task at the starting point', async () => {
        const { client } = apiClient();
        await expect(client.apps.createDevelopmentTaskBranch('site', 'footer', LIVE)).resolves.toEqual({
            name: 'agent/footer',
            commit: LIVE,
            source_ref: LIVE,
        });
    });

    it('says the task exists when its branch does, with the task as it is', async () => {
        const { client } = apiClient({ branchExists: { agentRun: true } });
        const error = await client.apps.createDevelopmentTaskBranch('site', 'blog', TASK_HEAD).catch((e: unknown) => e);
        expect(error).toBeInstanceOf(AppTaskExistsError);
        expect((error as AppTaskExistsError).task.agent_run?.id).toBe('run-1');
        expect((error as Error).message).toBe(
            'Development task blog already exists: its branch agent/blog is at cccccccccccc.',
        );
    });

    it('takes an unused branch at the same commit as created: a start that failed after creating it', async () => {
        const { client } = apiClient({ branchExists: {} });
        await expect(client.apps.createDevelopmentTaskBranch('site', 'blog', TASK_HEAD)).resolves.toEqual({
            name: 'agent/blog',
            commit: TASK_HEAD,
            source_ref: TASK_HEAD,
            existing: true,
        });
        // At another commit, it is not the branch that was asked for.
        await expect(client.apps.createDevelopmentTaskBranch('site', 'blog', LIVE)).rejects.toThrow(
            'Development task blog already exists: its branch agent/blog is at cccccccccccc, and no App Builder run ' +
                'has started on it yet.',
        );
    });
});

describe('readAppTaskStates', () => {
    const many: AppDevelopmentTaskList['tasks'] = Array.from({ length: APP_TASK_DETAILS_LIMIT + 15 }, (_, index) => ({
        id: `task-${index}`,
        branch: `agent/task-${index}`,
        source_commit: TASK_HEAD,
        // task-0 is the oldest.
        commit_date: new Date(Date.UTC(2026, 10, 1, 0, index)).toISOString(),
    }));

    it('reads only the most recent tasks, a few at a time', async () => {
        let open = 0;
        let mostOpen = 0;
        const read: string[] = [];
        const getTask = async (taskId: string): Promise<AppDevelopmentTaskDetails> => {
            read.push(taskId);
            open++;
            mostOpen = Math.max(mostOpen, open);
            await new Promise((resolve) => setTimeout(resolve, 1));
            open--;
            return { task_outcome: { state: 'done' } } as AppDevelopmentTaskDetails;
        };

        const states = await readAppTaskStates(many, getTask);

        expect(read).toHaveLength(APP_TASK_DETAILS_LIMIT);
        expect(new Set(read)).toEqual(new Set(many.slice(-APP_TASK_DETAILS_LIMIT).map((task) => task.id)));
        expect(mostOpen).toBeGreaterThan(1);
        expect(mostOpen).toBeLessThanOrEqual(4);
        expect(states.size).toBe(APP_TASK_DETAILS_LIMIT);
        expect(states.has('task-0')).toBe(false);
    });

    it('leaves a task that cannot be read without a state', async () => {
        const states = await readAppTaskStates(tasks.tasks, async (taskId) => {
            if (taskId === 'blog') throw new Error('unavailable');
            return { task_outcome: { state: 'done' } } as AppDevelopmentTaskDetails;
        });

        expect([...states]).toEqual([['initial', 'done']]);
    });
});

describe('appTaskStartAdvice', () => {
    const flag = (from: string) => `--from ${from}`;

    it('names live when the live version holds work', () => {
        expect(appTaskStartAdvice(points, flag)).toContain('as end users have it, use --from live.');
    });

    it('names the newest task when nothing beyond the template is live', () => {
        const templateLive = buildAppTaskStartingPoints({
            app_id: 'site',
            versions: [version({ source_commit: TEMPLATE, promoted: true })],
            tasks,
            refs,
        });
        expect(appTaskStartAdvice(templateLive, flag)).toContain(
            'The live version is only the empty template, so to continue the app, start from the work you want to ' +
                'continue: the newest is --from task:blog.',
        );
        const nothingLive = buildAppTaskStartingPoints({ app_id: 'site', versions: [], tasks, refs });
        expect(appTaskStartAdvice(nothingLive, flag)).toContain('No version is promoted');
        expect(appTaskStartAdvice(nothingLive, flag)).toContain('--from template is the empty scaffold');
    });
});
