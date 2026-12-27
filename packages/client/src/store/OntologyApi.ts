import type { ClientBase } from '@vertesia/api-fetch-client';
import type { OntologyKnownValuesQuery, OntologyKnownValuesResponse, OntologySummaryResponse } from '@vertesia/common';

/**
 * Public read-only client surface for the project Ontology API (`GET /api/v1/ontology/summary`
 * and `GET /api/v1/ontology/known-values`).
 */
export class OntologyApi {
    constructor(private readonly client: ClientBase) {}

    /**
     * Read the public summary of the project ontology (content types with document counts and
     * observed values, document counts by sensitivity/compartment, and caller-visible sensitivity
     * levels and compartments).
     */
    get(): Promise<OntologySummaryResponse> {
        return this.client.get<OntologySummaryResponse>('/api/v1/ontology/summary');
    }

    /**
     * Read observed categorical field values for a content type and the project's compartments.
     *
     * Passing `compartments: []` explicitly excludes compartmented documents (`exclude_compartments=true`)
     * rather than widening the query to all compartments.
     */
    getKnownValues(query?: OntologyKnownValuesQuery): Promise<OntologyKnownValuesResponse> {
        const emptyCompartments = Array.isArray(query?.compartments) && query.compartments.length === 0;
        return this.client.get<OntologyKnownValuesResponse>('/api/v1/ontology/known-values', {
            query: query
                ? {
                      type_id: query.type_id,
                      max_sensitivity: query.max_sensitivity,
                      include_unclassified: query.include_unclassified,
                      compartments: emptyCompartments ? undefined : query.compartments,
                      exclude_compartments: emptyCompartments ? true : query.exclude_compartments,
                  }
                : undefined,
        });
    }
}
