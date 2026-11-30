import { MockActivityEnvironment } from '@temporalio/testing';
import { ContentEventName, type DSLActivityExecutionPayload } from '@vertesia/common';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { type ExecuteRemoteActivityParams, executeRemoteActivity } from './executeRemoteActivity.js';

vi.stubGlobal('fetch', vi.fn());

vi.mock('../utils/client.js', async () => {
    const { VertesiaClient } = await import('@vertesia/client');
    const client = new VertesiaClient({
        serverUrl: 'http://mock-studio',
        storeUrl: 'http://mock-store',
        tokenServerUrl: 'http://mock-token-server',
        fetch: (input, init) => globalThis.fetch(input, init),
    });
    vi.spyOn(client.apps, 'validateUrl').mockResolvedValue({ valid: true });
    return { getVertesiaClient: vi.fn().mockReturnValue(client) };
});

let testEnv: MockActivityEnvironment;
const mockFetch = vi.mocked(fetch);

beforeAll(async () => {
    testEnv = new MockActivityEnvironment();
});

beforeEach(() => {
    vi.clearAllMocks();
    mockFetch.mockReset();
});

const createPayload = (
    overrides: Partial<ExecuteRemoteActivityParams> = {},
): DSLActivityExecutionPayload<ExecuteRemoteActivityParams> => {
    const params = {
        url: 'https://tool-server.test/api/activities/nlp',
        activity_name: 'analyze_sentiment',
        params: { text: 'Hello world' },
        app_install_id: 'install-123',
        app_name: 'nlp-app',
        ...overrides,
    } satisfies ExecuteRemoteActivityParams;
    return {
        auth_token:
            'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJodHRwOi8vbW9jay10b2tlbi1zZXJ2ZXIiLCJzdWIiOiJ0ZXN0In0.sig',
        account_id: 'acc-123',
        project_id: 'proj-456',
        params,
        config: {
            studio_url: 'http://mock-studio',
            store_url: 'http://mock-store',
        },
        workflow_name: 'TestWorkflow',
        event: ContentEventName.create,
        objectIds: [],
        vars: {},
        activity: { name: 'executeRemoteActivity', params: params as unknown as Record<string, unknown> },
    };
};

describe('executeRemoteActivity', () => {
    it('should upgrade a refused token before replaying the same remote activity payload', async () => {
        const exp = Math.floor(Date.now() / 1000) + 3600;
        const jwt = (version: number) =>
            `e30.${Buffer.from(JSON.stringify({ version, exp })).toString('base64url')}.signature`;
        const payload = { ...createPayload(), auth_token: jwt(0) };
        const seen: RequestInit[] = [];
        mockFetch.mockImplementation(async (input, init) => {
            const req = new Request(input, init);
            if (req.url === 'http://mock-token-server/token/upgrade') {
                return Response.json({ token: jwt(1), token_type: 'Bearer', jwt_version: 1, expires_in: 3600 });
            }
            seen.push(init ?? {});
            return req.headers.get('authorization') === `Bearer ${jwt(1)}`
                ? Response.json({ result: 'done' })
                : Response.json({ errorCode: 'TOKEN_VERSION_TOO_OLD' }, { status: 401 });
        });
        expect(await testEnv.run(executeRemoteActivity, payload)).toBe('done');
        expect(seen).toHaveLength(2);
        expect(seen[0].body).toBe(seen[1].body);
        expect(seen.every((init) => init.redirect === 'manual')).toBe(true);
        expect(mockFetch).toHaveBeenCalledTimes(3);
        mockFetch.mockReset();
    });

    it('should preserve a definitive upgrade refusal as the activity error cause', async () => {
        const exp = Math.floor(Date.now() / 1000) + 3500;
        const payload = {
            ...createPayload(),
            auth_token: `e30.${Buffer.from(JSON.stringify({ exp })).toString('base64url')}.signature`,
        };
        mockFetch.mockResolvedValueOnce(Response.json({ errorCode: 'TOKEN_VERSION_TOO_OLD' }, { status: 401 }));
        mockFetch.mockResolvedValueOnce(Response.json({ errorCode: 'TOKEN_UPGRADE_UNSUPPORTED' }, { status: 409 }));
        await expect(testEnv.run(executeRemoteActivity, payload)).rejects.toMatchObject({
            cause: { status: 409, payload: { errorCode: 'TOKEN_UPGRADE_UNSUPPORTED' } },
        });
        expect(mockFetch).toHaveBeenCalledTimes(2);
    });

    it('should post correct payload and return result on success', async () => {
        mockFetch.mockResolvedValueOnce(
            new Response(JSON.stringify({ result: { score: 0.95 }, is_error: false }), {
                status: 200,
                headers: { 'Content-Type': 'application/json' },
            }),
        );

        const result: unknown = await testEnv.run(executeRemoteActivity, createPayload());
        expect(result).toEqual({ score: 0.95 });

        expect(mockFetch).toHaveBeenCalledOnce();
        const [url, opts] = mockFetch.mock.calls[0];
        expect(url).toBe('https://tool-server.test/api/activities/nlp');
        expect(opts?.method).toBe('POST');
        expect(new Headers(opts?.headers).get('content-type')).toBe('application/json');
        expect(new Headers(opts?.headers).get('accept')).toBe('application/json');
        // Verify the auth header is forwarded
        expect(new Headers(opts?.headers).get('authorization')).toMatch(/^Bearer /);

        // Verify the body structure
        const body = JSON.parse(opts?.body as string);
        expect(body.activity_name).toBe('analyze_sentiment');
        expect(body.params).toEqual({ text: 'Hello world' });
        expect(body.metadata.app_install_id).toBe('install-123');
        expect(body.metadata.endpoints).toEqual({ studio: 'http://mock-studio', store: 'http://mock-store' });
        // auth_token should NOT be in the payload (it's in the Authorization header)
        expect(body.auth_token).toBeUndefined();
    });

    it('should throw on HTTP error (4xx/5xx)', async () => {
        mockFetch.mockResolvedValueOnce(
            new Response(JSON.stringify({ error: 'Activity not found', is_error: true }), {
                status: 404,
                statusText: 'Not Found',
            }),
        );

        await expect(testEnv.run(executeRemoteActivity, createPayload())).rejects.toThrow(
            'Remote activity analyze_sentiment failed: Activity not found',
        );
    });

    it('should throw on network error (for Temporal retry)', async () => {
        mockFetch.mockRejectedValueOnce(new Error('Connection refused'));

        await expect(testEnv.run(executeRemoteActivity, createPayload())).rejects.toThrow(
            /Failed to reach remote activity endpoint/,
        );
    });

    it('should throw on invalid JSON response', async () => {
        mockFetch.mockResolvedValueOnce(new Response('not json', { status: 200 }));

        await expect(testEnv.run(executeRemoteActivity, createPayload())).rejects.toThrow(/returned invalid JSON/);
    });

    it('should throw when response indicates is_error', async () => {
        mockFetch.mockResolvedValueOnce(
            new Response(JSON.stringify({ result: null, is_error: true, error: 'Something went wrong' }), {
                status: 200,
                headers: { 'Content-Type': 'application/json' },
            }),
        );

        await expect(testEnv.run(executeRemoteActivity, createPayload())).rejects.toThrow(
            'Remote activity analyze_sentiment: Something went wrong',
        );
    });

    it('should forward app_settings in metadata', async () => {
        mockFetch.mockResolvedValueOnce(
            new Response(JSON.stringify({ result: 'ok', is_error: false }), {
                status: 200,
                headers: { 'Content-Type': 'application/json' },
            }),
        );

        await testEnv.run(executeRemoteActivity, createPayload({ app_settings: { api_key: 'secret' } }));

        const body = JSON.parse(mockFetch.mock.calls[0][1]?.body as string);
        expect(body.metadata.app_settings).toEqual({ api_key: 'secret' });
    });
});
