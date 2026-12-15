import {
    type AppInstallationWithManifest,
    type MCPToolCollectionObject,
    normalizeToolCollection,
    type OAuthAuthStatus,
} from '@vertesia/common';
import { useUserSession } from '@vertesia/ui/session';
import { useCallback, useEffect, useRef, useState } from 'react';
import { getInstalledToolAppsShared } from '../agent/chat/sharedReads.js';
import { isOAuthStatusUnknownError } from './oauthStatusError.js';

/** A visible MCP collection row. OAuth authentication may be shared with sibling rows. */
export interface McpConnectionGroup {
    key: string;
    appId: string;
    appName: string;
    /** Display label for the MCP collection. */
    label: string;
    /** Collection ID used for status and OAuth operations; shared when collections use the same provider. */
    representativeId: string;
    /** Collection IDs controlled by this row's per-conversation activation toggle. */
    memberIds: string[];
    /** Collection names represented by this row. */
    memberNames: string[];
    authType: 'none' | 'oauth' | 'api_key';
    oauthGrantType?: 'authorization_code' | 'client_credentials';
    authStatus?: OAuthAuthStatus;
    /** The status lookup got no answer, so a missing `authStatus` does not mean disconnected. */
    statusUnavailable?: boolean;
}

/**
 * Loads the project's installed MCP tool collections and resolves their status.
 *
 * Shared by the MCP connections button (badge count) and dialog (list) so the data is
 * fetched once and refreshed together after connect/disconnect.
 */
export function useMcpConnections() {
    const { client } = useUserSession();
    const [groups, setGroups] = useState<McpConnectionGroup[]>([]);
    const [loading, setLoading] = useState(true);
    const [statusLoading, setStatusLoading] = useState(false);
    const reloadIdRef = useRef(0);

    const reload = useCallback(async () => {
        const reloadId = reloadIdRef.current + 1;
        reloadIdRef.current = reloadId;
        setLoading(true);
        setStatusLoading(false);
        try {
            // The agent chat lists the same apps for its widgets when it mounts; share that request.
            const apps = await getInstalledToolAppsShared(client);
            const allGroups: McpConnectionGroup[] = [];

            for (const app of apps) {
                const inst = app as AppInstallationWithManifest;
                const activationId = (id: string) =>
                    inst.instance_key && inst.instance_key !== 'default' ? `${inst.id}:${id}` : id;
                const oauthIds = inst.oauth_collection_ids ?? [];
                const manifestProviders = inst.manifest.oauth_providers ?? {};

                if (!inst.manifest.tool_collections) continue;

                const mcpCollections = inst.manifest.tool_collections
                    .map((c) => normalizeToolCollection(c))
                    .filter((c): c is MCPToolCollectionObject => c.type === 'mcp');
                const oauthCollections = mcpCollections.filter(
                    (c) => c.auth !== 'none' && c.auth !== 'api_key' && oauthIds.includes(c.id),
                );
                const directCollections = mcpCollections.filter((c) => c.auth === 'none' || c.auth === 'api_key');

                const providerMap = new Map<string, MCPToolCollectionObject[]>();
                const oauthAppMap = new Map<string, MCPToolCollectionObject[]>();
                const individualCols: MCPToolCollectionObject[] = [];

                for (const col of oauthCollections) {
                    if (col.oauth_provider) {
                        const g = providerMap.get(col.oauth_provider) ?? [];
                        g.push(col);
                        providerMap.set(col.oauth_provider, g);
                    } else if (col.oauth_app) {
                        const g = oauthAppMap.get(col.oauth_app) ?? [];
                        g.push(col);
                        oauthAppMap.set(col.oauth_app, g);
                    } else {
                        individualCols.push(col);
                    }
                }

                for (const [providerKey, cols] of providerMap) {
                    const representativeId = cols[0].id;
                    for (const col of cols) {
                        allGroups.push({
                            key: `${inst.id}:provider:${providerKey}:${col.id}`,
                            appId: inst.id,
                            appName:
                                inst.display_name ||
                                (inst.instance_key && inst.instance_key !== 'default'
                                    ? `${inst.manifest.title || inst.manifest.name} — ${inst.instance_key}`
                                    : inst.manifest.title || inst.manifest.name),
                            label: col.name,
                            representativeId,
                            memberIds: [activationId(col.id)],
                            memberNames: [col.name],
                            authType: 'oauth',
                            oauthGrantType: manifestProviders[providerKey]?.grant_type,
                        });
                    }
                }

                for (const [oauthApp, cols] of oauthAppMap) {
                    const representativeId = cols[0].id;
                    for (const col of cols) {
                        allGroups.push({
                            key: `${inst.id}:oauthapp:${oauthApp}:${col.id}`,
                            appId: inst.id,
                            appName:
                                inst.display_name ||
                                (inst.instance_key && inst.instance_key !== 'default'
                                    ? `${inst.manifest.title || inst.manifest.name} — ${inst.instance_key}`
                                    : inst.manifest.title || inst.manifest.name),
                            label: col.name,
                            representativeId,
                            memberIds: [activationId(col.id)],
                            memberNames: [col.name],
                            authType: 'oauth',
                        });
                    }
                }

                for (const col of individualCols) {
                    allGroups.push({
                        key: `${inst.id}:individual:${col.id}`,
                        appId: inst.id,
                        appName:
                            inst.display_name ||
                            (inst.instance_key && inst.instance_key !== 'default'
                                ? `${inst.manifest.title || inst.manifest.name} — ${inst.instance_key}`
                                : inst.manifest.title || inst.manifest.name),
                        label: col.name,
                        representativeId: col.id,
                        memberIds: [activationId(col.id)],
                        memberNames: [col.name],
                        authType: 'oauth',
                    });
                }

                for (const col of directCollections) {
                    allGroups.push({
                        key: `${inst.id}:${col.auth}:${col.id}`,
                        appId: inst.id,
                        appName:
                            inst.display_name ||
                            (inst.instance_key && inst.instance_key !== 'default'
                                ? `${inst.manifest.title || inst.manifest.name} — ${inst.instance_key}`
                                : inst.manifest.title || inst.manifest.name),
                        label: col.name,
                        representativeId: col.id,
                        memberIds: [activationId(col.id)],
                        memberNames: [col.name],
                        authType: col.auth === 'none' ? 'none' : 'api_key',
                    });
                }
            }

            if (reloadIdRef.current !== reloadId) {
                return;
            }

            setGroups(allGroups);
            setLoading(false);

            if (allGroups.length === 0) {
                return;
            }

            setStatusLoading(true);

            // Fetch OAuth status once per app installation; getStatus(appId) returns all collection statuses.
            const statusRequestsByApp = new Map<string, Promise<OAuthAuthStatus[]>>();
            const groupsWithStatus = await Promise.all(
                allGroups.map(async (group) => {
                    // Anonymous servers are available without a credential status lookup.
                    if (group.authType === 'none') return group;
                    try {
                        let statusRequest = statusRequestsByApp.get(group.appId);
                        if (!statusRequest) {
                            statusRequest = client.remoteMcpConnections.getStatus(group.appId);
                            statusRequestsByApp.set(group.appId, statusRequest);
                        }
                        const statuses = await statusRequest;
                        const status = statuses.find((s) => s.collection_id === group.representativeId);
                        return { ...group, authStatus: status };
                    } catch (error) {
                        return isOAuthStatusUnknownError(error) ? { ...group, statusUnavailable: true } : group;
                    }
                }),
            );

            if (reloadIdRef.current !== reloadId) {
                return;
            }

            setGroups(groupsWithStatus);
        } catch (error) {
            if (reloadIdRef.current === reloadId) {
                console.error('Failed to load MCP tool collections:', error);
                setGroups([]);
            }
        } finally {
            if (reloadIdRef.current === reloadId) {
                setLoading(false);
                setStatusLoading(false);
            }
        }
    }, [client]);

    useEffect(() => {
        void reload();
    }, [reload]);

    return { groups, loading, statusLoading, reload };
}

/** True when every collection in the group is present in the disabled set. */
export function isGroupDisabled(group: McpConnectionGroup, disabled?: string[]): boolean {
    if (!disabled?.length) return false;
    return group.memberIds.every((id) => disabled.includes(id));
}

/**
 * Toggle a group's activation, returning the next disabled-collection list.
 * Disabling adds all member ids; enabling removes them.
 */
export function toggleGroupDisabled(
    group: McpConnectionGroup,
    disabled: string[] | undefined,
    active: boolean,
): string[] {
    const current = new Set(disabled ?? []);
    if (active) {
        for (const id of group.memberIds) current.delete(id);
    } else {
        for (const id of group.memberIds) current.add(id);
    }
    return Array.from(current);
}

/** Anonymous servers are available without authentication; other modes require valid credentials. */
export function isGroupConnected(group: McpConnectionGroup): boolean {
    return group.authType === 'none' || group.authStatus?.authenticated === true;
}

/** Count connected MCP groups that are enabled for the current conversation. */
export function countConnectedActiveGroups(groups: McpConnectionGroup[], disabled?: string[]): number {
    return groups.filter((group) => isGroupConnected(group) && !isGroupDisabled(group, disabled)).length;
}

/** Names of connected MCP groups that are enabled for the current conversation. */
export function getConnectedActiveGroupLabels(groups: McpConnectionGroup[], disabled?: string[]): string[] {
    return groups
        .filter((group) => isGroupConnected(group) && !isGroupDisabled(group, disabled))
        .map((group) => group.label);
}
