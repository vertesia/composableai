import type { VertesiaClient } from '@vertesia/client';
import type { AgentRun, AppInstallationWithManifest } from '@vertesia/common';
import { shareInFlight } from '@vertesia/ui/core';

// An agent run view mounts several components that each read the run, or the installed tool apps, when they
// mount. These share one request per client; see shareInFlight.

/** Reads an agent run, sharing the request with any read of the same run already in flight. */
export function retrieveAgentRunShared(client: VertesiaClient, agentRunId: string): Promise<AgentRun> {
    return shareInFlight(client, `agent-run:${agentRunId}`, () => client.agents.retrieve(agentRunId));
}

/** Lists the installed tool apps, sharing the request with any listing already in flight. */
export function getInstalledToolAppsShared(client: VertesiaClient): Promise<AppInstallationWithManifest[]> {
    return shareInFlight(client, 'installed-apps:tools', () => client.apps.getInstalledApps('tools'));
}
