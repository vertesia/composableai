import { createHmac } from 'node:crypto';
import { log } from '@temporalio/activity';
import { MockActivityEnvironment } from '@temporalio/testing';
import type { VertesiaClient } from '@vertesia/client';
import {
    ApiVersions,
    type AuthTokenPayload,
    ContentEventName,
    type DSLActivityExecutionPayload,
    PrincipalType,
    type WebHookSpec,
} from '@vertesia/common';
import { afterEach, beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { setOutboundFetch } from '../security/ssrf.js';
import { getVertesiaClient } from '../utils/client.js';
import {
    setWebhookDeliverySigner,
    type WebhookDeliverySigner,
    type WebhookDeliverySignRequest,
} from '../utils/webhookDeliverySigner.js';
import {
    MAX_ERROR_BODY_BYTES,
    type NotifyWebhookParams,
    type NotifyWebhookResult,
    notifyWebhook,
    readBoundedText,
    type WebhookNotificationPayload,
    webhookLogTarget,
} from './notifyWebhook.js';

const mockValidateUrl = vi.hoisted(() => vi.fn());
const mockPost = vi.hoisted(() => vi.fn());
const mockWithApiKey = vi.hoisted(() => vi.fn());

vi.mock('../utils/client.js', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../utils/client.js')>();
    return {
        ...actual,
        getVertesiaClient: vi.fn(
            () =>
                ({
                    tokenServerUrl: 'http://mock-token-server',
                    post: mockPost,
                    withApiKey: mockWithApiKey,
                    apps: {
                        validateUrl: mockValidateUrl,
                    },
                }) as unknown as VertesiaClient,
        ),
    };
});

// Mock fetch globally
vi.stubGlobal('fetch', vi.fn());

let testEnv: MockActivityEnvironment;

/** The routing headers every request carries, signed or not. */
const ROUTING_HEADERS = {
    'X-Vertesia-Delivery-Id': 'wf_run_id:completed',
    'X-Vertesia-Account-Id': 'unset',
    'X-Vertesia-Project-Id': 'unset',
};
const mockFetch = vi.mocked(fetch);

describe('readBoundedText', () => {
    it('returns a body within the cap untouched', async () => {
        await expect(readBoundedText(new Response('hello'), 16)).resolves.toBe('hello');
    });

    it('does not mark a body exactly at the cap as truncated', async () => {
        await expect(readBoundedText(new Response('12345678'), 8)).resolves.toBe('12345678');
    });

    it('cuts a larger body at the cap and marks it', async () => {
        await expect(readBoundedText(new Response('123456789'), 8)).resolves.toBe('12345678… [truncated at 8 bytes]');
    });

    it('returns an empty string when there is no body', async () => {
        await expect(readBoundedText(new Response(null, { status: 500 }), 8)).resolves.toBe('');
    });
});

describe('webhookLogTarget', () => {
    it('drops user info and fragment, redacts credential parameters and keeps identifiers', () => {
        expect(webhookLogTarget('https://user:secret@example.test/hook?documentId=d-1&token=sensitive#fragment')).toBe(
            'https://example.test/hook?documentId=d-1&token=[redacted]',
        );
    });
});

beforeAll(async () => {
    testEnv = new MockActivityEnvironment();
});

beforeEach(() => {
    vi.clearAllMocks();
    mockValidateUrl.mockResolvedValue({ valid: true });
});

function createToken(overrides: Partial<AuthTokenPayload> = {}): string {
    const claims = {
        sub: 'service_account:account-1:project-1:1',
        name: 'Event subscription automation',
        type: PrincipalType.ServiceAccount,
        account: { id: 'account-1', name: 'Account' },
        account_roles: [],
        accounts: [{ id: 'account-1', name: 'Account' }],
        project: { id: 'project-1', name: 'Project', account: 'account-1' },
        project_roles: [],
        apps: [],
        groups: [],
        iss: 'http://mock-token-server',
        aud: 'http://mock-token-server',
        exp: Math.floor(Date.now() / 1000) + 3600,
        ...overrides,
    } satisfies AuthTokenPayload;
    return `header.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.signature`;
}

const defaultParams = {
    webhook: 'https://vertesia.test',
    method: 'POST' as const,
    detail: { message: 'Hello World' },
    workflow_id: 'wf_id',
    workflow_type: 'wfFuncName',
    workflow_run_id: 'wf_run_id',
    event_name: 'completed',
} satisfies NotifyWebhookParams;

// Helper function to create test payload
const createTestPayload = (
    params: Partial<NotifyWebhookParams> = {},
): DSLActivityExecutionPayload<NotifyWebhookParams> => {
    const mergedParams = { ...defaultParams, ...params };
    return {
        auth_token:
            process.env.VERTESIA_KEY ||
            'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJodHRwOi8vbW9jay10b2tlbi1zZXJ2ZXIiLCJzdWIiOiJ0ZXN0In0.signature',
        account_id: 'unset',
        project_id: 'unset',
        params: mergedParams,
        config: {
            studio_url: 'http://mock-studio',
            store_url: 'http://mock-store',
        },
        workflow_name: '',
        event: ContentEventName.create,
        objectIds: [],
        vars: {},
        activity: { name: 'notifyWebhook', params: mergedParams },
    };
};

describe('Webhook should be notified', () => {
    it("reads the completed interaction run with the activity's own client, which carries the run's headers", async () => {
        const withApiVersion = vi.fn();
        const get = vi.fn().mockResolvedValue({ id: 'run-1', status: 'completed', result: { answer: 42 } });
        withApiVersion.mockReturnValue({ runs: { get } });
        const client = vi.mocked(getVertesiaClient);
        const defaultClient = client.getMockImplementation();
        client.mockImplementation(
            () => ({ apps: { validateUrl: mockValidateUrl }, withApiVersion }) as unknown as VertesiaClient,
        );
        onTestFinished(() => {
            if (defaultClient) client.mockImplementation(defaultClient);
        });
        mockFetch.mockResolvedValueOnce({
            ok: true,
            status: 200,
            statusText: 'OK',
            url: defaultParams.webhook,
            headers: new Headers(),
        } as Response);

        await testEnv.run(
            notifyWebhook,
            createTestPayload({
                workflow_type: 'ExecuteInteractionWorkflow',
                event_name: 'workflow_completed',
                detail: { run_id: 'run-1' },
            }),
        );

        expect(withApiVersion).toHaveBeenCalledWith(null);
        expect(get).toHaveBeenCalledWith('run-1');
    });

    it.each([
        defaultParams.webhook,
        { url: defaultParams.webhook },
        { url: defaultParams.webhook, version: ApiVersions.COMPLETION_RESULT_V1 - 1 },
    ])('should send the legacy POST format for webhook %j', async (webhook) => {
        // Mock successful response
        const mockResponse = {
            ok: true,
            status: 200,
            statusText: 'OK',
            url: defaultParams.webhook,
            headers: new Headers(),
        };
        mockFetch.mockResolvedValueOnce(mockResponse as Response);

        const payload = createTestPayload({ webhook });
        const res: NotifyWebhookResult = await testEnv.run(notifyWebhook, payload);

        // Verify fetch was called with correct parameters (old format wraps detail in result)
        expect(mockFetch).toHaveBeenCalledWith(defaultParams.webhook, {
            method: 'POST',
            body: JSON.stringify({
                workflowId: 'wf_id',
                runId: 'wf_run_id',
                status: 'completed',
                result: { message: 'Hello World' },
            }),
            headers: {
                'Content-Type': 'application/json',
                ...ROUTING_HEADERS,
            },
            redirect: 'manual',
        });

        // Verify response
        expect(res).toEqual({
            status: 200,
            message: 'OK',
            url: defaultParams.webhook,
        });
    });

    it('should throw when POST returns server error', async () => {
        // Mock error response with response body
        const mockResponse = {
            ok: false,
            status: 500,
            statusText: 'Internal Server Error',
            url: defaultParams.webhook,
            headers: new Headers(),
            body: new Response('{"error": "Database connection failed", "code": "DB_ERROR"}').body,
        } as unknown as Response;
        mockFetch.mockResolvedValueOnce(mockResponse);

        const payload = createTestPayload();

        // Expect the function to throw an error with response payload
        await expect(testEnv.run(notifyWebhook, payload)).rejects.toMatchObject({
            message: `Webhook Notification to ${defaultParams.webhook} failed with status: 500 Internal Server Error - Response: {"error": "Database connection failed", "code": "DB_ERROR"}`,
            type: 'WebhookEndpointError',
            nonRetryable: false,
        });

        // Verify fetch was called with correct parameters (old format wraps detail in result)
        expect(mockFetch).toHaveBeenCalledWith(defaultParams.webhook, {
            method: 'POST',
            body: JSON.stringify({
                workflowId: 'wf_id',
                runId: 'wf_run_id',
                status: 'completed',
                result: { message: 'Hello World' },
            }),
            headers: {
                'Content-Type': 'application/json',
                ...ROUTING_HEADERS,
            },
            redirect: 'manual',
        });
    });

    it.each([404, 409, 410])('does not retry a %i answer', async (status) => {
        mockFetch.mockResolvedValueOnce(new Response('rejected', { status }));

        await expect(testEnv.run(notifyWebhook, createTestPayload())).rejects.toMatchObject({
            type: 'WebhookEndpointError',
            nonRetryable: true,
        });
    });

    it.each([400, 401, 403, 408, 422, 425, 429, 503])('retries a %i answer', async (status) => {
        mockFetch.mockResolvedValueOnce(new Response(null, { status }));

        await expect(testEnv.run(notifyWebhook, createTestPayload())).rejects.toMatchObject({
            type: 'WebhookEndpointError',
            nonRetryable: false,
        });
    });

    it('truncates an oversized error response body instead of buffering it', async () => {
        const chunk = new Uint8Array(16 * 1024).fill(0x61); // 'a'
        let pulled = 0;
        let cancelled = false;
        // An endless body: reading it whole would never finish, so the activity must stop at the cap.
        const body = new ReadableStream<Uint8Array>({
            pull(controller) {
                pulled++;
                controller.enqueue(chunk);
            },
            cancel() {
                cancelled = true;
            },
        });
        mockFetch.mockResolvedValueOnce({
            ok: false,
            status: 502,
            statusText: 'Bad Gateway',
            url: defaultParams.webhook,
            headers: new Headers(),
            body,
        } as unknown as Response);

        const error = await testEnv.run(notifyWebhook, createTestPayload()).catch((err: unknown) => err);

        expect(error).toMatchObject({ type: 'WebhookEndpointError' });
        const message = (error as Error).message;
        expect(message).toContain(`… [truncated at ${MAX_ERROR_BODY_BYTES} bytes]`);
        expect(message.length).toBeLessThan(MAX_ERROR_BODY_BYTES + 1024);
        expect(cancelled).toBe(true);
        expect(pulled).toBeLessThan(20);
    });

    it('should throw when POST fails with network error', async () => {
        // Mock fetch to throw a network error
        const networkError = new Error('Network request failed');
        mockFetch.mockRejectedValueOnce(networkError);

        const payload = createTestPayload();

        // Expect the function to throw the network error
        await expect(testEnv.run(notifyWebhook, payload)).rejects.toThrow('Network request failed');

        // Verify fetch was called with correct parameters (old format wraps detail in result)
        expect(mockFetch).toHaveBeenCalledWith(defaultParams.webhook, {
            method: 'POST',
            body: JSON.stringify({
                workflowId: 'wf_id',
                runId: 'wf_run_id',
                status: 'completed',
                result: { message: 'Hello World' },
            }),
            headers: {
                'Content-Type': 'application/json',
                ...ROUTING_HEADERS,
            },
            redirect: 'manual',
        });
    });

    it('returns the called URL without its credential, since the result is recorded in the run history', async () => {
        const secret = 'callback-secret-0042';
        const webhook = `https://receiver.example.com/hooks/done?recordId=r-1&apiKey=${secret}`;
        mockFetch.mockResolvedValueOnce({
            ok: true,
            status: 200,
            statusText: 'OK',
            url: webhook,
            headers: new Headers(),
        } as unknown as Response);

        const result = await testEnv.run(notifyWebhook, createTestPayload({ webhook }));

        expect(result).toEqual({
            status: 200,
            message: 'OK',
            url: 'https://receiver.example.com/hooks/done?recordId=r-1&apiKey=[redacted]',
        });
    });

    it('logs a non-2xx answer with the receiver, the tenant and the status, never the URL credential', async () => {
        const warn = vi.spyOn(log, 'warn');
        const secret = 'callback-secret-0042';
        const webhook = `https://receiver.example.com/hooks/done?recordId=r-1&event=&apiKey=${secret}`;
        mockFetch.mockResolvedValueOnce({
            ok: false,
            status: 404,
            statusText: 'Not Found',
            url: webhook,
            headers: new Headers(),
            body: new Response('{"status":404,"message":"doc-1"}').body,
        } as unknown as Response);
        const payload = {
            ...createTestPayload({ webhook }),
            account_id: 'a1b2c3d4e5f6a7b8c9aa1111',
            project_id: 'f6e5d4c3b2a1f0e9d8cb2222',
        };

        const error = await testEnv.run(notifyWebhook, payload).catch((err: unknown) => err);

        expect(String((error as Error).message)).not.toContain(secret);
        expect(warn).toHaveBeenCalledWith(
            'Webhook endpoint returned an error - 404 Not Found',
            expect.objectContaining({
                event: 'webhook_delivery_failed',
                failure_type: 'http_status',
                status: 404,
                url: 'https://receiver.example.com/hooks/done?recordId=r-1&event=&apiKey=[redacted]',
                workflow_id: 'wf_id',
                workflow_type: 'wfFuncName',
                event_name: 'completed',
                attempt: 1,
                vertesia: {
                    account_id: 'a1b2c3d4e5f6a7b8c9aa1111',
                    project_id: 'f6e5d4c3b2a1f0e9d8cb2222',
                    tenant_id: 'aa1111_cb2222',
                },
            }),
        );
        expect(JSON.stringify(warn.mock.calls)).not.toContain(secret);
        warn.mockRestore();
    });

    it('warns with the network cause when the endpoint cannot be reached', async () => {
        const warn = vi.spyOn(log, 'warn');
        const errorLog = vi.spyOn(log, 'error');
        const connectFailure = new TypeError('fetch failed', {
            cause: Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' }),
        });
        mockFetch.mockRejectedValueOnce(connectFailure);

        await expect(testEnv.run(notifyWebhook, createTestPayload())).rejects.toMatchObject({
            type: 'WebhookEndpointUnreachable',
            nonRetryable: false,
            cause: connectFailure,
        });

        expect(warn).toHaveBeenCalledWith(
            'An error occurred while notifying webhook',
            expect.objectContaining({
                event: 'webhook_delivery_failed',
                failure_type: 'unreachable',
                error: 'fetch failed',
                cause: 'ECONNREFUSED',
                workflow_id: 'wf_id',
            }),
        );
        expect(errorLog).not.toHaveBeenCalled();
        warn.mockRestore();
        errorLog.mockRestore();
    });

    it('types a request timeout as an unreachable endpoint', async () => {
        const timeoutAbort = new DOMException('This operation was aborted', 'AbortError');
        mockFetch.mockRejectedValueOnce(timeoutAbort);

        await expect(testEnv.run(notifyWebhook, createTestPayload())).rejects.toMatchObject({
            type: 'WebhookEndpointUnreachable',
            cause: timeoutAbort,
        });
    });

    it('keeps a request fetch rejects before contacting the receiver at error, unclassified', async () => {
        const warn = vi.spyOn(log, 'warn');
        const errorLog = vi.spyOn(log, 'error');
        const invalidHeader = new TypeError('Headers.append: "Bad Header" is an invalid header name.');
        mockFetch.mockRejectedValueOnce(invalidHeader);

        await expect(testEnv.run(notifyWebhook, createTestPayload())).rejects.toBe(invalidHeader);

        expect(errorLog).toHaveBeenCalledWith(
            'An error occurred while notifying webhook',
            expect.objectContaining({ error: invalidHeader.message, workflow_id: 'wf_id' }),
        );
        expect(warn).not.toHaveBeenCalledWith('An error occurred while notifying webhook', expect.anything());
        warn.mockRestore();
        errorLog.mockRestore();
    });

    it.each([
        [
            'validation_unavailable',
            'warn',
            () => mockValidateUrl.mockRejectedValueOnce(Object.assign(new Error('unavailable'), { statusCode: 503 })),
        ],
        [
            'url_validation',
            'warn',
            () => mockValidateUrl.mockRejectedValueOnce(new Error('Access to internal hosts is not allowed')),
        ],
        [
            'redirect_blocked',
            'warn',
            () =>
                mockFetch.mockResolvedValueOnce(
                    new Response(null, { status: 302, headers: { Location: 'https://example.com/elsewhere' } }),
                ),
        ],
        [
            'request_error',
            'error',
            () =>
                mockFetch.mockRejectedValueOnce(
                    new TypeError('Headers.append: "Bad Header" is an invalid header name.'),
                ),
        ],
    ] as const)('logs failure_type %s on the failed delivery', async (failureType, level, arrange) => {
        const spy = vi.spyOn(log, level);
        try {
            arrange();
            await testEnv.run(notifyWebhook, createTestPayload()).catch(() => undefined);
            expect(spy).toHaveBeenCalledWith(
                expect.any(String),
                expect.objectContaining({
                    event: 'webhook_delivery_failed',
                    failure_type: failureType,
                    workflow_id: 'wf_id',
                }),
            );
        } finally {
            spy.mockRestore();
        }
    });

    it('should block URLs rejected by central URL validation', async () => {
        mockValidateUrl.mockRejectedValueOnce(new Error('Access to internal hosts is not allowed'));

        const payload = createTestPayload({
            webhook: 'https://metadata.google.internal/computeMetadata/v1/',
        });

        await expect(testEnv.run(notifyWebhook, payload)).rejects.toThrow(
            'Webhook endpoint blocked: Access to internal hosts is not allowed',
        );
        expect(mockFetch).not.toHaveBeenCalled();
    });

    it('should retry transient central URL validation failures', async () => {
        const transientError = Object.assign(new Error('studio-server unavailable'), { statusCode: 503 });
        mockValidateUrl.mockRejectedValueOnce(transientError);

        const payload = createTestPayload();

        await expect(testEnv.run(notifyWebhook, payload)).rejects.toThrow('studio-server unavailable');
        expect(mockFetch).not.toHaveBeenCalled();
    });

    it.each([400, 403, 409])('should block a %i from central URL validation', async (statusCode) => {
        mockValidateUrl.mockRejectedValueOnce(Object.assign(new Error('rejected'), { statusCode }));

        await expect(testEnv.run(notifyWebhook, createTestPayload())).rejects.toMatchObject({
            message: 'Webhook endpoint blocked: rejected',
            nonRetryable: true,
        });
        expect(mockFetch).not.toHaveBeenCalled();
    });

    it.each([408, 425, 429])('should retry a %i from central URL validation', async (status) => {
        // The client's RequestError carries the HTTP status as `status`.
        const throttled = Object.assign(new Error('try again later'), { status });
        mockValidateUrl.mockRejectedValueOnce(throttled);

        await expect(testEnv.run(notifyWebhook, createTestPayload())).rejects.toBe(throttled);
        expect(mockFetch).not.toHaveBeenCalled();
    });

    it('should block webhook redirects', async () => {
        mockFetch.mockResolvedValueOnce(
            new Response(null, {
                status: 302,
                statusText: 'Found',
                headers: {
                    Location: 'https://example.com/redirected',
                },
            }),
        );

        const payload = createTestPayload();

        await expect(testEnv.run(notifyWebhook, payload)).rejects.toThrow('Webhook endpoint blocked: Request to');
        expect(mockFetch).toHaveBeenCalledWith(defaultParams.webhook, {
            method: 'POST',
            body: JSON.stringify({
                workflowId: 'wf_id',
                runId: 'wf_run_id',
                status: 'completed',
                result: { message: 'Hello World' },
            }),
            headers: {
                'Content-Type': 'application/json',
                ...ROUTING_HEADERS,
            },
            redirect: 'manual',
        });
    });

    it('connects through the outbound fetch the host installed, not the global fetch', async () => {
        // URL validation runs in Studio against the addresses the hostname resolves to then. Only a host-installed
        // fetch can check the address the worker actually connects to (DNS rebinding).
        const boundFetch = vi.fn(async () => new Response(null, { status: 200, statusText: 'OK' }));
        setOutboundFetch(boundFetch);
        try {
            await testEnv.run(notifyWebhook, createTestPayload());

            expect(boundFetch).toHaveBeenCalledWith(
                defaultParams.webhook,
                expect.objectContaining({ method: 'POST', redirect: 'manual' }),
            );
            expect(mockFetch).not.toHaveBeenCalled();
        } finally {
            setOutboundFetch(undefined);
        }
    });

    it('should send a raw body when provided', async () => {
        const mockResponse = {
            ok: true,
            status: 202,
            statusText: 'Accepted',
            url: defaultParams.webhook,
            headers: new Headers(),
        };
        mockFetch.mockResolvedValueOnce(mockResponse as Response);

        const body = JSON.stringify({ event: { event_id: 'evt-1' } });
        const payload = createTestPayload({
            body,
            headers: {
                'content-type': 'application/json',
                'X-Vertesia-Event-Id': 'evt-1',
            },
            timeout_ms: 5000,
        });

        const res: NotifyWebhookResult = await testEnv.run(notifyWebhook, payload);

        expect(mockFetch).toHaveBeenCalledTimes(1);
        const [url, options] = mockFetch.mock.calls[0];
        expect(url).toBe(defaultParams.webhook);
        expect(options).toMatchObject({
            method: 'POST',
            body,
            headers: {
                'content-type': 'application/json',
                'X-Vertesia-Event-Id': 'evt-1',
            },
        });
        expect(options?.signal).toBeInstanceOf(AbortSignal);
        expect(res).toEqual({
            status: 202,
            message: 'Accepted',
            url: defaultParams.webhook,
        });
    });

    it('authenticates an app hook with the existing workflow token when it is still fresh', async () => {
        const token = createToken();
        mockFetch.mockResolvedValueOnce(
            new Response(null, {
                status: 202,
                statusText: 'Accepted',
                headers: { 'content-type': 'application/json' },
            }),
        );

        const payload = createTestPayload({
            body: JSON.stringify({ event: { event_id: 'evt-1' } }),
            auth_mode: 'vertesia',
        });
        payload.auth_token = token;

        await expect(testEnv.run(notifyWebhook, payload)).resolves.toMatchObject({ status: 202 });

        expect(mockPost).not.toHaveBeenCalled();
        expect(mockFetch).toHaveBeenCalledWith(
            defaultParams.webhook,
            expect.objectContaining({
                headers: expect.objectContaining({ Authorization: `Bearer ${token}` }),
            }),
        );
    });

    it('sends a near-expiry app-hook token as is, without asking the STS to renew it', async () => {
        const token = createToken({
            exp: Math.floor(Date.now() / 1000) + 60,
        });
        mockFetch.mockResolvedValueOnce(
            new Response(null, {
                status: 202,
                statusText: 'Accepted',
                headers: { 'content-type': 'application/json' },
            }),
        );

        const payload = createTestPayload({
            body: JSON.stringify({ event: { event_id: 'evt-1' } }),
            auth_mode: 'vertesia',
        });
        payload.auth_token = token;

        await expect(testEnv.run(notifyWebhook, payload)).resolves.toMatchObject({ status: 202 });

        expect(mockPost).not.toHaveBeenCalled();
        expect(mockWithApiKey).not.toHaveBeenCalled();
        expect(mockFetch).toHaveBeenCalledWith(
            defaultParams.webhook,
            expect.objectContaining({
                headers: expect.objectContaining({ Authorization: `Bearer ${token}` }),
            }),
        );
    });

    it('fails an app hook whose token has expired without calling the app', async () => {
        const token = createToken({
            exp: Math.floor(Date.now() / 1000) - 1,
        });

        const payload = createTestPayload({
            body: JSON.stringify({ event: { event_id: 'evt-1' } }),
            auth_mode: 'vertesia',
        });
        payload.auth_token = token;

        await expect(testEnv.run(notifyWebhook, payload)).rejects.toMatchObject({
            type: 'AppHookAuthTokenExpired',
            nonRetryable: true,
        });

        expect(mockPost).not.toHaveBeenCalled();
        expect(mockFetch).not.toHaveBeenCalled();
    });

    it('should send workflow info in new POST format when detail is undefined', async () => {
        // Mock successful response
        const mockResponse = {
            ok: true,
            status: 200,
            statusText: 'OK',
            url: 'https://vertesia.test',
            headers: new Headers(),
        };
        mockFetch.mockResolvedValueOnce(mockResponse as Response);

        // Create webhook spec with version to use new format
        const webhookSpec: WebHookSpec = {
            url: 'https://vertesia.test',
            version: ApiVersions.COMPLETION_RESULT_V1,
        };

        // Create payload with undefined detail (like workflow_failed events)
        const payload = createTestPayload({
            webhook: webhookSpec,
            detail: undefined,
            event_name: 'workflow_failed',
        });

        const res: NotifyWebhookResult = await testEnv.run(notifyWebhook, payload);

        // Verify fetch was called
        expect(mockFetch).toHaveBeenCalledTimes(1);
        const [_url, options] = mockFetch.mock.calls[0];

        // Verify the body parameter is NOT undefined
        expect(options?.body).toBeDefined();

        // Verify the body contains workflow info
        const bodyData = JSON.parse(options?.body as string) as WebhookNotificationPayload;
        expect(bodyData.workflow_id).toBe('wf_id');
        expect(bodyData.workflow_name).toBe('wfFuncName');
        expect(bodyData.workflow_run_id).toBe('wf_run_id');
        expect(bodyData.event_name).toBe('workflow_failed');
        // detail should not be present when undefined (JSON.stringify omits it)
        expect(bodyData.detail).toBeUndefined();

        // Verify Content-Type header is set
        const headers = options?.headers as Record<string, string>;
        expect(headers['Content-Type']).toBe('application/json');

        // Verify response
        expect(res).toEqual({
            status: 200,
            message: 'OK',
            url: webhookSpec.url,
        });
    });

    it('should send workflow info in old POST format when detail is undefined', async () => {
        // Mock successful response
        const mockResponse = {
            ok: true,
            status: 200,
            statusText: 'OK',
            url: 'https://vertesia.test',
            headers: new Headers(),
        };
        mockFetch.mockResolvedValueOnce(mockResponse as Response);

        // Create payload with string webhook (old format) and undefined detail
        const payload = createTestPayload({
            webhook: 'https://vertesia.test',
            detail: undefined,
            event_name: 'workflow_completed',
        });

        const res: NotifyWebhookResult = await testEnv.run(notifyWebhook, payload);

        // Verify fetch was called
        expect(mockFetch).toHaveBeenCalledTimes(1);
        const [_url, options] = mockFetch.mock.calls[0];

        // Verify the body parameter is NOT undefined
        expect(options?.body).toBeDefined();

        // Verify the body contains workflow info in old format
        const bodyData = JSON.parse(options?.body as string);
        expect(bodyData.workflowId).toBe('wf_id');
        expect(bodyData.runId).toBe('wf_run_id');
        expect(bodyData.status).toBe('completed');
        expect(bodyData.result).toBeNull(); // null when detail is undefined

        // Verify Content-Type header is set
        const headers = options?.headers as Record<string, string>;
        expect(headers['Content-Type']).toBe('application/json');

        // Verify response
        expect(res).toEqual({
            status: 200,
            message: 'OK',
            url: 'https://vertesia.test',
        });
    });
});

describe('Standard Webhooks signature', () => {
    const KEY = Buffer.alloc(32, 7);

    function hmac(id: string, timestamp: number, body: string): string {
        return createHmac('sha256', KEY).update(`${id}.${timestamp}.${body}`).digest('base64');
    }

    function createSigner(registered = true) {
        const requests: WebhookDeliverySignRequest[] = [];
        const signer: WebhookDeliverySigner = async (request) => {
            requests.push(request);
            if (!registered && !request.signing) return undefined;
            return {
                'webhook-id': request.webhook_id,
                'webhook-timestamp': String(request.timestamp),
                'webhook-signature': `v1,${hmac(request.webhook_id, request.timestamp, request.body)}`,
            };
        };
        return { signer, requests };
    }

    function okResponse(): Response {
        return {
            ok: true,
            status: 200,
            statusText: 'OK',
            url: defaultParams.webhook,
            headers: new Headers(),
        } as Response;
    }

    function sentRequest(call = 0): { body: string; headers: Record<string, string> } {
        const init = mockFetch.mock.calls[call]?.[1] as RequestInit;
        return { body: init.body as string, headers: init.headers as Record<string, string> };
    }

    afterEach(() => {
        setWebhookDeliverySigner(undefined);
        vi.useRealTimers();
    });

    it('signs a workflow notification with a delivery id per run and event', async () => {
        const { signer, requests } = createSigner();
        setWebhookDeliverySigner(signer);
        mockFetch.mockResolvedValueOnce(okResponse());

        await testEnv.run(notifyWebhook, createTestPayload());

        const { body, headers } = sentRequest();
        expect(requests).toEqual([
            expect.objectContaining({
                account_id: 'unset',
                project_id: 'unset',
                studio_url: 'http://mock-studio',
                url: defaultParams.webhook,
                webhook_id: 'wf_run_id:completed',
                body,
            }),
        ]);
        expect(requests[0]).not.toHaveProperty('signing');
        expect(headers['webhook-id']).toBe('wf_run_id:completed');
        expect(headers['X-Vertesia-Delivery-Id']).toBe('wf_run_id:completed');
        expect(headers['webhook-signature']).toBe(
            `v1,${hmac('wf_run_id:completed', Number(headers['webhook-timestamp']), body)}`,
        );
    });

    it('signs each attempt with its own time', async () => {
        const { signer } = createSigner();
        setWebhookDeliverySigner(signer);
        mockFetch.mockResolvedValue(okResponse());
        vi.useFakeTimers({ toFake: ['Date'] });

        vi.setSystemTime(new Date('2026-12-01T00:00:00Z'));
        await testEnv.run(notifyWebhook, createTestPayload());
        vi.setSystemTime(new Date('2026-12-01T01:00:00Z'));
        await testEnv.run(notifyWebhook, createTestPayload());

        const [first, second] = [sentRequest(0).headers, sentRequest(1).headers];
        expect(Number(second['webhook-timestamp']) - Number(first['webhook-timestamp'])).toBe(3600);
        expect(second['webhook-id']).toBe(first['webhook-id']);
    });

    it('passes the subscription generations and keeps the delivery id the event bus set', async () => {
        const { signer, requests } = createSigner(false);
        setWebhookDeliverySigner(signer);
        mockFetch.mockResolvedValueOnce(okResponse());
        const signing = { owner_id: 'sub1', incarnation: 'subscription', slots: ['g2', 'g1'], grant: 'v1.1.abc' };

        await testEnv.run(
            notifyWebhook,
            createTestPayload({
                body: '{"event_id":"e1"}',
                headers: { 'X-Vertesia-Delivery-Id': '6650a1b2c3d4e5f601234567' },
                signing,
            }),
        );

        expect(requests[0]).toMatchObject({ webhook_id: '6650a1b2c3d4e5f601234567', signing });
        expect(sentRequest().headers['webhook-id']).toBe('6650a1b2c3d4e5f601234567');
    });

    it('drops webhook-* headers the caller set, signed or not', async () => {
        mockFetch.mockResolvedValueOnce(okResponse());

        await testEnv.run(
            notifyWebhook,
            createTestPayload({
                headers: {
                    'Webhook-Signature': 'v1,forged',
                    'WEBHOOK-ID': 'x',
                    'Webhook-Challenge': 'c2VudCBieSB0aGUgY2FsbGVy',
                    'X-Custom': 'kept',
                },
            }),
        );

        const { headers } = sentRequest();
        const names = Object.keys(headers).map((name) => name.toLowerCase());
        expect(names).not.toContain('webhook-signature');
        expect(names).not.toContain('webhook-id');
        expect(names).not.toContain('webhook-challenge');
        expect(headers['X-Custom']).toBe('kept');
    });

    it('sends a notification to an unregistered URL unsigned', async () => {
        setWebhookDeliverySigner(createSigner(false).signer);
        mockFetch.mockResolvedValueOnce(okResponse());

        await testEnv.run(notifyWebhook, createTestPayload());

        expect(sentRequest().headers['webhook-signature']).toBeUndefined();
    });

    it("never signs an unsigned subscription's delivery, even to a registered URL", async () => {
        const { signer, requests } = createSigner();
        setWebhookDeliverySigner(signer);
        mockFetch.mockResolvedValueOnce(okResponse());

        await testEnv.run(notifyWebhook, createTestPayload({ body: '{"event_id":"e1"}', unsigned: true }));

        expect(requests).toEqual([]);
        expect(sentRequest().headers['webhook-signature']).toBeUndefined();
    });

    it('never signs a raw body with a notification secret, even one scheduled without the unsigned flag', async () => {
        const { signer, requests } = createSigner();
        setWebhookDeliverySigner(signer);
        mockFetch.mockResolvedValueOnce(okResponse());

        await testEnv.run(notifyWebhook, createTestPayload({ body: '{"event_id":"e1"}' }));

        expect(requests).toEqual([]);
        expect(sentRequest().headers['webhook-signature']).toBeUndefined();
    });

    it('never sends a signed subscription unsigned', async () => {
        const signing = { owner_id: 'sub1', incarnation: 'subscription', slots: ['g1'] };

        await expect(testEnv.run(notifyWebhook, createTestPayload({ signing }))).rejects.toThrow('no signer');
        setWebhookDeliverySigner(async () => undefined);
        await expect(testEnv.run(notifyWebhook, createTestPayload({ signing }))).rejects.toThrow('no signature');
        expect(mockFetch).not.toHaveBeenCalled();
    });

    it('fails the attempt without calling the receiver when signing fails', async () => {
        setWebhookDeliverySigner(async () => {
            throw new Error('studio unavailable');
        });

        await expect(testEnv.run(notifyWebhook, createTestPayload())).rejects.toThrow('studio unavailable');
        expect(mockFetch).not.toHaveBeenCalled();
    });
});
