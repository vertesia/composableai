import { i18nInstance, NAMESPACE } from '@vertesia/ui/i18n';
import type { ReactNode } from 'react';

/** A page the user went through to reach this one, as the router keeps it (`history.state.historyChain`). */
export interface BreadcrumbChainEntry {
    title?: string;
    href: string;
}

/** One item of the trail: a page passed through (`stepsBack` from here), or one the page declares. */
export interface BreadcrumbTrailItem {
    label: ReactNode;
    href?: string;
    /** How many steps back this page is in the history chain: a click goes back to it, the chain shortened. */
    stepsBack?: number;
}

/** The pages the user went through, as the router keeps them; undefined when there is no chain (a direct link). */
export function readHistoryChain(state: unknown): BreadcrumbChainEntry[] | undefined {
    const chain = (state as { historyChain?: unknown } | null)?.historyChain;
    if (!Array.isArray(chain)) return undefined;
    return chain.filter(
        (entry): entry is BreadcrumbChainEntry =>
            !!entry && typeof entry === 'object' && typeof (entry as BreadcrumbChainEntry).href === 'string',
    );
}

/**
 * A page passed through, named by the title it had ("Object: Report" stays as it is), else by the last segment of
 * its path, made readable ("/store/agent-runs" → "Agent Runs").
 */
export function chainEntryLabel(entry: BreadcrumbChainEntry): string {
    if (entry.title?.trim()) return entry.title.trim();
    const segments = entry.href.split(/[?#]/)[0].split('/').filter(Boolean);
    const last = segments.at(-1);
    if (!last) return i18nInstance.getFixedT(null, NAMESPACE)('pdf.page');
    return last
        .split(/[-_]/)
        .filter(Boolean)
        .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
        .join(' ');
}

/**
 * The breadcrumb trail, as the platform has it (dynamic breadcrumbs): when the user came through other pages of the
 * app, those pages, in order, then the current one (the page's last item); on a direct link, with no pages passed
 * through, the hierarchy the page declares (its parents, then itself).
 */
export function breadcrumbTrail(
    chain: BreadcrumbChainEntry[] | undefined,
    declared: { label: ReactNode; href?: string }[],
): BreadcrumbTrailItem[] {
    if (!chain || chain.length === 0) return declared;
    const current = declared.at(-1);
    return [
        ...chain.map((entry, index) => ({
            label: chainEntryLabel(entry),
            href: entry.href,
            stepsBack: chain.length - index,
        })),
        ...(current ? [current] : []),
    ];
}
