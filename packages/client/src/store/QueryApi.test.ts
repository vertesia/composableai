import type { ContentQueryPayload, ContentQueryResult } from '@vertesia/common';
import { describe, expect, expectTypeOf, it, vi } from 'vitest';
import { VertesiaClient } from '../client.js';
import type { DslQueryResult, QueryApi } from './QueryApi.js';

function createClientWithMockFetch(responseBody: unknown = { type: 'dsl', hits: [], total: 0 }) {
    const bodies: unknown[] = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const rawBody = input instanceof Request ? await input.text() : typeof init?.body === 'string' ? init.body : '';
        bodies.push(rawBody ? JSON.parse(rawBody) : undefined);
        return new Response(JSON.stringify(responseBody), {
            status: 200,
            headers: { 'content-type': 'application/json' },
        });
    });

    const client = new VertesiaClient({
        serverUrl: 'http://studio.local',
        storeUrl: 'http://store.local',
        tokenServerUrl: 'http://sts.local',
        fetch: fetchMock as unknown as typeof fetch,
    });

    return { client, bodies };
}

describe('QueryApi and top-level VertesiaClient aliases', () => {
    it('exposes client.query and client.collections as aliases for store topics', () => {
        const { client } = createClientWithMockFetch();
        expect(client.query).toBe(client.store.query);
        expect(client.collections).toBe(client.store.collections);
    });

    it('sends DSL queries without all_revisions unless explicitly true', async () => {
        const { client, bodies } = createClientWithMockFetch({
            type: 'dsl',
            hits: [{ id: 'doc-1', score: 1, source: { name: 'Report' } }],
            total: 1,
        });

        await client.query.dsl({ query: { match_all: {} }, size: 5 });
        const firstBody = bodies[0] as Record<string, unknown>;
        expect(firstBody).toEqual({ dsl: { query: { match_all: {} }, size: 5 } });
        expect('all_revisions' in firstBody).toBe(false);

        await client.query.dsl({ query: { match_all: {} } }, { all_revisions: false });
        const secondBody = bodies[1] as Record<string, unknown>;
        expect(secondBody).toEqual({ dsl: { query: { match_all: {} } } });
        expect('all_revisions' in secondBody).toBe(false);

        await client.query.dsl(
            { query: { match_all: {} }, _source: { includes: ['name'] } },
            { collection_id: 'col-1', all_revisions: true },
        );
        expect(bodies[2]).toEqual({
            dsl: { query: { match_all: {} }, _source: { includes: ['name'] } },
            collection_id: 'col-1',
            all_revisions: true,
        });
    });

    it('narrows return types while keeping broad execute(ContentQueryPayload) compatible', () => {
        const { client } = createClientWithMockFetch();
        type MyDoc = { name: string };

        expectTypeOf<Parameters<QueryApi['execute']>[0]>().toEqualTypeOf<ContentQueryPayload>();
        expectTypeOf<ReturnType<QueryApi['execute']>>().toEqualTypeOf<Promise<ContentQueryResult>>();

        const dslCall = () => client.query.dsl<MyDoc>({ query: { match_all: {} } });
        expectTypeOf<ReturnType<typeof dslCall>>().toEqualTypeOf<Promise<DslQueryResult<MyDoc>>>();

        const execDsl = () => client.query.execute<MyDoc>({ dsl: { query: { match_all: {} } } });
        expectTypeOf<ReturnType<typeof execDsl>>().toEqualTypeOf<Promise<DslQueryResult<MyDoc>>>();

        const execBroad = (payload: ContentQueryPayload) => client.query.execute(payload);
        expectTypeOf<ReturnType<typeof execBroad>>().toEqualTypeOf<Promise<DslQueryResult<Record<string, unknown>>>>();

        // @ts-expect-error dsl() requires a non-undefined DSL query object
        const _invalidDsl = () => client.query.dsl(undefined);
        void _invalidDsl;
    });
});
