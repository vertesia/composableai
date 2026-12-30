import { useUITranslation } from '@vertesia/ui/i18n';
import { NavLink, useNavigate } from '@vertesia/ui/router';
import { ChevronRight, Home } from 'lucide-react';
import { Fragment, type ReactNode, useState } from 'react';
import { type BreadcrumbTrailItem, breadcrumbTrail, readHistoryChain } from './breadcrumbTrail.js';

export interface PageBreadcrumbItem {
    label: ReactNode;
    /** Where the item leads. Ignored on the last item, which is the current page. */
    href?: string;
}

interface PageBreadcrumbsProps {
    /**
     * The page's place in the hierarchy, after the project home, ending with the current page. Shown as it is on a
     * direct link; after navigation in the app, only its last item (the current page) follows the pages passed
     * through.
     */
    items: PageBreadcrumbItem[];
    /** Where the home icon leads: the app's home. The Studio dashboard by default. */
    homeHref?: string;
}

/** Beyond this many items (after home), the middle ones collapse into "…". */
const MAX_VISIBLE_ITEMS = 3;

type Crumb = { item: BreadcrumbTrailItem; index: number } | 'collapsed';

function visibleCrumbs(items: BreadcrumbTrailItem[], expanded: boolean): Crumb[] {
    const all = items.map((item, index) => ({ item, index }));
    if (expanded || items.length <= MAX_VISIBLE_ITEMS) return all;
    return [all[0], 'collapsed', ...all.slice(-(MAX_VISIBLE_ITEMS - 1))];
}

/**
 * Where the page sits in the app, shown on every page above the `PageTitle` so the title is always
 * at the same height. Dynamic, as the platform's breadcrumbs: the pages the user went through to reach this
 * one (Collection → Object, Agent → Prompt), each named by its title, then the current page; a click on one goes
 * back to it. On a direct link, with no pages passed through, the hierarchy the page declares (`items`).
 *
 * Always starts with the app's home (`homeHref`, the dashboard). The last item is the current page: not a
 * link, marked `aria-current="page"`. One line, where long items are truncated; on a narrow screen the trail wraps
 * instead, so that no name is cut. In a deep trail the middle items collapse into a "…" button that shows them.
 */
export function PageBreadcrumbs({ items: declared, homeHref = '/studio/dashboard' }: PageBreadcrumbsProps) {
    const { t } = useUITranslation();
    const navigate = useNavigate();
    const [expanded, setExpanded] = useState(false);
    // Read on each render: the page renders again on every navigation, which changes the chain.
    const items = breadcrumbTrail(
        typeof window === 'undefined' ? undefined : readHistoryChain(window.history.state),
        declared,
    );

    return (
        <nav aria-label={t('layout.breadcrumb')} className="mb-1 min-w-0">
            <ol className="flex min-w-0 flex-wrap items-center gap-x-1.5 text-[10px] leading-5 uppercase text-mixer-muted/15 sm:flex-nowrap sm:whitespace-nowrap">
                <li className="flex shrink-0">
                    <NavLink href={homeHref} topLevelNav className="flex hover:text-foreground">
                        <Home className="size-3.5" aria-label={t('layout.home')} role="img" />
                    </NavLink>
                </li>
                {visibleCrumbs(items, expanded).map((crumb) => (
                    <Fragment key={crumb === 'collapsed' ? 'collapsed' : crumb.index}>
                        <li aria-hidden className="flex shrink-0">
                            <ChevronRight className="size-3.5 cn-rtl-flip" />
                        </li>
                        {crumb === 'collapsed' ? (
                            <li className="flex shrink-0">
                                <button
                                    type="button"
                                    onClick={() => setExpanded(true)}
                                    aria-label={t('layout.showFullPath')}
                                    className="cursor-pointer hover:text-foreground"
                                >
                                    …
                                </button>
                            </li>
                        ) : (
                            <li className="min-w-0 wrap-anywhere sm:truncate">
                                {crumb.index === items.length - 1 || !crumb.item.href ? (
                                    <span aria-current={crumb.index === items.length - 1 ? 'page' : undefined}>
                                        {crumb.item.label}
                                    </span>
                                ) : crumb.item.stepsBack ? (
                                    // A page passed through: back to it, the chain shortened as the Back button
                                    // would. Its href (a full app path) still opens it in a new tab.
                                    <a
                                        href={crumb.item.href}
                                        className="hover:text-foreground"
                                        onClick={(event) => {
                                            if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0)
                                                return;
                                            event.preventDefault();
                                            navigate(crumb.item.href ?? '/', { stepsBack: crumb.item.stepsBack });
                                        }}
                                    >
                                        {crumb.item.label}
                                    </a>
                                ) : (
                                    <NavLink href={crumb.item.href} className="hover:text-foreground">
                                        {crumb.item.label}
                                    </NavLink>
                                )}
                            </li>
                        )}
                    </Fragment>
                ))}
            </ol>
        </nav>
    );
}
