import { ApiTopic, type ClientBase } from '@vertesia/api-fetch-client';
import type { CreateDelegationGrantPayload, DelegationGrant } from '@vertesia/common';
export default class DelegationGrantsApi extends ApiTopic {
    constructor(parent: ClientBase) {
        super(parent, '/api/v1/iam/delegation-grants');
    }
    /**
     * @deprecated The platform creates a schedule's grant when the schedule is saved; servers refuse
     * this route with 410. Removed in the next release.
     */
    create(payload: CreateDelegationGrantPayload): Promise<DelegationGrant> {
        return this.post('/', { payload });
    }
    list(): Promise<DelegationGrant[]> {
        return this.get('/');
    }
    mine(): Promise<DelegationGrant[]> {
        return this.get('/me');
    }
    retrieve(id: string): Promise<DelegationGrant> {
        return this.get(`/${id}`);
    }
    revoke(id: string): Promise<DelegationGrant> {
        return this.post(`/${id}/revoke`);
    }
}
