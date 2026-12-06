import type { VertesiaClient } from '@vertesia/client';
import type { AgentRun, AppInstallationWithManifest } from '@vertesia/common';

/**
 * Shares one request between components that read the same thing at the same time.
 *
 * An agent run view mounts several components that each read the run, or the installed tool apps,
 * when they mount. Each entry lives only while its request is in flight and is removed when it
 * settles, so a later read always fetches fresh data: this merges simultaneous reads, it does not
 * cache. Entries are scoped per client, so a new session never receives another session's result.
 */
const inFlightPerClient = new WeakMap<VertesiaClient, Map<string, Promise<unknown>>>();

function shareInFlight<T>(client: VertesiaClient, key: string, fetcher: () => Promise<T>): Promise<T> {
    let inFlight = inFlightPerClient.get(client);
    if (!inFlight) {
        inFlight = new Map();
        inFlightPerClient.set(client, inFlight);
    }
    const pending = inFlight.get(key) as Promise<T> | undefined;
    if (pending !== undefined) return pending;
    const requests = inFlight;
    const request = fetcher().finally(() => {
        if (requests.get(key) === request) requests.delete(key);
    });
    requests.set(key, request);
    return request;
}

/** Reads an agent run, sharing the request with any read of the same run already in flight. */
export function retrieveAgentRunShared(client: VertesiaClient, agentRunId: string): Promise<AgentRun> {
    return shareInFlight(client, `agent-run:${agentRunId}`, () => client.agents.retrieve(agentRunId));
}

/** Lists the installed tool apps, sharing the request with any listing already in flight. */
export function getInstalledToolAppsShared(client: VertesiaClient): Promise<AppInstallationWithManifest[]> {
    return shareInFlight(client, 'installed-apps:tools', () => client.apps.getInstalledApps('tools'));
}
