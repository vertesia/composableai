import { afterEach, describe, expect, it, vi } from 'vitest';
import { ZenoClient } from './client.js';

describe('FilesApi', () => {
    it('resolves HTTP locations through the Store download API', async () => {
        const location = 'http://storage.test/file';
        const client = new ZenoClient({ serverUrl: 'https://store.test', apikey: 'test-token' });
        const getDownloadUrl = vi.spyOn(client.files, 'getDownloadUrl').mockResolvedValue({
            id: 'file',
            path: location,
            url: 'https://storage.test/signed',
        });
        const fetchDownloadUrl = vi.spyOn(client.files, 'fetchDownloadUrl').mockResolvedValue(new Response('content'));

        await client.files.downloadFile(location);

        expect(getDownloadUrl).toHaveBeenCalledWith(location);
        expect(fetchDownloadUrl).toHaveBeenCalledWith('https://storage.test/signed');
    });

    it('redeems a managed file with the Store credential and refuses redirects on that request', async () => {
        const url = 'https://store.test/api/v1/files/source-download/00000000000000000000000000000000';
        const fetch = vi.fn(async (input: RequestInfo, init?: RequestInit) => {
            const request = new Request(input, init);
            if (request.method === 'POST') return Response.json({ url, authentication_required: true });
            expect(request.url).toBe(url);
            expect(request.headers.get('authorization')).toBe('Bearer test-token');
            expect(request.redirect).toBe('error');
            return new Response('content');
        });
        const client = new ZenoClient({ serverUrl: 'https://store.test', apikey: 'test-token', fetch });
        const stream = await client.files.downloadFile('sharepoint://source/file');
        expect(await new Response(stream).text()).toBe('content');
        expect(fetch).toHaveBeenCalledTimes(2);
    });

    it('redeems a ticket issued under another hostname of its Store on its own Store origin', async () => {
        const ticket = '11111111111111111111111111111111';
        const issued = `https://store-region.test/api/v1/files/source-download/${ticket}`;
        const fetch = vi.fn(async (input: RequestInfo, init?: RequestInit) => {
            const request = new Request(input, init);
            if (request.method === 'POST') return Response.json({ url: issued, authentication_required: true });
            expect(request.url).toBe(`https://store.test/api/v1/files/source-download/${ticket}`);
            expect(request.headers.get('authorization')).toBe('Bearer test-token');
            expect(request.redirect).toBe('error');
            return new Response('content');
        });
        const signedFetch = vi.fn(async () => new Response('wrong'));
        vi.stubGlobal('fetch', signedFetch);
        const client = new ZenoClient({ serverUrl: 'https://store.test', apikey: 'test-token', fetch });

        expect(client.files.isAuthenticatedDownloadUrl(issued)).toBe(true);
        const stream = await client.files.downloadFile('sharepoint://source/file');
        expect(await new Response(stream).text()).toBe('content');
        expect(fetch).toHaveBeenCalledTimes(2);
        expect(signedFetch).not.toHaveBeenCalled();
    });

    it('does not take a URL with user info for a ticket', () => {
        const client = new ZenoClient({ serverUrl: 'https://store.test', apikey: 'test-token' });
        const url = 'https://user:pass@other.test/api/v1/files/source-download/11111111111111111111111111111111';
        expect(client.files.isAuthenticatedDownloadUrl(url)).toBe(false);
    });

    it.each([
        ['a plain HTTP origin', 'http://other.test/api/v1/files/source-download/11111111111111111111111111111111'],
        ['a query string', 'https://other.test/api/v1/files/source-download/11111111111111111111111111111111?x=1'],
        ['another path', 'https://other.test/files/source-download/11111111111111111111111111111111'],
        ['a malformed ticket', 'https://other.test/api/v1/files/source-download/short'],
    ])('never sends the Store credential to another origin: URL with %s', async (_case, url) => {
        const fetch = vi.fn(async () => new Response('wrong'));
        const signedFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
            const request = new Request(input, init);
            expect(request.headers.get('authorization')).toBeNull();
            return new Response('signed');
        });
        vi.stubGlobal('fetch', signedFetch);
        const client = new ZenoClient({ serverUrl: 'https://store.test', apikey: 'test-token', fetch });

        expect(client.files.isAuthenticatedDownloadUrl(url)).toBe(false);
        const response = await client.files.fetchDownloadUrl(url);
        expect(await response.text()).toBe('signed');
        expect(signedFetch).toHaveBeenCalledWith(url, expect.anything());
        expect(fetch).not.toHaveBeenCalled();
    });

    it('retrieves a durable audio result through the authenticated file API', async () => {
        const bytes = new Uint8Array([82, 73, 70, 70, 1, 2, 3]);
        const sign = vi.fn(async () => Response.json({ url: 'https://signed.example/speech.wav' }));
        vi.stubGlobal(
            'fetch',
            vi.fn(async () => new Response(bytes, { headers: { 'content-type': 'audio/wav' } })),
        );
        const client = new ZenoClient({ serverUrl: 'https://store.test', apikey: 'test-token', fetch: sign });
        const stream = await client.files.downloadFile('gs://bucket/runs/run-1/media/speech.wav');
        expect(new Uint8Array(await new Response(stream).arrayBuffer())).toEqual(bytes);
        expect(sign).toHaveBeenCalledOnce();
    });

    afterEach(() => {
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
    });

    it('retries signed upload URL creation after a transient connection failure', async () => {
        let attempts = 0;
        const fetchSignedUploadUrl = async (): Promise<Response> => {
            attempts++;
            if (attempts === 1) {
                throw new TypeError('fetch failed');
            }
            return new Response(
                JSON.stringify({ id: 'file-1', path: 'agents/run/conversation.json', url: 'https://signed' }),
                {
                    status: 200,
                    headers: { 'content-type': 'application/json' },
                },
            );
        };

        const client = new ZenoClient({
            serverUrl: 'https://store.test',
            apikey: 'token',
            fetch: fetchSignedUploadUrl,
        });

        const result = await client.files.getUploadUrl({
            name: 'conversation.json',
            id: 'agents/run/conversation.json',
        });

        expect(result).toEqual({ id: 'file-1', path: 'agents/run/conversation.json', url: 'https://signed' });
        expect(attempts).toBe(2);
    });

    it('retries signed upload URL creation after a transient 503', async () => {
        let attempts = 0;
        const fetchSignedUploadUrl = async (): Promise<Response> => {
            attempts++;
            if (attempts === 1) {
                return new Response(JSON.stringify({ message: 'try again' }), {
                    status: 503,
                    headers: { 'content-type': 'application/json' },
                });
            }
            return new Response(
                JSON.stringify({ id: 'file-1', path: 'agents/run/conversation.json', url: 'https://signed' }),
                {
                    status: 200,
                    headers: { 'content-type': 'application/json' },
                },
            );
        };

        const client = new ZenoClient({
            serverUrl: 'https://store.test',
            apikey: 'token',
            fetch: fetchSignedUploadUrl,
        });

        const result = await client.files.getUploadUrl({
            name: 'conversation.json',
            id: 'agents/run/conversation.json',
        });

        expect(result).toEqual({ id: 'file-1', path: 'agents/run/conversation.json', url: 'https://signed' });
        expect(attempts).toBe(2);
    });

    it('does not expose a signed URL when a file download returns 404', async () => {
        const signedUrl =
            'https://storage.googleapis.com/test-bucket/agents/run/files/missing.png?X-Goog-Credential=secret&X-Goog-Signature=do-not-log';
        const fetchDownloadUrl = (): Promise<Response> =>
            Promise.resolve(
                new Response(JSON.stringify({ url: signedUrl }), {
                    status: 200,
                    headers: { 'content-type': 'application/json' },
                }),
            );
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, { status: 404, statusText: 'Not Found' })));
        const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
        const client = new ZenoClient({
            serverUrl: 'https://store.test',
            apikey: 'token',
            fetch: fetchDownloadUrl,
        });

        const error = await client.files.downloadFile('agents/run/files/missing.png').catch((cause: unknown) => cause);

        expect(error).toMatchObject({
            name: 'FileDownloadError',
            status: 404,
            message: 'File download not found: agents/run/files/missing.png',
        });
        expect(String(error)).not.toContain('X-Goog-Credential');
        expect(String(error)).not.toContain('X-Goog-Signature');
        expect(String(error)).not.toContain('do-not-log');
        expect(consoleError).not.toHaveBeenCalled();
    });
});
