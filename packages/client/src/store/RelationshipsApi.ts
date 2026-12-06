import { ApiTopic, type ClientBase } from '@vertesia/api-fetch-client';
import type {
    CreateRelationshipPayload,
    DeleteRelationshipQuery,
    FindRelationshipsPayload,
    FindRelationshipsResponse,
    GraphOverviewQuery,
    GraphOverviewResponse,
    ProjectContentEntitiesPayload,
    Relationship,
    RelationshipContributionState,
    RelationshipContributionStateQuery,
    SubmitRelationshipContributionPayload,
    SubmitRelationshipContributionResponse,
    TraverseRelationshipsPayload,
    TraverseRelationshipsResponse,
    UpdateRelationshipPayload,
    UpsertRelationshipsPayload,
    UpsertRelationshipsResponse,
} from '@vertesia/common';

export class RelationshipsApi extends ApiTopic {
    constructor(parent: ClientBase) {
        super(parent, '/api/v1/relationships');
    }

    create(payload: CreateRelationshipPayload): Promise<Relationship> {
        return this.post('/', { payload });
    }

    retrieve(id: string): Promise<Relationship> {
        return this.get(`/${encodeURIComponent(id)}`);
    }

    update(id: string, payload: UpdateRelationshipPayload): Promise<Relationship> {
        return this.put(`/${encodeURIComponent(id)}`, { payload });
    }

    remove(id: string, query: DeleteRelationshipQuery): Promise<Relationship> {
        return this.del(`/${encodeURIComponent(id)}`, { query });
    }

    upsert(payload: UpsertRelationshipsPayload): Promise<UpsertRelationshipsResponse> {
        return this.post('/upsert', { payload });
    }

    getContributionState(query: RelationshipContributionStateQuery): Promise<RelationshipContributionState> {
        return this.get('/contributions/state', { query });
    }

    submitContribution(
        payload: SubmitRelationshipContributionPayload,
    ): Promise<SubmitRelationshipContributionResponse> {
        return this.post('/contributions', { payload });
    }

    /** Reconcile configured entity links from current properties/domains, without inference. */
    projectContentEntities(payload: ProjectContentEntitiesPayload): Promise<SubmitRelationshipContributionResponse> {
        return this.post('/contributions/fields', { payload });
    }

    find(payload: FindRelationshipsPayload): Promise<FindRelationshipsResponse> {
        return this.post('/find', { payload });
    }

    traverse(payload: TraverseRelationshipsPayload): Promise<TraverseRelationshipsResponse> {
        return this.post('/traverse', { payload });
    }

    overview(query?: GraphOverviewQuery): Promise<GraphOverviewResponse> {
        return this.get('/overview', { query });
    }
}
