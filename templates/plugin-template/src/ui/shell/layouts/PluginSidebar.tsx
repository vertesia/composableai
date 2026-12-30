import type { AgentRunResponse, WorkflowRun } from '@vertesia/common';
import { LanguageSwitcher, ModeToggle } from '@vertesia/ui/core';
import { useLocaleFormat, useUITranslation } from '@vertesia/ui/i18n';
import { SidebarSection, useSidebarToggle } from '@vertesia/ui/layout';
import type { Route } from '@vertesia/ui/router';
import { useLocation } from '@vertesia/ui/router';
import { useUserSession } from '@vertesia/ui/session';
import type { LucideIcon } from 'lucide-react';
import { MessageSquare } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { routes } from '../../app-ui-modules';
import { ASSISTANT_INTERACTION } from '../constants';
import { AppSidebarItem } from './AppSidebarItem';

const SIDEBAR_RECENT_LIMIT = 3;

type NavigationRoute = Route & {
    label?: string;
    icon?: LucideIcon;
    hideFromNav?: boolean;
};

function routeLabel(label: string, t: (key: string) => string): string {
    return label.includes('.') ? t(label) : label;
}

function isCurrentPath(path: string, root: string, routePath: string): boolean {
    if (routePath === '/') return path === root || path === `${root}/`;
    const fullRoutePath = `${root}${routePath}`;
    return path === fullRoutePath || path.startsWith(`${fullRoutePath}/`);
}

function hasNavigationLabel(route: NavigationRoute): route is NavigationRoute & { label: string } {
    return Boolean(route.label && !route.hideFromNav);
}

function toWorkflowRun(run: AgentRunResponse): WorkflowRun {
    const isAgentRun = run.run_kind === 'agent';

    return {
        run_id: run.id,
        workflow_id: run.workflow_id,
        status: run.status,
        started_at: run.started_at ? new Date(run.started_at).toISOString() : null,
        closed_at: run.completed_at ? new Date(run.completed_at).toISOString() : null,
        topic: isAgentRun ? run.topic : run.title,
        input: isAgentRun && run.data ? { data: run.data } : undefined,
        interaction_name: isAgentRun ? run.interaction_name : undefined,
        visibility: run.visibility,
        activity_state: run.activity_state,
        interactive: isAgentRun ? run.interactive : undefined,
    };
}

function getConversationLabel(
    conv: WorkflowRun,
    t: (key: string) => string,
    formatTime: (date: Date | string | number | null | undefined) => string,
): string {
    if (conv.topic) return conv.topic;
    const input =
        typeof conv.input === 'object' && conv.input !== null ? (conv.input as { data?: unknown }) : undefined;
    const inputData =
        typeof input?.data === 'object' && input.data !== null ? (input.data as Record<string, unknown>) : undefined;
    const prompt = inputData?.user_prompt;
    if (typeof prompt === 'string' && prompt.trim()) return prompt.trim();
    if (conv.started_at) return formatTime(conv.started_at);
    return t('nav.conversation');
}

interface PluginSidebarProps {
    basePath: string;
}

export function PluginSidebar({ basePath }: PluginSidebarProps) {
    const { t } = useUITranslation();
    const { formatTime } = useLocaleFormat();
    const path = useLocation().pathname;
    const { isOpen } = useSidebarToggle();
    const { client } = useUserSession();
    const [conversations, setConversations] = useState<WorkflowRun[]>([]);
    const navigationRoutes = useMemo(() => (routes as NavigationRoute[]).filter(hasNavigationLabel), []);
    const hasChatRoute = useMemo(() => routes.some((route) => route.path === '/chat/:agentRunId'), []);

    useEffect(() => {
        if (!hasChatRoute) {
            setConversations([]);
            return;
        }
        client.agents
            .list({
                interaction: ASSISTANT_INTERACTION,
                limit: SIDEBAR_RECENT_LIMIT,
                sort: 'started_at',
                order: 'desc',
            })
            .then((response) => setConversations(response.items.map(toWorkflowRun)));
    }, [client, hasChatRoute]);

    // The address of an app behind a gateway ends with a slash.
    const root = basePath.replace(/\/$/, '');
    // Also one that is not among the recent ones. It is not the page of `/chat`, which starts a new one.
    const isConversation = hasChatRoute && path.startsWith(`${root}/chat/`);
    // One entry is the current page: `/content/library` is under `/content` too.
    const currentRoute =
        navigationRoutes.find((route) => `${root}${route.path}` === path.replace(/\/$/, '')) ??
        navigationRoutes
            .filter((route) => !isConversation && isCurrentPath(path, root, route.path))
            .sort((a, b) => b.path.length - a.path.length)[0];

    // Only sections: `AppLayout` renders them inside the list of its navigation landmark.
    return (
        <>
            <SidebarSection className="pt-4">
                {navigationRoutes.map((route) => (
                    <AppSidebarItem
                        key={route.path}
                        id={`menu-${route.path.replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-|-$/g, '') || 'home'}`}
                        basePath={basePath}
                        current={route === currentRoute}
                        icon={route.icon}
                        to={route.path}
                    >
                        {routeLabel(route.label, t)}
                    </AppSidebarItem>
                ))}
            </SidebarSection>
            {hasChatRoute && conversations.length > 0 && (
                <SidebarSection title={t('nav.recent')}>
                    {conversations.map((conv) => {
                        const convPath = `${root}/chat/${conv.run_id}`;
                        const label = getConversationLabel(conv, t, formatTime);
                        return (
                            <AppSidebarItem
                                key={conv.run_id}
                                basePath={basePath}
                                to={`/chat/${conv.run_id}`}
                                current={path === convPath}
                                icon={MessageSquare}
                                className="overflow-hidden"
                            >
                                <span className="min-w-0 flex-1 truncate text-start" dir="auto" title={label}>
                                    {label}
                                </span>
                            </AppSidebarItem>
                        );
                    })}
                </SidebarSection>
            )}
            <SidebarSection isFooter className="border-t border-sidebar-border py-2">
                <li>
                    <ModeToggle label={isOpen ? undefined : false} />
                </li>
                {isOpen && (
                    <li>
                        <LanguageSwitcher />
                    </li>
                )}
            </SidebarSection>
        </>
    );
}
