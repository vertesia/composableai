import { type CanChangeTab, cn, type Tab, Tabs, TabsBar, TabsPanel } from '@vertesia/ui/core';
import type { ReactNode } from 'react';

interface PageTabsProps {
    tabs: Tab[];
    defaultValue?: string;
    /** Keep the selected tab in the route (`/store/objects/:tab`); see `Tabs` in `@vertesia/ui`. */
    updatePath?: boolean;
    canChangeTab?: CanChangeTab;
    /**
     * Keep each tab mounted, hidden, once it has been shown, so coming back to it does not render and load it again:
     * for tabs that are costly to rebuild (a document viewer) or hold work in progress. Lists that should show fresh
     * data when their tab is opened again leave it off.
     */
    keepMounted?: boolean;
    /**
     * A column beside the tabs' content, under the tab bar, the same whatever the tab (an item's details on its
     * page). The bar's rail runs above both; the column owns its width, edge and scroll.
     */
    aside?: ReactNode;
}

/**
 * The tabs of a page, in place of `PageBody`: the tab bar stays under the page header, and the
 * selected tab fills the rest of the height and scrolls on its own. A tab whose content scrolls
 * itself (a list with its own toolbar) fills the height instead, as in `PageBody`.
 *
 * The bar's rail runs between the page gutters, from the first tab, and the active tab's underline
 * covers it. The page header drops its own border above it (`PageHeader`).
 *
 * With a single visible tab (the others not allowed), there is nothing to choose: no tab bar, the
 * tab's content is the page body, and the page header keeps its border. The URL still names the tab.
 *
 * An `aside` (an item's details) sits beside the tabs' content, under the rail, and stays as it is when the tab
 * changes.
 *
 * Tabs nested in a tab use `Tabs` from `@vertesia/ui`: their URL slot (hash or none) follows from
 * this one.
 */
export function PageTabs({ tabs, defaultValue, updatePath, canChangeTab, keepMounted, aside }: PageTabsProps) {
    const visibleCount = tabs.filter((tab) => tab.is_allowed !== false).length;
    const showBar = visibleCount > 1;
    const panels = <TabsPanel className="flex flex-col px-4" keepMounted={keepMounted} />;
    return (
        <div data-slot={showBar ? 'page-tabs' : 'page-body'} className="flex min-h-0 flex-col">
            <Tabs
                tabs={tabs}
                defaultValue={defaultValue}
                updatePath={updatePath}
                canChangeTab={canChangeTab}
                className="px-0"
            >
                {/* The rail starts at the first tab (a margin, not a padding, so it stops at the page gutter).
                    A tab's underline covers the rail instead of sitting above it: blue when active, a mid grey on
                    hover (the library's hover grey is the rail's own colour, so it would only thicken the rail). */}
                {showBar && (
                    <TabsBar
                        className={cn(
                            'mx-4 shrink-0 [&>[role=tab]]:-mb-px',
                            '[&>[role=tab]:not([data-state=active]):hover]:border-mixer-muted/50',
                            // No browser outline around the tab. The keyboard still sees where it is: a light
                            // grey surface on the focused tab (only for keyboard focus, not after a click).
                            '[&>[role=tab]]:rounded-t-sm [&>[role=tab]]:outline-none',
                            '[&>[role=tab]:focus-visible]:bg-mixer-muted/50',
                        )}
                    />
                )}
                {aside ? (
                    // The tab's content and the column side by side, each scrolling on its own.
                    <div data-slot="page-tabs-columns" className="flex min-h-0 flex-1">
                        <div className="flex min-w-0 flex-1 flex-col">{panels}</div>
                        {aside}
                    </div>
                ) : (
                    panels
                )}
            </Tabs>
        </div>
    );
}
