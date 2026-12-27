import type { OntologyKnownValuesResponse, OntologySummaryResponse } from '@vertesia/common';
import { describe, expect, it, vi } from 'vitest';
import { VertesiaClient } from '../client.js';
import { ZenoClient } from './client.js';
import { ZenoClientNotFoundError } from './errors.js';

function jsonResponse(body: unknown, status = 200): Response {
    return new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' },
    });
}

const SAMPLE_SUMMARY: OntologySummaryResponse = {
    mode: 'onboarding',
    documents: {
        total: 12,
        untyped: 2,
        by_sensitivity: [{ level: 1, count: 10 }],
        compartments: [{ value: 'finance', count: 4 }],
    },
    types: [
        {
            id: '65f1a2b3c4d5e6f708192a3b',
            name: 'Invoice',
            description: 'Vendor invoices',
            document_count: 10,
            known_values: [
                {
                    field: 'currency',
                    cardinality: 2,
                    values: [
                        { value: 'USD', count: 7 },
                        { value: 'EUR', count: 3 },
                    ],
                },
            ],
        },
    ],
    classification: {
        sensitivity_levels: [{ level: 0, key: 'public', label: 'Public', description: 'External' }],
        compartments: [{ slug: 'finance', label: 'Finance', description: 'Finance team' }],
    },
};

const SAMPLE_KNOWN_VALUES: OntologyKnownValuesResponse = {
    type_id: '65f1a2b3c4d5e6f708192a3b',
    type_name: 'Invoice',
    max_sensitivity: 1,
    document_count: 10,
    fields: [
        {
            field: 'currency',
            cardinality: 2,
            values: [{ value: 'USD', count: 7 }],
        },
    ],
    compartments: [{ value: 'finance', count: 4 }],
    generated_at: '2026-12-27T00:00:00.000Z',
};

describe('OntologyApi', () => {
    it('fetches the public ontology summary via GET /api/v1/ontology/summary with auth header', async () => {
        const requests: Request[] = [];
        const fetchMock = vi.fn(async () => jsonResponse(SAMPLE_SUMMARY));
        const client = new ZenoClient({
            serverUrl: 'https://api.example.com',
            authCallback: async () => 'Bearer test-jwt',
            fetch: fetchMock,
            onRequest: (req) => requests.push(req),
        });

        const summary = await client.ontology.get();

        expect(summary).toEqual(SAMPLE_SUMMARY);
        expect(requests.map((r) => `${r.method} ${r.url}`)).toEqual([
            'GET https://api.example.com/api/v1/ontology/summary',
        ]);
        expect(requests[0].headers.get('authorization')).toBe('Bearer test-jwt');
    });

    it('fetches known values with repeated compartments query params and exposes VertesiaClient alias', async () => {
        const requests: Request[] = [];
        const fetchMock = vi.fn(async () => jsonResponse(SAMPLE_KNOWN_VALUES));
        const client = new VertesiaClient({
            serverUrl: 'https://api.example.com',
            storeUrl: 'https://store.example.com',
            fetch: fetchMock,
            onRequest: (req) => requests.push(req),
        });

        const values = await client.store.ontology.getKnownValues({
            type_id: '65f1a2b3c4d5e6f708192a3b',
            max_sensitivity: 1,
            include_unclassified: true,
            compartments: ['legal', 'finance'],
            exclude_compartments: false,
        });
        await client.ontology.getKnownValues();

        expect(values).toEqual(SAMPLE_KNOWN_VALUES);
        expect(requests.map((r) => `${r.method} ${r.url}`)).toEqual([
            'GET https://store.example.com/api/v1/ontology/known-values?type_id=65f1a2b3c4d5e6f708192a3b&max_sensitivity=1&include_unclassified=true&compartments=legal&compartments=finance&exclude_compartments=false',
            'GET https://store.example.com/api/v1/ontology/known-values',
        ]);
    });

    it('maps empty compartments: [] to exclude_compartments=true so the query never widens', async () => {
        const requests: Request[] = [];
        const client = new ZenoClient({
            serverUrl: 'https://api.example.com',
            fetch: vi.fn(async () => jsonResponse(SAMPLE_KNOWN_VALUES)),
            onRequest: (req) => requests.push(req),
        });

        await client.ontology.getKnownValues({
            type_id: '65f1a2b3c4d5e6f708192a3b',
            compartments: [],
        });

        expect(requests.map((r) => `${r.method} ${r.url}`)).toEqual([
            'GET https://api.example.com/api/v1/ontology/known-values?type_id=65f1a2b3c4d5e6f708192a3b&exclude_compartments=true',
        ]);
    });

    it('maps 404 responses for unknown content types to ZenoClientNotFoundError', async () => {
        const client = new ZenoClient({
            serverUrl: 'https://api.example.com',
            fetch: vi.fn(async () => jsonResponse({ message: 'Content object type not found' }, 404)),
        });

        await expect(client.ontology.getKnownValues({ type_id: '65f1a2b3c4d5e6f708192a3b' })).rejects.toBeInstanceOf(
            ZenoClientNotFoundError,
        );
    });
});
