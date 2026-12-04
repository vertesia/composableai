import { useUITranslation } from '@vertesia/ui/i18n';
import { NavLink } from '@vertesia/ui/router';
import { ChevronRight, Home } from 'lucide-react';
import { Fragment, type ReactNode, useState } from 'react';

export interface PageBreadcrumbItem {
    label: ReactNode;
    /** Where the item leads. Ignored on the last item, which is the current page. */
    href?: string;
}

interface PageBreadcrumbsProps {
    /** The page's place in the hierarchy, after the project home, ending with the current page. */
    items: PageBreadcrumbItem[];
    /** Where the home icon leads: the app's home. The Studio dashboard by default. */
    homeHref?: string;
}

/** Beyond this many items (after home), the middle ones collapse into "…". */
const MAX_VISIBLE_ITEMS = 3;

type Crumb = { item: PageBreadcrumbItem; index: number } | 'collapsed';

function visibleCrumbs(items: PageBreadcrumbItem[], expanded: boolean): Crumb[] {
    const all = items.map((item, index) => ({ item, index }));
    if (expanded || items.length <= MAX_VISIBLE_ITEMS) return all;
    return [all[0], 'collapsed', ...all.slice(-(MAX_VISIBLE_ITEMS - 1))];
}

/**
 * Where the page sits in the app, shown on every page above the `PageTitle` so the title is always
 * at the same height. Built from the hierarchy the page declares, never from the browsing history.
 *
 * Always starts with the app's home (`homeHref`, the dashboard). The last item is the current page: not a
 * link, marked `aria-current="page"`. Always one line: long items are truncated, and in a deep
 * hierarchy the middle items collapse into a "…" button that shows them.
 */
export function PageBreadcrumbs({ items, homeHref = '/studio/dashboard' }: PageBreadcrumbsProps) {
    const { t } = useUITranslation();
    const [expanded, setExpanded] = useState(false);

    return (
        <nav aria-label={t('layout.breadcrumb')} className="mb-1 min-w-0">
            <ol className="flex min-w-0 items-center gap-1.5 whitespace-nowrap text-[10px] leading-5 uppercase text-mixer-muted/15">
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
                            <li className="min-w-0 truncate">
                                {crumb.index === items.length - 1 || !crumb.item.href ? (
                                    <span aria-current={crumb.index === items.length - 1 ? 'page' : undefined}>
                                        {crumb.item.label}
                                    </span>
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
