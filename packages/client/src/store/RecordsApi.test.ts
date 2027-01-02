import { expect, it, vi } from 'vitest';
import { ZenoClient } from './client.js';

function clientWith(respond: () => Response) {
    const fetch = vi.fn(async (_input: string | URL | Request) => respond());
    return { fetch, records: new ZenoClient({ serverUrl: 'https://api.example.com', apikey: 'test', fetch }).records };
}
const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

it('sends queries and payloads to the records routes', async () => {
    const { fetch, records } = clientWith(() => json({}));
    await records.listDueRecords({ when: 'now', limit: 5 });
    await records.addMatterDocuments('m1', ['d1']);

    const [due, add] = fetch.mock.calls.map(([request]) => request as Request);
    expect(due.url).toBe('https://api.example.com/api/v1/records/due?when=now&limit=5');
    expect([add.method, add.url]).toEqual(['POST', 'https://api.example.com/api/v1/records/matters/m1/documents']);
    expect(await add.json()).toEqual({ document_ids: ['d1'] });
});

it('returns the file of an export, and throws what the server answers instead of one', async () => {
    const file = clientWith(() => new Response('zip')).records;
    expect(await (await file.downloadMatterExport('e1')).text()).toBe('zip');

    const refused = clientWith(() => json({ message: 'Make another one' }, 409)).records;
    await expect(refused.downloadMatterExport('e1')).rejects.toMatchObject({ status: 409 });
});
