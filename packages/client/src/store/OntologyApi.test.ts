import type { OntologyKnownValuesResponse, OntologySnapshotResponse } from '@vertesia/common';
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

const SAMPLE_SNAPSHOT: OntologySnapshotResponse = {
    mode: 'onboarding',
    auto_enabled: true,
    guardrails: {
        onboarding_budget_usd: 5,
        auto_type_limit: 8,
        max_auto_fields: 25,
        bulk_hold_threshold: 50,
    },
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
            management: 'auto',
            schema_hash: 'a'.repeat(64),
            refinement_count: 1,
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
        management: 'auto',
        policy_hash: 'b'.repeat(64),
        directions: 'Classify by content.',
        sensitivity_levels: [{ level: 0, key: 'public', label: 'Public', description: 'External' }],
        compartments: [{ slug: 'finance', label: 'Finance', description: 'Finance team' }],
        rules: [],
    },
    pending_proposal_count: 0,
    pending_proposals: [],
    curator: {
        docs_processed: 12,
        docs_processed_since_curation: 2,
        total_curations: 1,
        estimated_spend_usd: 0.42,
        held_object_count: 0,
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
    it('fetches the ontology snapshot with optional view query and auth header', async () => {
        const requests: Request[] = [];
        const fetchMock = vi.fn(async () => jsonResponse(SAMPLE_SNAPSHOT));
        const client = new ZenoClient({
            serverUrl: 'https://api.example.com',
            authCallback: async () => 'Bearer test-jwt',
            fetch: fetchMock,
            onRequest: (req) => requests.push(req),
        });

        const full = await client.ontology.get();
        const stateOnly = await client.ontology.get({ view: 'state' });

        expect(full).toEqual(SAMPLE_SNAPSHOT);
        expect(stateOnly).toEqual(SAMPLE_SNAPSHOT);
        expect(requests.map((r) => `${r.method} ${r.url}`)).toEqual([
            'GET https://api.example.com/api/v1/ontology',
            'GET https://api.example.com/api/v1/ontology?view=state',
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
