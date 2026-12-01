import { ApiTopic, type ClientBase } from '@vertesia/api-fetch-client';
import type { A2AAgentCardSummary, A2AConnection, ApproveA2AConnectionPayload } from '@vertesia/common';

/** Remote A2A agents declared by installed apps: their cards, and the approval of the endpoint process runs call. */
export default class A2AConnectionsApi extends ApiTopic {
    constructor(parent: ClientBase) {
        super(parent, '/api/v1/a2a-connections');
    }

    /** Reads the public agent card at `url` (the card itself, or the base URL it is served under). */
    fetchCard(url: string): Promise<A2AAgentCardSummary> {
        return this.post('/card', { payload: { url } });
    }

    /** The A2A connections of an app installation, one per A2A collection of its manifest. */
    list(appInstallId: string): Promise<A2AConnection[]> {
        return this.get(`/${appInstallId}`);
    }

    /**
     * Approves the JSON-RPC endpoint of an agent. `rpcUrl` is the endpoint the caller reviewed, and `rpcTenant` the
     * tenant the card named for it (an empty string for none): the request fails with 409 when the card now
     * advertises another endpoint, or, when `rpcTenant` is given, another tenant.
     */
    approve(appInstallId: string, collectionId: string, rpcUrl: string, rpcTenant?: string): Promise<A2AConnection> {
        const payload: ApproveA2AConnectionPayload = { rpc_url: rpcUrl };
        if (rpcTenant !== undefined) payload.rpc_tenant = rpcTenant;
        return this.post(`/${appInstallId}/${collectionId}/approve`, { payload });
    }

    /** Withdraws the approval: process runs can no longer call the agent. */
    revoke(appInstallId: string, collectionId: string): Promise<A2AConnection> {
        return this.del(`/${appInstallId}/${collectionId}/approve`);
    }
}
