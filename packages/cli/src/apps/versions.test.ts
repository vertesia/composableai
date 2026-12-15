import { summarizeAppVersion, VertesiaClient } from '@vertesia/client';
import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { registerAppsCommand } from './index.js';
import { versionLine } from './versions.js';

const mocks = vi.hoisted(() => ({ getClient: vi.fn() }));
vi.mock('../client.js', () => ({ getClient: mocks.getClient }));
// Build progress is polled; the interval is not what these tests are about.
vi.mock('node:timers/promises', () => ({ setTimeout: vi.fn(async () => undefined) }));

const recordId = '0123456789abcdef01234567';
let requests: Request[];
let progress: object[];
let listed: object[];
let resolvedRefs: object[] | Error;
let apps: object[];

async function command(...args: string[]) {
    const program = new Command().exitOverride().configureOutput({ writeErr: () => undefined });
    registerAppsCommand(program);
    await program.parseAsync(['apps', 'versions', ...args], { from: 'user' });
}
function route(index = 0) {
    return new URL(requests[index].url).pathname;
}
function printed() {
    return vi.mocked(console.log).mock.calls.map(([line]) => String(line));
}
function notes() {
    return vi.mocked(console.error).mock.calls.map(([line]) => String(line));
}

const stdoutIsTTY = process.stdout.isTTY;
function setTerminal(isTTY: boolean | undefined) {
    Object.defineProperty(process.stdout, 'isTTY', { value: isTTY, configurable: true, writable: true });
}
afterEach(() => setTerminal(stdoutIsTTY));

beforeEach(() => {
    vi.clearAllMocks();
    setTerminal(true);
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    requests = [];
    progress = [];
    resolvedRefs = [];
    apps = [{ id: '0123456789abcdef0123abcd', name: 'site' }];
    listed = [
        {
            id: recordId,
            version_id: '20260101T000000000Z',
            state: 'ready',
            created_at: '2026-01-01T00:00:00.000Z',
            built_at: '2026-01-01T00:00:00.000Z',
        },
    ];
    const client = new VertesiaClient({
        serverUrl: 'https://api.example.test',
        storeUrl: 'https://store.example.test',
        onRequest: (request) => requests.push(request),
        fetch: vi.fn(async () => {
            const url = route(requests.length - 1);
            if (url.endsWith('/progress')) return Response.json(progress.shift());
            if (url.endsWith('/builds'))
                return Response.json({ workflow_id: 'AppBuild:1', run_id: 'run-1', app_id: 'site' });
            if (url.endsWith('/launches'))
                return Response.json({ version_launch_id: 'l1', app_url: 'https://app.test/l1' });
            if (url.endsWith('/promote')) return Response.json({ version: { id: recordId, promoted: true } });
            if (url.endsWith('/refs/resolve')) {
                if (resolvedRefs instanceof Error)
                    return Response.json({ error: resolvedRefs.message }, { status: 500 });
                return Response.json(resolvedRefs);
            }
            if (url.replace(/\/$/, '') === '/api/v1/apps') return Response.json(apps);
            return Response.json(listed);
        }),
    });
    mocks.getClient.mockResolvedValue(client);
});

describe('apps builder versions', () => {
    it('lists one app with a limit', async () => {
        await command('list', 'site', '--limit', '5');
        const url = new URL(requests[0].url);
        expect(url.pathname).toBe('/api/v1/apps/versions');
        expect(url.searchParams.get('app_id')).toBe('site');
        expect(url.searchParams.get('limit')).toBe('5');
    });

    const line = `20260101T000000000Z: ready, not from a development task, built 2026-01-01T00:00:00.000Z (record ${recordId})`;

    it('says for each version whether a development task built it, in a terminal', async () => {
        await command('list', 'site');
        expect(printed()).toEqual([line]);
        expect(notes()).toEqual([]);
    });

    // A script reads the JSON from a pipe, as it did before the lines were added; a reader of both streams, such as
    // an agent, still gets the lines.
    it('prints only the JSON on stdout, and the lines on stderr, when its output is piped or redirected', async () => {
        setTerminal(undefined);
        await command('list', 'site');
        expect(printed()).toHaveLength(1);
        expect(JSON.parse(printed()[0])).toEqual(listed);
        expect(notes()).toEqual([line]);
    });

    it('lists the newest build first and names who each version was built for', async () => {
        const user = 'user:0123456789abcdef01234568';
        listed = [
            {
                id: 'promoted-record',
                version_id: 'v1',
                state: 'ready',
                promoted: true,
                created_at: '2026-01-01T00:00:00.000Z',
                built_at: '2026-01-01T00:00:00.000Z',
                created_by: `agent:a:p:1767225600:${user}`,
            },
            {
                id: 'newer-record',
                version_id: 'v2',
                state: 'ready',
                created_at: '2026-01-02T00:00:00.000Z',
                built_at: '2026-01-02T00:00:00.000Z',
                created_by: user,
            },
        ];
        resolvedRefs = [{ id: user.slice('user:'.length), name: 'Ada Lovelace', type: 'User' }];
        await command('list', 'site');
        expect(printed()[0].split('\n').slice(0, 2)).toEqual([
            'v2: ready, not from a development task, built 2026-01-02T00:00:00.000Z by Ada Lovelace (record newer-record)',
            'v1: ready, promoted, not from a development task, built 2026-01-01T00:00:00.000Z by Ada Lovelace (record promoted-record)',
        ]);
        // The JSON keeps the server's order, the promoted version first, for scripts that read it.
        vi.mocked(console.log).mockClear();
        await command('list', 'site', '--json');
        expect(JSON.parse(printed()[0]).map((version: { id: string }) => version.id)).toEqual([
            'promoted-record',
            'newer-record',
        ]);
    });

    it('shows the user ref when the user names cannot be read', async () => {
        resolvedRefs = new Error('forbidden');
        listed = [{ ...listed[0], created_by: 'user:0123456789abcdef01234568' }];
        await command('list', 'site');
        expect(printed()[0]).toContain('by user:0123456789abcdef01234568 (record');
    });

    it('says an app has no versions only when the app exists, by its name or its record id', async () => {
        listed = [];
        await command('list', '0123456789abcdef0123abcd');
        expect(printed()[0]).toBe('No versions.');
        // Listed by the app's name: a server of an earlier release lists nothing for a record id.
        const list = requests.find((request) => new URL(request.url).pathname === '/api/v1/apps/versions');
        expect(new URL(list?.url ?? '').searchParams.get('app_id')).toBe('site');

        await expect(command('list', 'no-such-site')).rejects.toThrow('No app found with ID or name: no-such-site');
    });

    it('prints only the JSON on stdout with --json', async () => {
        await command('list', 'site', '--json');
        expect(printed()).toHaveLength(1);
        expect(JSON.parse(printed()[0])).toHaveLength(1);
        expect(notes()).toEqual([line]);
    });

    it('builds from a ref and follows progress until the version is ready', async () => {
        progress = [
            { status: 'building', step: 'building', updated_at: '' },
            { status: 'building', step: 'building', updated_at: '' },
            {
                status: 'completed',
                step: 'completed',
                version_id: 'v2',
                app_url: 'https://app.test/v2',
                updated_at: '',
            },
        ];
        await command('build', 'site', '--source-ref', 'agent/title-tweak', '--target', 'static');

        expect(route(0)).toBe('/api/v1/apps/site/builds');
        expect(await requests[0].clone().json()).toEqual({
            trigger: 'api',
            source_ref: 'agent/title-tweak',
            target: 'static',
        });
        expect(route(1)).toBe('/api/v1/apps/site/builds/AppBuild%3A1/run-1/progress');
        // A repeated step prints once, so a long build does not flood an agent's context.
        expect(printed().filter((line) => line === '[building] building')).toHaveLength(1);
        expect(JSON.parse(printed().at(-1) ?? '{}')).toMatchObject({
            version_id: 'v2',
            app_url: 'https://app.test/v2',
        });
    });

    it('fails with the build error so a script can tell', async () => {
        progress = [{ status: 'failed', step: 'failed', error: 'tsc found 2 errors', updated_at: '' }];
        await expect(command('build', 'site')).rejects.toThrow('Build failed: tsc found 2 errors');
    });

    it('returns after starting with --no-follow, building the service target like Studio', async () => {
        await command('build', 'site', '--no-follow');
        expect(requests).toHaveLength(1);
        expect(await requests[0].clone().json()).toEqual({ trigger: 'api', target: 'service' });
    });

    it('rejects an unknown target before signing in', async () => {
        await expect(command('build', 'site', '--target', 'edge')).rejects.toThrow('--target must be one of');
        expect(mocks.getClient).not.toHaveBeenCalled();
    });

    it('launches a version with empty temporary settings by default', async () => {
        await command('launch', recordId);
        expect(route()).toBe(`/api/v1/apps/versions/${recordId}/launches`);
        expect(await requests[0].clone().json()).toEqual({ settings: {} });
        expect(JSON.parse(printed()[0])).toMatchObject({ app_url: 'https://app.test/l1' });
    });

    it('launches in another project with settings', async () => {
        await command('launch', recordId, '--project', 'project-2', '--settings', '{"mode":"demo"}');
        expect(await requests[0].clone().json()).toEqual({
            target_project_id: 'project-2',
            settings: { mode: 'demo' },
        });
    });

    it('promotes a version by its record id', async () => {
        await command('promote', recordId);
        expect(requests[0].method).toBe('POST');
        expect(route()).toBe(`/api/v1/apps/versions/${recordId}/promote`);
    });

    it.each(['launch', 'promote'])('points %s at the record id when given a version id', async (subcommand) => {
        await expect(command(subcommand, '20260101T000000000Z')).rejects.toThrow('apps builder versions list');
        expect(mocks.getClient).not.toHaveBeenCalled();
    });
});

describe('versionLine', () => {
    it('names the development task and commit of a task version', () => {
        expect(
            versionLine(
                summarizeAppVersion({
                    id: recordId,
                    account: 'a',
                    project: 'p',
                    app_id: 'site',
                    app_name: 'site',
                    version_id: 'v2',
                    kind: 'version',
                    state: 'ready',
                    promoted: true,
                    development_task_id: 'blog',
                    source_commit: 'f'.repeat(40),
                    created_at: '2026-11-27T10:16:00.000Z',
                    updated_at: '2026-11-27T10:16:00.000Z',
                }),
            ),
        ).toBe(
            `v2: ready, promoted, from development task blog, commit ${'f'.repeat(12)}, built 2026-11-27T10:16:00.000Z ` +
                `(record ${recordId})`,
        );
    });

    it('says which task a version built by hand from a task branch holds, and its branch and commit', () => {
        expect(
            versionLine(
                summarizeAppVersion({
                    id: recordId,
                    account: 'a',
                    project: 'p',
                    app_id: 'site',
                    app_name: 'site',
                    version_id: 'v3',
                    kind: 'version',
                    state: 'ready',
                    source_commit: 'e'.repeat(40),
                    storage: { source_git: { ref: 'e'.repeat(40), ref_type: 'commit', branch: 'agent/blog' } },
                    created_by: 'apikey:k1',
                    created_at: '2026-11-27T10:16:00.000Z',
                    updated_at: '2026-11-28T10:16:00.000Z',
                    built_at: '2026-11-27T10:20:00.000Z',
                }),
            ),
        ).toBe(
            `v3: ready, from development task blog's branch, not built by the task's run, agent/blog@${'e'.repeat(12)}, ` +
                `built 2026-11-27T10:20:00.000Z by apikey:k1 (record ${recordId})`,
        );
    });
});
