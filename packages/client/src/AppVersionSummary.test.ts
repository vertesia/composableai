import type { AppVersionRecord } from '@vertesia/common';
import { describe, expect, it, vi } from 'vitest';
import {
    appVersionBuilder,
    appVersionSource,
    compareAppVersionsByBuild,
    summarizeAppVersion,
} from './AppVersionSummary.js';
import { VertesiaClient } from './client.js';

const commit = 'a'.repeat(40);

function version(overrides: Partial<AppVersionRecord>): AppVersionRecord {
    return {
        id: '0123456789abcdef01234567',
        account: 'account',
        project: 'project',
        app_id: 'site',
        app_name: 'site',
        version_id: 'v1',
        kind: 'version',
        state: 'ready',
        created_at: '2026-01-01T00:00:00.000Z',
        updated_at: '2026-02-01T00:00:00.000Z',
        ...overrides,
    };
}

describe('compareAppVersionsByBuild', () => {
    it('orders by build, then by when a failed build failed, never by the last update', () => {
        const sorted = [
            version({ id: 'old', built_at: '2026-01-02T00:00:00.000Z', updated_at: '2026-03-01T00:00:00.000Z' }),
            version({ id: 'failed-later', checked_at: '2026-01-04T00:00:00.000Z' }),
            version({ id: 'new', built_at: '2026-01-03T00:00:00.000Z' }),
        ].sort(compareAppVersionsByBuild);
        expect(sorted.map(({ id }) => id)).toEqual(['failed-later', 'new', 'old']);
    });
});

describe('appVersionSource', () => {
    it('reads the branch from a branch ref, and the commit from the git source, when the record has neither', () => {
        expect(
            appVersionSource(version({ storage: { source_git: { ref: 'agent/blog', ref_type: 'branch', commit } } })),
        ).toEqual({
            branch: 'agent/blog',
            commit,
            label: `agent/blog@${commit.slice(0, 12)}`,
            development_task_id: 'blog',
            built_outside_task_run: true,
        });
    });

    it('names a commit without a branch, and prefers the task that recorded the build', () => {
        expect(appVersionSource(version({ source_commit: commit, development_task_id: 'initial' }))).toEqual({
            commit,
            label: `commit ${commit.slice(0, 12)}`,
            development_task_id: 'initial',
        });
        expect(appVersionSource(version({ storage: { source_git: { ref: commit, ref_type: 'commit' } } }))).toEqual({});
    });
});

describe('appVersionBuilder', () => {
    it('reads the principal an agent token acted for', () => {
        expect(appVersionBuilder('agent:acc:proj:1796040727292:user:u1')).toBe('user:u1');
        expect(appVersionBuilder('apikey:k1')).toBe('apikey:k1');
        expect(appVersionBuilder(undefined)).toBeUndefined();
    });
});

describe('summarizeAppVersion', () => {
    it("describes a task run's version with its branch, commit, builder's name and address", () => {
        expect(
            summarizeAppVersion(
                version({
                    promoted: true,
                    development_task_id: 'blog',
                    source_commit: commit,
                    storage: { source_git: { ref: commit, ref_type: 'commit', branch: 'agent/blog' } },
                    created_by: 'agent:acc:proj:1:user:u1',
                    built_at: '2026-01-02T00:00:00.000Z',
                    title: 'Blog',
                    urls: { app_url: 'https://apps.example/site/versions/v1/app/' },
                }),
                new Map([['user:u1', 'Ada']]),
            ),
        ).toEqual({
            version_id: 'v1',
            record_id: '0123456789abcdef01234567',
            state: 'ready',
            promoted: true,
            development_task_id: 'blog',
            source: `agent/blog@${'a'.repeat(12)}`,
            built_at: '2026-01-02T00:00:00.000Z',
            built_by: 'Ada',
            title: 'Blog',
            app_url: 'https://apps.example/site/versions/v1/app/',
        });
    });

    it('names the task of a version built by hand from its branch, and says no task run built it', () => {
        const summary = summarizeAppVersion(
            version({ storage: { source_git: { ref: commit, ref_type: 'commit', branch: 'agent/blog' } } }),
        );
        expect(summary).toMatchObject({ development_task_id: 'blog', built_outside_task_run: true, promoted: false });
        expect(summary.source).toBe('agent/blog');
    });

    it('leaves out the task of a version built from the template', () => {
        const summary = summarizeAppVersion(
            version({
                source_commit: commit,
                storage: { source_git: { ref: commit, ref_type: 'commit', branch: 'main' } },
                created_by: 'user:u2',
            }),
        );
        expect(summary.development_task_id).toBeUndefined();
        expect(summary.built_outside_task_run).toBeUndefined();
        expect(summary).toMatchObject({ source: `main@${'a'.repeat(12)}`, built_by: 'user:u2' });
    });
});

describe('AppsApi.listVersionSummaries', () => {
    it("lists an app's versions newest first, with the builders' names", async () => {
        const requests: Request[] = [];
        let resolved: unknown;
        const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
            const request = new Request(input, init);
            if (request.url.includes('/refs/resolve')) {
                resolved = await request.json();
                return Response.json([{ id: 'u1', type: 'user', name: 'Ada' }]);
            }
            return Response.json([
                version({ id: 'old', version_id: 'v1', built_at: '2026-01-02T00:00:00.000Z' }),
                version({
                    id: 'new',
                    version_id: 'v2',
                    built_at: '2026-01-03T00:00:00.000Z',
                    created_by: 'agent:acc:proj:1:user:u1',
                }),
            ]);
        });
        const client = new VertesiaClient({
            serverUrl: 'https://api.example.com',
            storeUrl: 'https://store.example.com',
            fetch,
            onRequest: (request) => requests.push(request),
        });

        const summaries = await client.apps.listVersionSummaries('site', { kind: 'version', limit: 5 });

        expect(summaries.map((summary) => [summary.version_id, summary.built_by])).toEqual([
            ['v2', 'Ada'],
            ['v1', undefined],
        ]);
        expect(requests[0]?.url).toBe('https://api.example.com/api/v1/apps/versions?app_id=site&kind=version&limit=5');
        expect(resolved).toEqual({ refs: [{ type: 'User', id: 'u1' }] });
    });
});
