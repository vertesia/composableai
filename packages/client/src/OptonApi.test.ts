import { describe, expect, it, vi } from 'vitest';
import { VertesiaClient } from './client.js';
import { OptonOutputParseError, type OptonRawResponse, resolveOpenAIBaseUrl } from './OptonApi.js';

function jsonResponse(body: unknown, status = 200): Response {
    return new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' },
    });
}

function makeRawResponse(overrides: Partial<OptonRawResponse> = {}): OptonRawResponse {
    return {
        id: 'resp_0123456789abcdef01234567',
        object: 'response',
        created_at: 1_760_000_000,
        status: 'completed',
        model: 'opton-auto',
        output: [
            {
                id: 'msg_0123456789abcdef01234567',
                type: 'message',
                status: 'completed',
                role: 'assistant',
                content: [{ type: 'output_text', text: '# Hello World', annotations: [] }],
            },
        ],
        output_text: '# Hello World',
        previous_response_id: null,
        usage: {
            input_tokens: 1200,
            output_tokens: 340,
            total_tokens: 1540,
        },
        opton: {
            mode: 'parse',
            tier: 'auto',
            pages_total: 2,
            pages_verified: 1,
            pages_failed: 0,
            unaddressed_count: 0,
            unaddressed: [],
            workflow_id: 'opton-openai:proj:run-1',
        },
        ...overrides,
    };
}

describe('resolveOpenAIBaseUrl', () => {
    it('appends /openai/v1 to bare origins and strips trailing slashes or /api/v1', () => {
        expect(resolveOpenAIBaseUrl('https://api.us1.vertesia.io')).toBe('https://api.us1.vertesia.io/openai/v1');
        expect(resolveOpenAIBaseUrl('https://api.us1.vertesia.io/')).toBe('https://api.us1.vertesia.io/openai/v1');
        expect(resolveOpenAIBaseUrl('https://api.us1.vertesia.io/api/v1')).toBe(
            'https://api.us1.vertesia.io/openai/v1',
        );
        expect(resolveOpenAIBaseUrl('https://api.us1.vertesia.io/api/v1/')).toBe(
            'https://api.us1.vertesia.io/openai/v1',
        );
        expect(resolveOpenAIBaseUrl('https://api.us1.vertesia.io/API/V1')).toBe(
            'https://api.us1.vertesia.io/openai/v1',
        );
        expect(resolveOpenAIBaseUrl('http://localhost:8091/api/v1')).toBe('http://localhost:8091/openai/v1');
        expect(resolveOpenAIBaseUrl('https://api.dev1.vertesia.io/env/dev1/dev-abc/api/v1')).toBe(
            'https://api.dev1.vertesia.io/env/dev1/dev-abc/openai/v1',
        );
        expect(resolveOpenAIBaseUrl('/studio/api/v1')).toBe('/studio/openai/v1');
    });
});

describe('OptonApi', () => {
    it('parses a document via POST /openai/v1/responses with opton-auto default and auth header', async () => {
        const requests: Array<{ url: string; method: string; headers: Headers; body: unknown }> = [];
        const raw = makeRawResponse({
            output_text: '# Invoice 42\n\nTotal: $100',
            opton: {
                mode: 'parse',
                tier: 'auto',
                pages_total: 1,
                pages_verified: 1,
                pages_failed: 0,
                unaddressed_count: 0,
                unaddressed: [],
                layout: { pages: [{ page: 1, blocks: [] }] },
                workflow_id: 'opton-openai:proj:wf-1',
            },
        });
        const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
            const req = input as Request;
            requests.push({
                url: req.url,
                method: req.method,
                headers: req.headers,
                body: await req.clone().json(),
            });
            return jsonResponse(raw);
        });

        const client = new VertesiaClient({
            serverUrl: 'https://api.us1.vertesia.io/api/v1',
            storeUrl: 'https://api.us1.vertesia.io',
            authCallback: async () => 'Bearer sk-test-token',
            fetch: fetchMock,
        });

        const result = await client.opton.parse(
            { fileUrl: 'https://files.example.com/invoice.pdf', filename: 'invoice.pdf' },
            {
                includeGrounding: true,
                sovereign: true,
                pages: '1-2',
                pageMarkers: true,
                verifyMode: 'full',
                digitalAudit: true,
                dpi: 300,
                metadata: { doc_ref: 'inv-42' },
                idempotencyKey: 'idem-parse-42',
            },
        );

        expect(requests).toHaveLength(1);
        expect(requests[0].url).toBe('https://api.us1.vertesia.io/openai/v1/responses');
        expect(requests[0].method).toBe('POST');
        expect(requests[0].headers.get('authorization')).toBe('Bearer sk-test-token');
        expect(requests[0].headers.get('idempotency-key')).toBe('idem-parse-42');
        expect(requests[0].body).toEqual({
            model: 'opton-auto',
            input: [
                {
                    role: 'user',
                    content: [
                        {
                            type: 'input_file',
                            file_url: 'https://files.example.com/invoice.pdf',
                            filename: 'invoice.pdf',
                        },
                    ],
                },
            ],
            metadata: { doc_ref: 'inv-42' },
            opton: {
                pages: '1-2',
                page_markers: true,
                verify_mode: 'full',
                sovereign: true,
                digital_audit: true,
                include_grounding: true,
                dpi: 300,
            },
        });

        expect(result).toEqual({
            markdown: '# Invoice 42\n\nTotal: $100',
            responseId: raw.id,
            status: 'completed',
            model: 'opton-auto',
            usage: raw.usage,
            opton: raw.opton,
            raw,
        });
    });

    it('formats documentId, fileId, and fileData (data URI or raw base64 + filename) inputs accurately', async () => {
        const bodies: unknown[] = [];
        const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
            const req = input as Request;
            bodies.push(await req.clone().json());
            return jsonResponse(makeRawResponse());
        });
        const client = new VertesiaClient({
            serverUrl: 'https://api.eu1.vertesia.io',
            storeUrl: 'https://api.eu1.vertesia.io',
            fetch: fetchMock,
        });

        await client.opton.parse({ documentId: '65f1a2b3c4d5e6f708192a3b' });
        await client.opton.parse({ documentId: 'file-65f1a2b3c4d5e6f708192a3b' });
        await client.opton.parse({ fileId: 'file-abc123', filename: 'scan.png' }, { model: 'opton-plus' });
        await client.opton.parse({ fileData: 'data:application/pdf;base64,JVBERi0=' });
        await client.opton.parse({ fileData: 'JVBERi0=', filename: 'doc.pdf' });

        expect(bodies).toEqual([
            {
                model: 'opton-auto',
                input: [{ role: 'user', content: [{ type: 'input_file', file_id: 'file-65f1a2b3c4d5e6f708192a3b' }] }],
            },
            {
                model: 'opton-auto',
                input: [{ role: 'user', content: [{ type: 'input_file', file_id: 'file-65f1a2b3c4d5e6f708192a3b' }] }],
            },
            {
                model: 'opton-plus',
                input: [
                    { role: 'user', content: [{ type: 'input_file', file_id: 'file-abc123', filename: 'scan.png' }] },
                ],
            },
            {
                model: 'opton-auto',
                input: [
                    {
                        role: 'user',
                        content: [{ type: 'input_file', file_data: 'data:application/pdf;base64,JVBERi0=' }],
                    },
                ],
            },
            {
                model: 'opton-auto',
                input: [
                    {
                        role: 'user',
                        content: [{ type: 'input_file', file_data: 'JVBERi0=', filename: 'doc.pdf' }],
                    },
                ],
            },
        ]);
    });

    it('extracts typed JSON using either a raw JSON Schema or a named schema spec', async () => {
        interface Invoice {
            invoice_number: string;
            total: number;
        }
        const bodies: unknown[] = [];
        const raw = makeRawResponse({
            output_text: JSON.stringify({ invoice_number: 'INV-100', total: 420.5 }),
            output: [
                {
                    id: 'msg_1',
                    type: 'message',
                    status: 'completed',
                    role: 'assistant',
                    content: [
                        {
                            type: 'output_text',
                            text: JSON.stringify({ invoice_number: 'INV-100', total: 420.5 }),
                            annotations: [],
                        },
                    ],
                },
            ],
            opton: {
                mode: 'extract',
                tier: 'standard',
                pages_total: 2,
                pages_verified: 2,
                pages_failed: 0,
                unaddressed_count: 0,
                unaddressed: [],
                confidence: { '/invoice_number': 0.99, '/total': 0.96 },
                grounding: { '/total': [{ page: 2 }] },
                markdown: '# Invoice INV-100',
                workflow_id: 'opton-extract:proj:wf-2',
            },
        });

        const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
            const req = input as Request;
            bodies.push(await req.clone().json());
            return jsonResponse(raw);
        });
        const client = new VertesiaClient({
            serverUrl: 'https://api.us1.vertesia.io',
            storeUrl: 'https://api.us1.vertesia.io',
            fetch: fetchMock,
        });

        const schema = {
            title: 'Invoice Extraction!',
            type: 'object',
            properties: {
                invoice_number: { type: 'string' },
                total: { type: 'number' },
            },
            required: ['invoice_number', 'total'],
        };

        const res1 = await client.opton.extract<Invoice>(
            { documentId: '65f1a2b3c4d5e6f708192a3b', text: 'Focus on page 2 totals.' },
            schema,
            {
                model: 'opton-standard',
                includeMarkdown: true,
                includeGrounding: true,
                includeConfidence: true,
                instructions: 'Return USD totals.',
                maxOutputTokens: 2048,
                strict: true,
            },
        );

        expect(res1.data).toEqual({ invoice_number: 'INV-100', total: 420.5 });
        expect(res1.outputText).toBe(JSON.stringify({ invoice_number: 'INV-100', total: 420.5 }));
        expect(res1.opton?.confidence).toEqual({ '/invoice_number': 0.99, '/total': 0.96 });
        expect(bodies[0]).toEqual({
            model: 'opton-standard',
            input: [
                {
                    role: 'user',
                    content: [
                        { type: 'input_file', file_id: 'file-65f1a2b3c4d5e6f708192a3b' },
                        { type: 'input_text', text: 'Focus on page 2 totals.' },
                    ],
                },
            ],
            text: {
                format: {
                    type: 'json_schema',
                    name: 'Invoice_Extraction',
                    schema,
                    strict: true,
                },
            },
            instructions: 'Return USD totals.',
            max_output_tokens: 2048,
            opton: {
                include_markdown: true,
                include_grounding: true,
                include_confidence: true,
            },
        });

        // Text-only extraction with explicit named schema spec & classify mode
        await client.opton.extract(
            { text: 'Invoice #INV-100 total $420.50' },
            {
                name: 'InvoiceSpec',
                description: 'Invoice fields',
                schema,
                strict: false,
            },
            { mode: 'classify', serviceTier: 'sovereign' },
        );

        expect(bodies[1]).toEqual({
            model: 'opton-auto',
            input: 'Invoice #INV-100 total $420.50',
            text: {
                format: {
                    type: 'json_schema',
                    name: 'InvoiceSpec',
                    description: 'Invoice fields',
                    schema,
                    strict: false,
                },
            },
            service_tier: 'sovereign',
            opton: {
                mode: 'classify',
            },
        });
    });

    it('preserves billed output on incomplete and strict:false invalid_json responses instead of throwing', async () => {
        const incompleteRaw = makeRawResponse({
            id: 'resp_incomplete',
            status: 'incomplete',
            incomplete_details: { reason: 'max_output_tokens' },
            output_text: '{"invoice_number":"INV-100","total":',
        });
        const nonStrictInvalidJsonRaw = makeRawResponse({
            id: 'resp_invalid_json',
            status: 'completed',
            output_text: '{malformed',
            opton: {
                mode: 'extract',
                tier: 'standard',
                pages_total: 1,
                pages_verified: 0,
                pages_failed: 0,
                unaddressed_count: 0,
                unaddressed: [],
                validation_errors: [{ path: '', code: 'invalid_json', message: 'Output was not valid JSON.' }],
                workflow_id: 'opton-extract:proj:wf-3',
            },
        });
        const queuedRaw = makeRawResponse({
            id: 'resp_queued',
            status: 'queued',
            output: [],
            output_text: '',
            opton: undefined,
        });
        const refusalRaw = makeRawResponse({
            id: 'resp_refusal',
            status: 'completed',
            output: [
                {
                    id: 'msg_refusal',
                    type: 'message',
                    status: 'completed',
                    role: 'assistant',
                    content: [{ type: 'refusal', refusal: 'Document is unreadable.' }],
                },
            ],
            output_text: '',
        });
        const unexpectedCorruptRaw = makeRawResponse({
            id: 'resp_corrupt',
            status: 'completed',
            output_text: '{not-json',
        });

        let call = 0;
        const responses = [incompleteRaw, nonStrictInvalidJsonRaw, queuedRaw, refusalRaw, unexpectedCorruptRaw];
        const client = new VertesiaClient({
            serverUrl: 'https://api.us1.vertesia.io',
            storeUrl: 'https://api.us1.vertesia.io',
            fetch: vi.fn(async () => jsonResponse(responses[call++])),
        });

        const schema = { type: 'object', properties: { ok: { type: 'boolean' } } };

        const incomplete = await client.opton.extract({ text: 'long doc' }, schema);
        expect(incomplete.status).toBe('incomplete');
        expect(incomplete.data).toBeUndefined();
        expect(incomplete.outputText).toBe('{"invoice_number":"INV-100","total":');
        expect(incomplete.incompleteDetails).toEqual({ reason: 'max_output_tokens' });
        expect(incomplete.raw).toEqual(incompleteRaw);

        const nonStrictInvalid = await client.opton.extract({ text: 'messy' }, schema, { strict: false });
        expect(nonStrictInvalid.status).toBe('completed');
        expect(nonStrictInvalid.data).toBeUndefined();
        expect(nonStrictInvalid.outputText).toBe('{malformed');
        expect(nonStrictInvalid.opton?.validation_errors?.[0]?.code).toBe('invalid_json');
        expect(nonStrictInvalid.raw).toEqual(nonStrictInvalidJsonRaw);

        const queued = await client.opton.extract({ fileUrl: 'https://example.com/a.pdf' }, schema, {
            background: true,
            notifyEndpoints: ['https://hooks.example.com/opton'],
        });
        expect(queued.status).toBe('queued');
        expect(queued.data).toBeUndefined();

        const refused = await client.opton.extract({ text: 'bad scan' }, schema);
        expect(refused.refusal).toBe('Document is unreadable.');
        expect(refused.data).toBeUndefined();

        let caught: unknown;
        try {
            await client.opton.extract({ text: 'corrupt' }, schema);
        } catch (err: unknown) {
            caught = err;
        }
        expect(caught).toBeInstanceOf(OptonOutputParseError);
        const parseErr = caught as OptonOutputParseError;
        expect(parseErr.responseId).toBe('resp_corrupt');
        expect(parseErr.outputText).toBe('{not-json');
        expect(parseErr.raw).toEqual(unexpectedCorruptRaw);
    });

    it('provides typed retrieveParse() and retrieveExtract() alongside retrieve() and cancel()', async () => {
        const requests: Array<{ url: string; method: string; auth: string | null }> = [];
        const responses = [
            makeRawResponse({ id: 'resp_bg_1', status: 'in_progress', output: [], output_text: '' }),
            makeRawResponse({ id: 'resp_bg_parse', status: 'completed', output_text: '# Parsed Page 1' }),
            makeRawResponse({
                id: 'resp_bg_extract',
                status: 'completed',
                output_text: JSON.stringify({ vendor: 'Acme', total: 99 }),
            }),
            makeRawResponse({ id: 'resp_bg_1', status: 'cancelled', output: [], output_text: '' }),
        ];
        let call = 0;
        const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
            const req = input as Request;
            requests.push({
                url: req.url,
                method: req.method,
                auth: req.headers.get('authorization'),
            });
            return jsonResponse(responses[call++]);
        });

        const client = new VertesiaClient({
            serverUrl: 'https://api.us1.vertesia.io/api/v1',
            storeUrl: 'https://api.us1.vertesia.io',
            authCallback: async () => 'Bearer jwt-token',
            fetch: fetchMock,
        });

        const rawPolled = await client.opton.retrieve('resp_bg_1');
        expect(rawPolled.status).toBe('in_progress');

        const parsed = await client.opton.retrieveParse('resp_bg_parse');
        expect(parsed.markdown).toBe('# Parsed Page 1');
        expect(parsed.responseId).toBe('resp_bg_parse');

        const extracted = await client.opton.retrieveExtract<{ vendor: string; total: number }>('resp_bg_extract');
        expect(extracted.data).toEqual({ vendor: 'Acme', total: 99 });
        expect(extracted.responseId).toBe('resp_bg_extract');

        const cancelled = await client.opton.cancel('resp_bg_1');
        expect(cancelled.status).toBe('cancelled');

        expect(requests).toEqual([
            {
                url: 'https://api.us1.vertesia.io/openai/v1/responses/resp_bg_1',
                method: 'GET',
                auth: 'Bearer jwt-token',
            },
            {
                url: 'https://api.us1.vertesia.io/openai/v1/responses/resp_bg_parse',
                method: 'GET',
                auth: 'Bearer jwt-token',
            },
            {
                url: 'https://api.us1.vertesia.io/openai/v1/responses/resp_bg_extract',
                method: 'GET',
                auth: 'Bearer jwt-token',
            },
            {
                url: 'https://api.us1.vertesia.io/openai/v1/responses/resp_bg_1/cancel',
                method: 'POST',
                auth: 'Bearer jwt-token',
            },
        ]);
    });

    it('reuses a single Idempotency-Key across POST retries and refuses to auto-retry keyless POSTs', async () => {
        // (a) With client retryPolicy.idempotencyKeys: true, retries reuse the exact same generated Idempotency-Key.
        const keyedHeaders: Array<string | null> = [];
        let keyedAttempt = 0;
        const keyedClient = new VertesiaClient({
            serverUrl: 'https://api.us1.vertesia.io',
            storeUrl: 'https://api.us1.vertesia.io',
            retryPolicy: {
                attempts: 3,
                methods: ['POST'],
                statuses: [503],
                baseDelayMs: 0,
                jitter: false,
                idempotencyKeys: true,
            },
            fetch: vi.fn(async (input: RequestInfo | URL) => {
                const req = input as Request;
                keyedHeaders.push(req.headers.get('idempotency-key'));
                keyedAttempt++;
                if (keyedAttempt < 3) {
                    return jsonResponse({ error: { message: 'overloaded' } }, 503);
                }
                return jsonResponse(makeRawResponse());
            }),
        });

        const ok = await keyedClient.opton.parse({ fileUrl: 'https://example.com/a.pdf' });
        expect(ok.status).toBe('completed');
        expect(keyedHeaders).toHaveLength(3);
        expect(keyedHeaders[0]).toBeTruthy();
        expect(keyedHeaders[1]).toBe(keyedHeaders[0]);
        expect(keyedHeaders[2]).toBe(keyedHeaders[0]);

        // (b) Without an Idempotency-Key and without idempotencyKeys: true, POST does NOT retry even if methods includes POST.
        let keylessAttempts = 0;
        const keylessClient = new VertesiaClient({
            serverUrl: 'https://api.us1.vertesia.io',
            storeUrl: 'https://api.us1.vertesia.io',
            retryPolicy: {
                attempts: 3,
                methods: ['POST'],
                statuses: [503],
                baseDelayMs: 0,
                jitter: false,
            },
            fetch: vi.fn(async () => {
                keylessAttempts++;
                return jsonResponse({ error: { message: 'service unavailable' } }, 503);
            }),
        });

        await expect(keylessClient.opton.parse({ fileUrl: 'https://example.com/a.pdf' })).rejects.toThrow();
        expect(keylessAttempts).toBe(1);
    });

    it('validates invalid inputs, raw base64 without filename, and invalid explicit schemaName before network calls', async () => {
        const fetchMock = vi.fn();
        const client = new VertesiaClient({
            serverUrl: 'https://api.us1.vertesia.io',
            storeUrl: 'https://api.us1.vertesia.io',
            fetch: fetchMock,
        });

        await expect(client.opton.parse({} as never)).rejects.toThrow(/requires one of/);
        await expect(
            client.opton.parse({ fileUrl: 'https://example.com/a.pdf', fileId: 'file-1' } as never),
        ).rejects.toThrow(/only one file source/);
        await expect(client.opton.parse({ fileData: 'JVBERi0=' })).rejects.toThrow(
            /`data:<mime>;base64,\.\.\.` URI or be paired with `filename`/,
        );
        await expect(client.opton.extract({ text: '   ' }, { type: 'object' })).rejects.toThrow(
            /requires a document .* or non-empty `text`/,
        );
        await expect(
            client.opton.extract({ text: 'hello' }, { type: 'object' }, { schemaName: 'bad schema name!' }),
        ).rejects.toThrow(/Invalid Opton `options\.schemaName`/);
        await expect(
            client.opton.extract({ text: 'hello' }, { name: 'bad spec name!', schema: { type: 'object' } }),
        ).rejects.toThrow(/Invalid Opton `schema\.name`/);
        expect(() => client.opton.retrieve('   ')).toThrow(/non-empty string/);
        expect(() => client.opton.cancel('')).toThrow(/non-empty string/);
        expect(fetchMock).not.toHaveBeenCalled();
    });
});
