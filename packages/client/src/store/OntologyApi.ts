import type { ClientBase } from '@vertesia/api-fetch-client';
import type {
    OntologyKnownValuesQuery,
    OntologyKnownValuesResponse,
    OntologySnapshotQuery,
    OntologySnapshotResponse,
} from '@vertesia/common';

/**
 * Read-only client surface for the project Ontology API (`GET /api/v1/ontology` and
 * `GET /api/v1/ontology/known-values`).
 */
export class OntologyApi {
    constructor(private readonly client: ClientBase) {}

    /**
     * Read the current ontology snapshot of the project (content types, classification policy,
     * document counts, curator stats, and pending proposals visible to the caller).
     */
    get(query?: OntologySnapshotQuery): Promise<OntologySnapshotResponse> {
        return this.client.get<OntologySnapshotResponse>('/api/v1/ontology', {
            query: query ? { view: query.view } : undefined,
        });
    }

    /**
     * Read observed categorical field values for a content type and the project's compartments.
     */
    getKnownValues(query?: OntologyKnownValuesQuery): Promise<OntologyKnownValuesResponse> {
        return this.client.get<OntologyKnownValuesResponse>('/api/v1/ontology/known-values', {
            query: query
                ? {
                      type_id: query.type_id,
                      max_sensitivity: query.max_sensitivity,
                      include_unclassified: query.include_unclassified,
                      compartments: query.compartments,
                      exclude_compartments: query.exclude_compartments,
                  }
                : undefined,
        });
    }
}
