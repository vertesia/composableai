import { Breadcrumbs, VTooltip } from '@vertesia/ui/core';
import { useUITranslation } from '@vertesia/ui/i18n';
import { useNavigate } from '@vertesia/ui/router';
import clsx from 'clsx';
import { capitalize } from 'lodash-es';
import { ChevronRight, Info } from 'lucide-react';
import type { JSX, ReactElement, ReactNode } from 'react';

interface GenericPageNavHeaderProps {
    title?: string | JSX.Element;
    description?: string | JSX.Element;
    actions?: ReactNode | ReactNode[];
    breadcrumbs?: ReactElement<BreadcrumbElementProps>[];
    isCompact?: boolean;
    children?: ReactNode;
    className?: string;
    useDynamicBreadcrumbs?: boolean;
    /**
     * Parent page linked from the breadcrumbs when there is no history chain to walk (the user
     * landed on this URL directly). Give it as an absolute app path, including the module mount.
     */
    parentPath?: string;
    /** Label for {@link parentPath}; defaults to its last segment, title-cased. */
    parentLabel?: string;
    /**
     * The page's `h1` for screen readers, when it has no `title` and its last breadcrumb is a control rather than
     * the page's name (a scope switch, say). Without it, that last breadcrumb is marked up as the `h1`.
     */
    heading?: string;
}

interface BreadcrumbElementProps {
    href?: string;
    clearBreadcrumbs?: boolean;
    children?: ReactNode;
}

interface BreadcrumbHistoryEntry {
    title?: string;
    href: string;
}

// Matches MongoDB ObjectId (24 hex), UUID (36 chars with dashes), or any segment containing digits mixed with letters
const ID_SEGMENT_PATTERN =
    /^[a-f0-9]{24}$|^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$|^(?=.*\d)(?=.*[a-zA-Z])[a-zA-Z0-9_-]{8,}$/i;

function isIdSegment(segment: string): boolean {
    return ID_SEGMENT_PATTERN.test(segment);
}

export function GenericPageNavHeader({
    className,
    children,
    title,
    description,
    actions,
    breadcrumbs,
    useDynamicBreadcrumbs = true,
    parentPath,
    parentLabel,
    heading,
}: GenericPageNavHeaderProps) {
    const navigate = useNavigate();
    const { t } = useUITranslation();

    function formatTitle(title: string): string {
        return title
            .replace(/[-_]/g, ' ')
            .split(' ')
            .map((word) => capitalize(word))
            .join(' ');
    }

    const buildBreadcrumbLabel = (entry: BreadcrumbHistoryEntry): string => {
        if (entry?.title) {
            return entry.title;
        }

        const href = entry?.href || '';
        if (!href) return t('pdf.page');

        const cleanHref = href.split('#')[0].split('?')[0];
        const pathSegments: string[] = (cleanHref as string).split('/').filter((segment: string) => segment.length > 0);

        if (pathSegments.length >= 1) {
            return formatTitle(pathSegments[pathSegments.length - 1]);
        }

        return t('pdf.page');
    };

    // Build breadcrumb items from history chain and current breadcrumbs
    const buildBreadcrumbItems = (): Array<{ label: string | ReactNode; href?: string; onClick?: () => void }> => {
        const items: Array<{ label: string | ReactNode; href?: string; onClick?: () => void; clearHistory?: boolean }> =
            [];

        if (useDynamicBreadcrumbs && typeof window !== 'undefined') {
            const historyState = window.history.state as { historyChain?: BreadcrumbHistoryEntry[] } | null;
            const historyChain = historyState?.historyChain;

            if (Array.isArray(historyChain)) {
                // Use existing history chain
                historyChain.forEach((entry, index) => {
                    const stepsBack = historyChain.length - index;
                    items.push({
                        label: buildBreadcrumbLabel(entry),
                        href: entry.href,
                        onClick: () => navigate(entry.href, { stepsBack: stepsBack }),
                    });
                });
            } else if (parentPath) {
                // Caller knows where this page belongs; skip the URL inference below.
                items.push({
                    label: parentLabel ?? buildBreadcrumbLabel({ href: parentPath }),
                    href: parentPath,
                    onClick: () => navigate(parentPath, { isBasePathNested: false, replace: true }),
                });
            } else {
                // Infer parents from URL when navigating directly to a detail page
                const segments = window.location.pathname.split('/').filter((s) => s.length > 0);
                for (let i = 0; i < segments.length; i++) {
                    if (isIdSegment(segments[i])) {
                        const parentPath = `/${segments.slice(0, i).join('/')}`;
                        items.push({
                            label: formatTitle(segments[i - 1] || parentPath),
                            href: parentPath,
                            onClick: () => navigate(parentPath, { isBasePathNested: false }),
                        });
                    }
                }
            }
        }

        // Add current page breadcrumbs
        if (Array.isArray(breadcrumbs)) {
            breadcrumbs.forEach((breadcrumb) => {
                // Preserve the entire React element as label
                const label = breadcrumb.props?.children || breadcrumb;
                const href = breadcrumb.props?.href;

                items.push(
                    href
                        ? {
                              href,
                              label: label,
                              onClick: () => navigate(href, { replace: breadcrumb.props.clearBreadcrumbs }),
                          }
                        : {
                              label: label,
                          },
                );
            });
        }

        return items;
    };

    const breadcrumbItems = buildBreadcrumbItems();
    // The description tooltip trails the last element of the header: the breadcrumbs when there
    // are any, otherwise the title.
    const showDescriptionWithTitle = !!title && breadcrumbItems.length === 0;
    // The info button has a short name; the description is its tooltip. A long description is a poor name, and as
    // a name it would match lookups for the page's own buttons ("Create" in "Create embedded databases...").
    const descriptionIcon = (
        <>
            <Info className={clsx('size-4 text-muted', !showDescriptionWithTitle && 'ms-4')} />
            <span className="sr-only">{t('layout.aboutThisPage')}</span>
        </>
    );

    return (
        <div className={clsx('pb-0 ps-4 pe-2 py-2 flex flex-col', className)}>
            <div className="flex items-start gap-4">
                <div className="flex-1 min-w-0 flex place-content-between h-auto min-h-8 flex-col items-start justify-center">
                    {heading && !title && <h1 className="sr-only">{heading}</h1>}
                    <nav className="flex-1 flex justify-start text-sm">
                        {breadcrumbItems.length > 0 && (
                            <Breadcrumbs
                                path={breadcrumbItems}
                                separator={<ChevronRight className="size-3.5 cn-rtl-flip" />}
                                maxItems={4}
                                // Without a title or a heading, the current page's breadcrumb is the page heading.
                                currentAsHeading={!title && !heading}
                            />
                        )}
                        {description && !showDescriptionWithTitle && (
                            <VTooltip description={description}>{descriptionIcon}</VTooltip>
                        )}
                    </nav>
                    {title && (
                        <div className="flex gap-2 items-center min-w-0">
                            <h1 className="text-xl font-semibold wrap-break-word min-w-0">{title}</h1>
                            {description && showDescriptionWithTitle && (
                                <VTooltip description={description}>{descriptionIcon}</VTooltip>
                            )}
                        </div>
                    )}
                </div>
                {/* The actions keep their width while the title can give way, then wrap onto a new line. */}
                <div className="flex flex-wrap justify-end gap-2 items-center">{actions}</div>
            </div>
            {children && <div className="w-full flex items-center">{children}</div>}
        </div>
    );
}
