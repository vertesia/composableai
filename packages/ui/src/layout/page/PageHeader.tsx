import { ButtonSizeProvider } from '@vertesia/ui/core';
import { Children, type ComponentType, isValidElement, type ReactNode } from 'react';
import { PageBreadcrumbs } from './PageBreadcrumbs.js';
import { PageMeta } from './PageMeta.js';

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
 * A light divider separates it from the body, between the page gutters like the tab rail (a margin,
 * not a padding), except above `PageTabs`, or a body that holds them (a detail page's main column): the
 * tab bar draws its own line, so the header drops its border (detected in CSS, no option to set).
 */
export function PageHeader({ children, actions }: PageHeaderProps) {
    const parts = Children.toArray(children);
    const breadcrumbs = parts.filter((child) => isOfType(child, PageBreadcrumbs));
    const meta = parts.filter((child) => isOfType(child, PageMeta));
    const main = parts.filter((child) => !isOfType(child, PageBreadcrumbs) && !isOfType(child, PageMeta));

    return (
        <header
            data-slot="page-header"
            className="mx-4 shrink-0 border-b py-4 short:py-2.5 [&:has(~[data-slot=page-tabs])]:border-b-0 [&:has(~[data-slot=page-body]_[data-slot=page-tabs])]:border-b-0"
        >
            {breadcrumbs}
            <div className="flex items-start justify-between gap-4">
                <div className="min-w-0 flex-1">{main}</div>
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
