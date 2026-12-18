import { Button, ButtonSizeProvider, VTooltip } from '@vertesia/ui/core';
import { useUITranslation } from '@vertesia/ui/i18n';
import { Info } from 'lucide-react';
import { Children, type ComponentType, isValidElement, type ReactElement, type ReactNode } from 'react';
import { PageBreadcrumbs } from './PageBreadcrumbs.js';
import { PageDescription } from './PageDescription.js';
import { PageMeta } from './PageMeta.js';
import { PageTitle } from './PageTitle.js';

interface PageHeaderProps {
    children: ReactNode;
    /** The page's action buttons, primary first. Aligned with the title, on the right. */
    actions?: ReactNode;
}

function isOfType(child: ReactNode, type: ComponentType<never>): boolean {
    return isValidElement(child) && child.type === type;
}

/**
 * The top of a page: keeps its natural height and stays in place while `PageBody` scrolls.
 *
 * Places its parts itself, whatever order the page writes them in:
 * - `PageBreadcrumbs` on the first line, full width;
 * - the title and the description on the left, `actions` on the right, centred on the title line
 *   (the 36px of `PageTitle`, editor included), not on the whole block, and all the same size;
 * - any `PageMeta` in a full-width row underneath.
 *
 * On a very short screen (the `shorter:` variant), the description gives way to an info button by the title, which
 * shows it in a tooltip.
 *
 * A light divider separates it from the body, between the page gutters like the tab rail (a margin,
 * not a padding), except above `PageTabs`, or a body that holds them (a detail page's main column): the
 * tab bar draws its own line, so the header drops its border (detected in CSS, no option to set).
 */
export function PageHeader({ children, actions }: PageHeaderProps) {
    const parts = Children.toArray(children);
    const breadcrumbs = parts.filter((child) => isOfType(child, PageBreadcrumbs));
    const meta = parts.filter((child) => isOfType(child, PageMeta));
    const titles = parts.filter((child) => isOfType(child, PageTitle));
    const description = parts.find((child) => isOfType(child, PageDescription)) as
        | ReactElement<{ children: ReactNode }>
        | undefined;
    const rest = parts.filter(
        (child) => !isOfType(child, PageBreadcrumbs) && !isOfType(child, PageMeta) && !isOfType(child, PageTitle),
    );

    return (
        <header
            data-slot="page-header"
            className="mx-4 shrink-0 border-b py-4 short:py-2.5 [&:has(~[data-slot=page-tabs])]:border-b-0 [&:has(~[data-slot=page-body]_[data-slot=page-tabs])]:border-b-0"
        >
            {breadcrumbs}
            <div className="flex items-start justify-between gap-4">
                <div className="min-w-0 flex-1">
                    {titles.length > 0 && (
                        <div className="flex min-w-0 items-center gap-1">
                            {titles}
                            {description && <DescriptionHint>{description.props.children}</DescriptionHint>}
                        </div>
                    )}
                    {rest}
                </div>
                {actions && (
                    // Centred on the 36px title line; the buttons are the library's large size (40px), unless one
                    // sets its own.
                    <div className="flex h-9 shrink-0 items-center gap-2">
                        <ButtonSizeProvider size="lg">{actions}</ButtonSizeProvider>
                    </div>
                )}
            </div>
            {meta}
        </header>
    );
}

/** The page description in a tooltip, by the title, while the screen is too short to show it underneath. */
function DescriptionHint({ children }: { children: ReactNode }) {
    const { t } = useUITranslation();
    return (
        <span className="hidden shrink-0 shorter:inline-flex">
            <VTooltip description={children} placement="bottom" asChild>
                {/* A short name: the description is the tooltip, a poor name for a button. */}
                <Button variant="ghost" size="icon" aria-label={t('layout.aboutThisPage')} className="size-7 p-0">
                    <Info className="size-4 text-muted" />
                </Button>
            </VTooltip>
        </span>
    );
}
