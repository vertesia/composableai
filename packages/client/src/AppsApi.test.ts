import type { AppInstallationPayload, AppRuntimeSettingsResponse } from '@vertesia/common';
import { describe, expect, it, vi } from 'vitest';
import { VertesiaClient } from './client.js';

describe('AppsApi', () => {
    const runtimeSettings: AppRuntimeSettingsResponse = {
        settings: {},
        bundle_limits: {
            min_bytes: 4194304,
            max_bytes: 33554432,
            default_bytes: 8388608,
            effective_bytes: 8388608,
        },
    };

    it('reads runtime settings from the dedicated endpoint with an encoded app identifier', async () => {
        const requests: Request[] = [];
        const client = new VertesiaClient({
            serverUrl: 'https://api.example.com',
            storeUrl: 'https://store.example.com',
            fetch: vi.fn(async () => Response.json(runtimeSettings)),
            onRequest: (request) => requests.push(request),
        });

        expect(await client.apps.getRuntimeSettings('app/name')).toEqual(runtimeSettings);
        expect(requests[0]?.method).toBe('GET');
        expect(requests[0]?.url).toBe('https://api.example.com/api/v1/apps/app%2Fname/runtime-settings');
    });

    it.each([{}, { max_bundle_bytes: null }, { max_bundle_bytes: 16777216 }])(
        'preserves runtime update semantics on the wire without a manifest write: %j',
        async (payload) => {
            const requests: Request[] = [];
            const client = new VertesiaClient({
                serverUrl: 'https://api.example.com',
                storeUrl: 'https://store.example.com',
                fetch: vi.fn(async () => Response.json(runtimeSettings)),
                onRequest: (request) => requests.push(request),
            });

            expect(await client.apps.updateRuntimeSettings('app/name', payload)).toEqual(runtimeSettings);
            expect(requests).toHaveLength(1);
            expect(requests[0]?.method).toBe('PUT');
            expect(requests[0]?.url).toBe('https://api.example.com/api/v1/apps/app%2Fname/runtime-settings');
            expect(await requests[0]?.json()).toEqual(payload);
        },
    );

    it.each([403, 404])('surfaces runtime-settings authorization or unsupported-server errors (%s)', async (status) => {
        const fetchMock = vi.fn(async () => Response.json({ error: 'Unavailable', status }, { status }));
        const client = new VertesiaClient({
            serverUrl: 'https://api.example.com',
            storeUrl: 'https://store.example.com',
            fetch: fetchMock,
        });

        await expect(client.apps.getRuntimeSettings('app')).rejects.toMatchObject({ status });
        await expect(client.apps.updateRuntimeSettings('app', { max_bundle_bytes: null })).rejects.toMatchObject({
            status,
        });
        expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it('issues GitHub source credentials with an encoded app identifier and no caller-selected repository', async () => {
        const requests: Request[] = [];
        const result = {
            token: 'test-token',
            expires_at: '2026-12-10T12:00:00Z',
            repository: 'example/tools',
            repository_url: 'https://github.com/example/tools.git',
        };
        const client = new VertesiaClient({
            serverUrl: 'https://api.example.com',
            storeUrl: 'https://store.example.com',
            fetch: vi.fn(async () => Response.json(result)),
            onRequest: (request) => requests.push(request),
        });
        expect(await client.apps.createGithubSourceToken('app/name')).toEqual(result);
        expect(requests[0]?.method).toBe('POST');
        expect(requests[0]?.url).toBe('https://api.example.com/api/v1/apps/app%2Fname/source-token');
        expect(await requests[0]?.text()).toBe('');
    });

    it('retrieves an app OAuth registration with an encoded app identifier', async () => {
        const requests: Request[] = [];
        const client = new VertesiaClient({
            serverUrl: 'https://api.example.com',
            storeUrl: 'https://store.example.com',
            fetch: vi.fn(async () => Response.json({ client_id: 'vts_shared' })),
            onRequest: (request) => requests.push(request),
        });
        expect(await client.apps.getOAuthClient('app/name')).toEqual({ client_id: 'vts_shared' });
        expect(requests[0]?.method).toBe('GET');
        expect(requests[0]?.url).toBe('https://api.example.com/api/v1/apps/app%2Fname/oauth-client');
    });

    it('reads an installation by an encoded app name, and null when there is none', async () => {
        const requests: Request[] = [];
        let status = 404;
        const client = new VertesiaClient({
            serverUrl: 'https://api.example.com',
            storeUrl: 'https://store.example.com',
            fetch: vi.fn(async () => Response.json({ message: 'refused' }, { status })),
            onRequest: (request) => requests.push(request),
        });
        expect(await client.apps.getAppInstallationByName('@publisher/my-app')).toBeNull();
        expect(requests[0]?.url).toBe('https://api.example.com/api/v1/apps/installations/name/%40publisher%2Fmy-app');
        status = 403;
        await expect(client.apps.getAppInstallationByName('my-app')).rejects.toMatchObject({ status: 403 });
    });

    it('loads a package from a selected deployment alias', async () => {
        const requests: Request[] = [];
        const client = new VertesiaClient({
            serverUrl: 'https://studio.example.com',
            storeUrl: 'https://zeno.example.com',
            fetch: vi.fn(async () => Response.json({ settings_schema: { type: 'object' } })),
            onRequest: (request) => requests.push(request),
        });

        await client.apps.getAppPackage('sample-app', 'settings', 'customer-preview');

        expect(requests[0]?.url).toBe(
            'https://studio.example.com/api/v1/apps/sample-app/package?scope=settings&deployment_alias=customer-preview',
        );
    });

    it('lists eligible target projects for a temporary version launch', async () => {
        const requests: Request[] = [];
        const fetchMock = vi.fn(async () =>
            Response.json([
                {
                    project: { id: 'project-1', name: 'Project', account: 'account-1' },
                    installation_id: 'installation-1',
                    settings: {},
                },
            ]),
        );
        const client = new VertesiaClient({
            serverUrl: 'https://studio.example.com',
            storeUrl: 'https://zeno.example.com',
            fetch: fetchMock,
            onRequest: (request) => requests.push(request),
        });

        const targets = await client.apps.listVersionLaunchTargets('record-1');

        expect(targets[0]?.project.id).toBe('project-1');
        expect(requests[0]?.method).toBe('GET');
        expect(requests[0]?.url).toBe('https://studio.example.com/api/v1/apps/versions/record-1/launch-targets');
    });

    it('starts an in-place version rebuild without a caller-controlled payload', async () => {
        const requests: Request[] = [];
        const fetchMock = vi.fn(async () =>
            Response.json({
                workflow_id: 'workflow-1',
                run_id: 'run-1',
                app_id: 'sample-app',
                version_id: 'version-1',
                rebuild_version_record_id: 'record-1',
            }),
        );
        const client = new VertesiaClient({
            serverUrl: 'https://studio.example.com',
            storeUrl: 'https://zeno.example.com',
            fetch: fetchMock,
            onRequest: (request) => requests.push(request),
        });

        const result = await client.apps.rebuildVersion('record-1');

        expect(result.version_id).toBe('version-1');
        expect(requests[0]?.method).toBe('POST');
        expect(requests[0]?.url).toBe('https://studio.example.com/api/v1/apps/versions/record-1/rebuild');
    });

    it('deletes a version through its dedicated endpoint', async () => {
        const requests: Request[] = [];
        const fetchMock = vi.fn(async () =>
            Response.json({
                id: 'record-1',
                app_id: 'sample-app',
                version_id: 'version-1',
                deleted: true,
                warnings: [],
            }),
        );
        const client = new VertesiaClient({
            serverUrl: 'https://studio.example.com',
            storeUrl: 'https://zeno.example.com',
            fetch: fetchMock,
            onRequest: (request) => requests.push(request),
        });

        const result = await client.apps.deleteVersion('record-1');

        expect(result.deleted).toBe(true);
        expect(requests[0]?.method).toBe('DELETE');
        expect(requests[0]?.url).toBe('https://studio.example.com/api/v1/apps/versions/record-1');
    });

    it('returns the original response bytes and content type', async () => {
        const requests: Request[] = [];
        const bytes = new Uint8Array([0, 255, 10, 42]);
        const fetchMock = vi.fn(
            async () =>
                new Response(bytes, {
                    status: 200,
                    headers: { 'content-type': 'application/octet-stream' },
                }),
        );
        const client = new VertesiaClient({
            serverUrl: 'https://studio.example.com',
            storeUrl: 'https://zeno.example.com',
            fetch: fetchMock,
            onRequest: (request) => requests.push(request),
        });

        const response = await client.apps.getRepoFile('sample-app', 'docs/file.bin', { ref: 'feature/demo' });

        expect(response.headers.get('content-type')).toBe('application/octet-stream');
        expect(new Uint8Array(await response.arrayBuffer())).toEqual(bytes);
        expect(requests[0]?.url).toBe(
            'https://studio.example.com/api/v1/apps/sample-app/repo/file?path=docs%2Ffile.bin&ref=feature%2Fdemo',
        );
    });

    it('uploads multiple documents as one multipart commit request', async () => {
        const requests: Request[] = [];
        const fetchMock = vi.fn(async () =>
            Response.json({
                ref: 'main',
                previous_commit: '1'.repeat(40),
                commit: '2'.repeat(40),
                paths: ['docs/guide.md', 'docs/diagram.png'],
            }),
        );
        const client = new VertesiaClient({
            serverUrl: 'https://studio.example.com',
            storeUrl: 'https://zeno.example.com',
            fetch: fetchMock,
            onRequest: (request) => requests.push(request),
        });

        const result = await client.apps.commitRepoDocuments(
            'sample-app',
            [
                { path: 'docs/guide.md', content: new Blob(['# Guide']), fileName: 'guide.md' },
                { path: 'docs/diagram.png', content: new Blob([new Uint8Array([1, 2, 3])]), fileName: 'diagram.png' },
            ],
            { ref: 'main', expectedHead: '1'.repeat(40), message: 'Add docs' },
        );

        expect(result.commit).toBe('2'.repeat(40));
        const request = requests[0];
        if (!request) {
            throw new Error('Expected a multipart document request');
        }
        expect(request.url).toBe('https://studio.example.com/api/v1/apps/sample-app/repo/documents');
        expect(request.headers.get('content-type')).toContain('multipart/form-data; boundary=');
        const form = await request.formData();
        expect(JSON.parse(String(form.get('metadata')))).toEqual({
            ref: 'main',
            expected_head: '1'.repeat(40),
            message: 'Add docs',
            files: [
                { field: 'file_0', path: 'docs/guide.md' },
                { field: 'file_1', path: 'docs/diagram.png' },
            ],
        });
        const guideFile = form.get('file_0');
        const diagramFile = form.get('file_1');
        if (!(guideFile instanceof File) || !(diagramFile instanceof File)) {
            throw new Error('Expected multipart file entries');
        }
        expect(guideFile.name).toBe('guide.md');
        expect(diagramFile.size).toBe(3);
    });
});

describe('AppsApi.startScaffold on a server from before development tasks', () => {
    const request = {
        app_id: 'site',
        description: 'A bike review board',
        development_task: { environment: 'env-1', model: 'model-1' },
    };
    const accepted = { workflow_id: 'AppScaffold:1', run_id: 'run-0', app_id: 'site', create_version: true };

    function clientAnswering(...answers: Response[]) {
        const bodies: unknown[] = [];
        const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
            bodies.push(await new Request(input, init).json());
            const answer = answers.shift();
            if (!answer) throw new Error('unexpected request');
            return answer;
        });
        const client = new VertesiaClient({
            serverUrl: 'https://studio.example.com',
            storeUrl: 'https://zeno.example.com',
            fetch,
        });
        return { client, bodies };
    }

    const refusal = (message: string) => Response.json({ status: 400, message }, { status: 400 });

    it('scaffolds the template without the task when the server does not know the field', async () => {
        const { client, bodies } = clientAnswering(
            // As the previous release words it: the root path, then every undeclared property.
            refusal(
                'Request body does not match StartAppScaffoldRequest: / must NOT have additional properties: ' +
                    'development_task',
            ),
            Response.json(accepted),
        );

        const run = await client.apps.startScaffold(request);

        expect(run).toEqual(accepted);
        expect(run.development_task).toBeUndefined();
        expect(bodies).toEqual([request, { app_id: 'site', description: 'A bike review board' }]);
    });

    it('does not retry when the server refuses a value inside the field', async () => {
        const { client, bodies } = clientAnswering(
            refusal(
                'Request body does not match StartAppScaffoldRequest: /development_task must NOT have additional ' +
                    'properties: budget',
            ),
        );

        await expect(client.apps.startScaffold(request)).rejects.toMatchObject({ status: 400 });
        expect(bodies).toHaveLength(1);
    });

    it('does not retry a request that did not ask for a task', async () => {
        const { development_task: _task, ...templateOnly } = request;
        const { client, bodies } = clientAnswering(
            refusal('Request body does not match StartAppScaffoldRequest: / must NOT have additional properties: x'),
        );

        await expect(client.apps.startScaffold(templateOnly)).rejects.toMatchObject({ status: 400 });
        expect(bodies).toHaveLength(1);
    });
});

describe('app installation instance transport', () => {
    it('preserves old install requests and carries optional instance identity separately from settings', async () => {
        const requests: Request[] = [];
        const client = new VertesiaClient({
            serverUrl: 'https://studio.example.com',
            storeUrl: 'https://zeno.example.com',
            fetch: vi.fn(async () => Response.json({ id: 'installation' })),
            onRequest: (request) => requests.push(request),
        });
        await client.apps.install('app', { workspace: 'default' });
        expect(await requests[0].clone().json()).toEqual({ app_id: 'app', settings: { workspace: 'default' } });
        await client.apps.install('app', { workspace: 'eu' }, undefined, undefined, undefined, undefined, undefined, {
            instance_key: 'eu',
            display_name: 'Europe',
            namespace_overrides: { crm: 'crm_eu' },
        });
        expect(await requests[1].clone().json()).toEqual({
            app_id: 'app',
            settings: { workspace: 'eu' },
            instance_key: 'eu',
            display_name: 'Europe',
            namespace_overrides: { crm: 'crm_eu' },
        });
        await client.apps.install(
            'app',
            undefined,
            undefined,
            undefined,
            undefined,
            { crm: { region: 'eu' } },
            { tenant: 'one' },
            { instance_key: 'eu', namespace_overrides: { crm: 'crm_eu' } },
        );
        expect(await requests[2].clone().json()).toEqual({
            app_id: 'app',
            mcp_parameters: { crm: { region: 'eu' } },
            mcp_shared_parameters: { tenant: 'one' },
            instance_key: 'eu',
            namespace_overrides: { crm: 'crm_eu' },
        });
        await client.apps.updateInstallationSettings({
            app_id: 'installation',
            display_name: 'Europe renamed',
            namespace_overrides: { added: 'crm_added' },
        });
        expect(await requests[3].clone().json()).toEqual({
            app_id: 'installation',
            display_name: 'Europe renamed',
            namespace_overrides: { added: 'crm_added' },
        });
        await client.apps.getAppInstallation('installation');
        expect(requests[4].url).toContain('/apps/installations/id/installation');
        await client.apps.setInstallationMcpApiKey('installation', 'crm', 'secret');
        expect(requests[5].url).toContain('/apps/installations/installation/collections/crm/api-key');
    });
});

const mcpParameterUpdates: AppInstallationPayload['mcp_parameters'][] = [
    undefined,
    { graph: { key: 'replacement', region: 'east' } },
    { graph: { key: null } },
];
it.each(mcpParameterUpdates)(
    'forwards MCP settings replacements, clearing and omission: %j',
    async (mcp_parameters) => {
        const requests: Request[] = [];
        const client = new VertesiaClient({
            serverUrl: 'https://api.example.com',
            storeUrl: 'https://store.example.com',
            fetch: vi.fn(async () => Response.json({ id: 'installation-one' })),
            onRequest: (request) => {
                requests.push(request.clone());
            },
        });
        await client.apps.updateInstallationSettings({
            app_id: 'installation-one',
            ...(mcp_parameters === undefined ? {} : { mcp_parameters }),
        });
        const body: unknown = await requests[0].json();
        if (mcp_parameters === undefined) expect(body).not.toHaveProperty('mcp_parameters');
        else expect(body).toMatchObject({ mcp_parameters });
    },
);

it('forwards shared parameter replacements and clears through installation and settings updates', async () => {
    const requests: Request[] = [];
    const client = new VertesiaClient({
        serverUrl: 'https://api.example.com',
        storeUrl: 'https://store.example.com',
        fetch: vi.fn(async () => Response.json({ id: 'installed' })),
        onRequest: (request) => {
            requests.push(request.clone());
        },
    });
    await client.apps.install('app', undefined, undefined, undefined, undefined, undefined, {
        tenant: 'one',
        key: 'private',
    });
    await client.apps.updateInstallationSettings({
        app_id: 'installed',
        mcp_shared_parameters: { tenant: null, key: 'replacement' },
    });
    expect(await Promise.all(requests.map((request) => request.json()))).toEqual([
        { app_id: 'app', mcp_shared_parameters: { tenant: 'one', key: 'private' } },
        { app_id: 'installed', mcp_shared_parameters: { tenant: null, key: 'replacement' } },
    ]);
});

it.each([undefined, 'target/app'])('binds both OAuth calls to the optional app scope: %s', async (appId) => {
    const requests: Request[] = [];
    const client = new VertesiaClient({
        serverUrl: 'https://api.example.com',
        storeUrl: 'https://store.example.com',
        fetch: vi.fn(async () => Response.json({})),
        onRequest: (request) => requests.push(request),
    });
    await client.apps.startGithubAuthorization(appId);
    await client.apps.exchangeGithubAuthorization('code', 'state', appId);
    expect(requests).toHaveLength(2);
    for (const request of requests) expect(new URL(request.url).searchParams.get('app_id')).toBe(appId ?? null);
    expect(await requests[1]?.json()).toEqual({ code: 'code', state: 'state' });
});
