import { AppLayout } from '@vertesia/ui/layout';
import { NestedNavigationContext, Path, useRouterContext } from '@vertesia/ui/router';
import { PluginSidebar } from './PluginSidebar';
import { PluginTopNav } from './PluginTopNav';

interface PluginLayoutProps {
    children: React.ReactNode;
}

export function PluginLayout({ children }: PluginLayoutProps) {
    const sidebarBg = 'bg-sidebar text-sidebar-foreground border-e border-sidebar-border w-full';
    const { matchedRoutePath } = useRouterContext();
    // Keep plugins generated with this template compatible with older @vertesia/ui bundles.
    const basePath = Path.withMountBasename?.(matchedRoutePath) ?? matchedRoutePath;

    return (
        <AppLayout
            // AppLayout fills the window and hides the overflow of the column that holds the pages, so the page
            // area (its `main`) is what scrolls: otherwise a page taller than the window is cut off. It is the one
            // scroll owner; the top bar and the sidebar stay put. A page that fills it (`h-full` with its own
            // scrolling region) never overflows it, so it never gets a second scrollbar.
            className="overflow-x-hidden overflow-y-auto"
            sidebar={
                <NestedNavigationContext basePath={basePath}>
                    <PluginSidebar basePath={basePath} />
                </NestedNavigationContext>
            }
            sidebarClassName={sidebarBg}
            mainNav={<PluginTopNav />}
        >
            {children}
        </AppLayout>
    );
}
