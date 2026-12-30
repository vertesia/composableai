import * as TabsPrimitive from '@radix-ui/react-tabs';
import { useUITranslation } from '@vertesia/ui/i18n';
import { ChevronDownIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import * as React from 'react';

import { cn } from '../libs/utils';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from './dropdown';
import { SelectBox } from './selectBox';
import { TabLinksContext } from './tabsLinkScope';
import { buildTabPath, readTabFromRoute, TabsRouteContext } from './tabsRoute';

export interface Tab {
    name: string;
    current?: boolean;
    /**
     * URL of the tab, for opening it in a new browser tab. Needed only when the page controls the tab (`current`)
     * and keeps it in the URL itself; otherwise `Tabs` derives it, and its URL wins. In plain hash mode a click
     * also pushes it. New pages keep their tab in the path with `updatePath` instead.
     */
    href?: string;
    label: ReactNode;
    content: ReactNode;
    disabled?: boolean;
    is_allowed?: boolean;
}

/**
 * Guard consulted before switching to another tab. Return `false` to cancel the switch — the active
 * tab, the URL hash and the browser history are all left untouched, so the guard can hold the user
 * on a tab that has unsaved changes while a confirmation is shown.
 *
 * It is only called when the target tab differs from the active one, but it may be called more than
 * once for a single attempted switch (a click reaches both the trigger and the Radix root), so any
 * side effect it performs must be idempotent.
 */
export type CanChangeTab = (nextTab: string, currentTab?: string) => boolean;

/**
 * Where a `Tabs` keeps its selected tab:
 * - `path`: the route parameter (`updatePath`);
 * - `hash`: the URL hash, one history entry per switch (the historical default);
 * - `hash-replace`: the URL hash without a history entry (tabs directly inside an `updatePath` tab);
 * - `none`: component state only (`updateHash={false}`, or tabs two levels below an `updatePath` tab).
 */
type TabsUrlMode = 'path' | 'hash' | 'hash-replace' | 'none';

const TabsContext = React.createContext<{
    orientation?: 'horizontal' | 'vertical';
    size?: number;
    tabs?: Tab[];
    current?: string;
    setTab?: (name: string) => void;
    responsive?: boolean;
    variant?: 'tabs' | 'pills';
    /** Whether `TabsBar` pushes a tab's legacy `href` (plain hash mode, tab not controlled by the page). */
    writeHref?: boolean;
    canChangeTab?: CanChangeTab;
    /**
     * URL a tab opens in a new browser tab: the path or hash its selection writes. Undefined when the selection
     * is not in the URL (controlled by the page, or kept in component state), so the tab stays a plain button.
     */
    getTabHref?: (name: string) => string | undefined;
    /**
     * Whether the tabs may be links at all: not in a modal or side panel, and not nested in a `Tabs` that keeps
     * its own tab out of the path, since a URL naming only this level's tab would open the level above on its
     * default tab.
     */
    linkable?: boolean;
    /** URL slot of this `Tabs` by position, which decides the slot of the `Tabs` nested inside it. */
    urlLevel?: 'path' | 'hash' | 'none';
    /** Whether an ancestor `Tabs` (or this one) uses `updatePath`. */
    underPath?: boolean;
}>({
    size: undefined,
    tabs: undefined,
    current: undefined,
    setTab: undefined,
    responsive: false,
    variant: 'tabs',
    writeHref: false,
});

interface TabsProps {
    orientation?: 'horizontal' | 'vertical';
    current?: string | (() => string);
    tabs: Tab[];
    defaultValue?: string;
    className?: string;
    fullWidth?: boolean;
    fullHeight?: boolean;
    children?: React.ReactNode;
    onTabChange?: (tabName: string) => void;
    responsive?: boolean;
    variant?: 'tabs' | 'pills';
    /**
     * `false` keeps the selected tab out of the URL. Not needed inside an `updatePath` tab: nested tabs
     * already pick the hash (directly inside) or no URL (deeper) by themselves.
     */
    updateHash?: boolean;
    /**
     * Keep the selected tab in the route parameter `pathParam` (route `/settings/projects/:tab` →
     * `/settings/projects/keys`). When the level already holds an id parameter (`/store/agents/:agentRunnerId`),
     * declare one literal route per tab instead (`/store/agents/configuration`): without a `pathParam` in the
     * route, the tab is the last path segment when it names a tab.
     *
     * Switching replaces that path segment, keeps the query string and clears the hash. It adds a history entry
     * (Back returns to the previous tab) but no breadcrumb (the breadcrumbs lead to other pages). A missing,
     * unknown or not-allowed tab is replaced, without a new history entry, by the tab an old `#tab` link names, else
     * the default one. Tabs directly inside keep their tab in the hash, and tabs deeper than that keep it in
     * component state.
     *
     * Needs a router; without one it falls back to the hash.
     */
    updatePath?: boolean;
    /** Route parameter read and written by `updatePath`. Defaults to `tab`. */
    pathParam?: string;
    canChangeTab?: CanChangeTab;
}

/**
 * The URL of a tab's `href` as the browser should load it. A bare `#tab` is taken against the current page: a link
 * or `pushState` would resolve it against the `<base href>` of an app served under a mount, not the page.
 */
function resolveTabHref(href: string) {
    return href.startsWith('#') ? `${window.location.pathname}${window.location.search}${href}` : href;
}

/** Whether `url` is the page already shown, compared as the browser parses it (so `#mes réglages` matches `#mes%20r…`). */
function isCurrentUrl(url: string) {
    return new URL(url, window.location.href).href === window.location.href;
}

/** Pushes `url` unless it is already the current URL, keeping the history state (breadcrumbs). */
function pushTabUrl(url: string) {
    if (!isCurrentUrl(url)) window.history.pushState(window.history.state, '', url);
}

function readHashTab(visibleTabs: Tab[]) {
    const hash = window.location.hash;
    const hashTab = hash ? hash.substring(1) : undefined;
    return hashTab && visibleTabs.some((tab) => tab.name === hashTab) ? hashTab : undefined;
}

let warnedMissingRouter = false;

const Tabs = ({
    orientation = 'horizontal',
    tabs,
    defaultValue,
    current,
    className,
    fullWidth,
    fullHeight,
    children,
    onTabChange,
    responsive = false,
    variant = 'tabs',
    updateHash,
    updatePath = false,
    pathParam = 'tab',
    canChangeTab,
}: TabsProps) => {
    const parent = React.useContext(TabsContext);
    const route = React.useContext(TabsRouteContext);
    const linksAllowed = React.useContext(TabLinksContext);
    // `parent.tabs` is only set inside another `Tabs`. Below an `updatePath` one, every level the URL holds is
    // restored from it; below any other, the level above restores only its own tab.
    const linkable = linksAllowed && (!parent.tabs || !!parent.underPath);

    // Filter tabs based on is_allowed (undefined or true means visible)
    const visibleTabs = React.useMemo(
        () => tabs.filter((tab) => tab.is_allowed === undefined || tab.is_allowed === true),
        [tabs],
    );
    const fallbackTab =
        defaultValue && visibleTabs.some((tab) => tab.name === defaultValue) ? defaultValue : visibleTabs[0]?.name;

    // The slot this Tabs takes by position. Counting only starts below an `updatePath` Tabs, so pages that
    // don't use it keep the historical "every level writes the hash" behaviour.
    const urlLevel: 'path' | 'hash' | 'none' = updatePath
        ? 'path'
        : parent.underPath
          ? parent.urlLevel === 'path'
              ? 'hash'
              : 'none'
          : 'hash';
    const underPath = updatePath || !!parent.underPath;

    if (updatePath && !route && !warnedMissingRouter) {
        warnedMissingRouter = true;
        console.warn('Tabs: updatePath needs a RouterProvider; falling back to the URL hash');
    }

    let mode: TabsUrlMode;
    if (updateHash === false) {
        mode = 'none';
    } else if (urlLevel === 'path') {
        mode = route ? 'path' : 'hash';
    } else if (urlLevel === 'hash') {
        mode = parent.underPath ? 'hash-replace' : 'hash';
    } else {
        mode = 'none';
    }
    // `updateHash={false}` has always still read the hash on load; only positional `none` ignores it, so a
    // deep tab never picks up the hash that belongs to the level above it.
    const readsHash = mode === 'hash' || mode === 'hash-replace' || updateHash === false;

    const tabNames = React.useMemo(() => tabs.map((tab) => tab.name), [tabs]);
    const pathTab = mode === 'path' && route ? readTabFromRoute(route, pathParam, tabNames) : undefined;
    const pathTabIsValid = !!pathTab && visibleTabs.some((tab) => tab.name === pathTab);
    // A path that names no tab, but a hash that does, is an old `#tab` link: it opens that tab.
    const legacyHashTab = mode === 'path' && !pathTab ? readHashTab(visibleTabs) : undefined;
    const landingTab = legacyHashTab ?? fallbackTab;

    // Initialize value
    const [value, setValue] = React.useState(() => {
        // First check if current is provided
        const currentValue = typeof current === 'function' ? current() : current;
        if (currentValue) {
            return currentValue;
        }
        if (mode === 'path') {
            return pathTabIsValid ? pathTab : landingTab;
        }
        // Fall back to default or first visible tab
        return (readsHash ? readHashTab(visibleTabs) : undefined) || defaultValue || visibleTabs[0]?.name;
    });
    // Read synchronously by the change handler: a single click can reach it twice (Radix root and trigger)
    // before React re-renders, and the second call must not navigate again.
    const valueRef = React.useRef(value);
    valueRef.current = value;

    // Update when current prop changes (but don't create a loop)
    React.useEffect(() => {
        const currentValue = typeof current === 'function' ? current() : current;
        if (currentValue && currentValue !== value) {
            setValue(currentValue);
        }
    }, [current, value]);

    // Path mode: follow the route parameter (Back/Forward, links), and replace a missing, unknown or
    // not-allowed tab with the default one (or the tab an old `#tab` link names) without adding a history
    // entry. The hash is dropped: it named the tab, not a nested one.
    React.useEffect(() => {
        if (current || mode !== 'path' || !route) return;
        if (pathTabIsValid) {
            setValue(pathTab);
        } else if (landingTab) {
            setValue(landingTab);
            route.navigate(`${buildTabPath(route, pathParam, landingTab, tabNames)}${window.location.search}`, {
                replace: true,
                keepHistoryChain: true,
            });
        }
    }, [current, mode, route, pathTab, pathTabIsValid, landingTab, pathParam, tabNames]);

    // Listen to hash changes only when there's no current prop being controlled externally
    React.useEffect(() => {
        if (current || !readsHash) return; // Skip hash handling if controlled by parent

        const handleHashChange = () => {
            const hash = window.location.hash;
            const currentTab = hash ? hash.substring(1) : undefined;

            // Only update if the tab exists in visible tabs
            if (currentTab && visibleTabs.some((tab) => tab.name === currentTab)) {
                setValue(currentTab);
            } else if (!hash && defaultValue) {
                // If no hash, fall back to default
                setValue(defaultValue);
            }
        };

        // Check initial hash
        handleHashChange();

        window.addEventListener('hashchange', handleHashChange);
        return () => window.removeEventListener('hashchange', handleHashChange);
    }, [current, readsHash, visibleTabs, defaultValue]);

    const handleValueChange = React.useCallback(
        (newValue: string) => {
            const previous = valueRef.current;
            // Bail before touching the value or the history so a cancelled switch is a no-op.
            if (newValue !== previous && canChangeTab && !canChangeTab(newValue, previous)) return;

            // One click reaches this up to three times (Radix's focus and mousedown handlers, then the bar's click).
            // Selecting the tab already shown changes nothing and must not reach `onTabChange` again: a page that
            // writes the URL there would add a history entry each time. Plain hash mode only puts its hash back if
            // something else replaced it.
            if (newValue === previous) {
                if (mode === 'hash' && !current) {
                    pushTabUrl(`${window.location.pathname + window.location.search}#${newValue}`);
                }
                return;
            }

            valueRef.current = newValue;
            setValue(newValue);

            // Write the URL unless the parent controls the tab.
            if (!current) {
                if (mode === 'path' && route) {
                    // Dropping the hash resets the tabs nested in the new tab to their default. A tab switch is not
                    // a page change: Back returns to the previous tab, and the breadcrumbs stay as they are.
                    route.navigate(`${buildTabPath(route, pathParam, newValue, tabNames)}${window.location.search}`, {
                        keepHistoryChain: true,
                    });
                } else if (mode === 'hash' || mode === 'hash-replace') {
                    // Preserve existing history state when changing hash
                    const currentState = window.history.state;
                    const newUrl = `${window.location.pathname + window.location.search}#${newValue}`;
                    if (mode === 'hash') {
                        pushTabUrl(newUrl);
                    } else {
                        window.history.replaceState(currentState, '', newUrl);
                    }
                }
            }

            if (onTabChange) {
                onTabChange(newValue);
            }
        },
        [current, onTabChange, mode, route, pathParam, canChangeTab, tabNames],
    );

    const setTab = React.useCallback(
        (tabName: string) => {
            handleValueChange(tabName);
        },
        [handleValueChange],
    );

    // Read from `window.location` when called: the bar refreshes a link's href before it is followed, so a query
    // string changed since the last render is kept.
    const getTabHref = React.useCallback(
        (name: string) => {
            if (current) return undefined;
            if (mode === 'path') {
                return route?.resolveHref?.(
                    `${buildTabPath(route, pathParam, name, tabNames)}${window.location.search}`,
                );
            }
            if (mode === 'hash' || mode === 'hash-replace') {
                return `${window.location.pathname}${window.location.search}#${name}`;
            }
            return undefined;
        },
        [current, mode, route, pathParam, tabNames],
    );

    return (
        <TabsContext.Provider
            value={{
                orientation,
                tabs: visibleTabs,
                size: fullWidth ? visibleTabs.length : 0,
                current: value,
                setTab,
                responsive: responsive,
                variant,
                writeHref: mode === 'hash' && !current,
                canChangeTab,
                getTabHref,
                linkable,
                urlLevel,
                underPath,
            }}
        >
            <TabsPrimitive.Root
                orientation={orientation}
                defaultValue={value || visibleTabs[0]?.name}
                value={value}
                onValueChange={handleValueChange}
                className={cn('flex-1 flex flex-col min-h-0 px-2', fullHeight && 'h-full', className)}
            >
                {children}
            </TabsPrimitive.Root>
        </TabsContext.Provider>
    );
};

interface TabsBarProps {
    className?: string;
    sticky?: boolean;
    direction?: 'vertical' | 'horizontal';
    /**
     * Collapse the tabs that don't fit into a trailing "More" dropdown instead of letting the row
     * scroll or wrap. Horizontal bars only; it replaces the `responsive` select, since the row
     * already fits any width.
     */
    overflow?: boolean;
}

const TabsBar = ({ className, sticky, direction, overflow }: TabsBarProps) => {
    const { t } = useUITranslation();
    const {
        tabs,
        size,
        current,
        setTab,
        responsive,
        variant,
        writeHref,
        canChangeTab,
        getTabHref,
        linkable,
        orientation,
    } = React.useContext(TabsContext);
    const barDirection = direction ?? orientation ?? 'horizontal';

    const fullWidth = size !== 0;

    const handleTabChange = React.useCallback(
        (tabName: string) => {
            if (!tabs || !setTab) return;
            // Consulted here too: this path pushes the tab href before `setTab` reaches the guard in
            // `Tabs`, so a cancelled switch would otherwise leave the URL pointing at the other tab.
            if (tabName !== current && canChangeTab && !canChangeTab(tabName, current)) return;

            const tab = tabs.find((t) => t.name === tabName);

            // Only the plain hash mode honours the legacy `href`: the other modes derive the URL themselves,
            // and a page that controls the tab or opted out of the URL must not have it rewritten.
            if (tab?.href && writeHref) {
                // Radix's mousedown has usually written the same URL already.
                pushTabUrl(resolveTabHref(tab.href));
            }

            setTab(tabName);
        },
        [tabs, setTab, writeHref, canChangeTab, current],
    );

    const tabHref = React.useCallback(
        (tab: Tab) => {
            if (tab.disabled || !linkable) return undefined;
            // In plain hash mode a declared `href` is what a click pushes, so the link names it. Elsewhere the URL
            // `Tabs` derives wins, and a declared `href` only serves a page that controls the tab and keeps it in the
            // URL itself.
            if (tab.href && writeHref) return resolveTabHref(tab.href);
            return getTabHref?.(tab.name) ?? (tab.href ? resolveTabHref(tab.href) : undefined);
        },
        [linkable, writeHref, getTabHref],
    );

    if (!tabs || !setTab) {
        console.warn('TabsBar: No tabs provided or setTab not available');
        return null;
    }

    if (overflow && barDirection === 'horizontal') {
        return (
            <OverflowTabsList
                tabs={tabs}
                current={current ?? ''}
                onTabChange={handleTabChange}
                getHref={tabHref}
                variant={variant}
                className={cn(sticky && 'sticky top-0 bg-background z-10', className)}
            />
        );
    }

    return (
        <>
            {responsive && (
                <div className="px-2 block lg:hidden">
                    <SelectBox
                        label={t('layout.tab')}
                        className={cn(sticky && 'sticky top-0 bg-background z-10', className)}
                        options={tabs}
                        optionLabel={(tab: Tab) => (typeof tab.label === 'string' ? tab.label : String(tab.label))}
                        value={tabs.find((tab) => tab.name === current)}
                        onChange={(tab: Tab) => {
                            handleTabChange(tab.name);
                        }}
                    />
                </div>
            )}
            <TabsList
                size={size}
                variant={variant}
                className={cn(
                    fullWidth ? 'w-full' : '',
                    sticky && 'sticky top-0 bg-background z-10',
                    // TabsList's `border-b -mb-px` is the rail under a ROW of tabs. In vertical
                    // mode it renders as a stray line beneath the column, so drop it here only.
                    barDirection === 'vertical' ? 'flex-col items-start border-b-0 mb-0' : 'flex-row',
                    responsive ? 'hidden lg:flex' : '',
                    className,
                )}
            >
                {tabs.map((tab) => (
                    <TabsTrigger
                        className={cn(barDirection === 'vertical' ? 'w-full text-start' : '')}
                        key={tab.name}
                        value={tab.name}
                        disabled={tab.disabled}
                        href={tabHref(tab)}
                        variant={variant}
                        onClick={() => handleTabChange(tab.name)}
                        onPointerEnter={(event) => refreshTabHref(event, tabHref(tab))}
                        onFocus={(event) => refreshTabHref(event, tabHref(tab))}
                    >
                        {tab.label}
                    </TabsTrigger>
                ))}
            </TabsList>
        </>
    );
};

/** Gap between tab items, in px — must match the `gap-1` used by the rendered rows. */
export const OVERFLOW_TAB_GAP_PX = 4;

export type OverflowTabsVariant = 'tabs' | 'pills';

export interface OverflowTabsLayout<T> {
    /** Attach to the element whose width bounds the row; its `clientWidth` is what tabs are fitted into. */
    containerRef: React.RefObject<HTMLDivElement | null>;
    /** Ref callback for the i-th item of the hidden measurement row. */
    setItemRef: (index: number) => (el: HTMLElement | null) => void;
    /** Ref callback for the "More" button of the hidden measurement row. */
    setMoreRef: (el: HTMLElement | null) => void;
    /** Items that fit; when the active item overflowed it is promoted into the last slot. */
    visible: T[];
    /** Items that did not fit and belong in the "More" menu. */
    overflow: T[];
    /** Whether the active item ended up in `overflow` (used to highlight the "More" trigger). */
    activeInOverflow: boolean;
}

/**
 * Splits `items` into a visible row and an overflow list, measured from a hidden row that renders
 * every item at its natural width (see `TabsBar overflow` for the expected markup). The active
 * item is promoted into the last visible slot when it would otherwise be hidden in the menu.
 *
 * Callers own the rendering, so the hidden row must use the same classes and content as the visible
 * one — otherwise the measured widths don't describe what is actually laid out.
 */
export function useOverflowTabs<T>(
    items: T[],
    isActive: (item: T) => boolean,
    gap = OVERFLOW_TAB_GAP_PX,
): OverflowTabsLayout<T> {
    const containerRef = React.useRef<HTMLDivElement | null>(null);
    const itemRefs = React.useRef<Array<HTMLElement | null>>([]);
    const moreRef = React.useRef<HTMLElement | null>(null);
    // `count` leading items are shown. When `promote` is set, the active item is pulled
    // into the last slot (before More) and `count` counts the items shown before it.
    const [layout, setLayout] = React.useState<{ count: number; promote: boolean }>({
        count: items.length,
        promote: false,
    });

    const recompute = () => {
        const container = containerRef.current;
        if (!container) return;
        // Fit into the content box: `clientWidth` includes the container's own padding.
        const style = getComputedStyle(container);
        const containerWidth =
            container.clientWidth -
            (parseFloat(style.paddingInlineStart) || 0) -
            (parseFloat(style.paddingInlineEnd) || 0);
        const widths = items.map((_, i) => itemRefs.current[i]?.offsetWidth ?? 0);
        const totalAll = widths.reduce((sum, w) => sum + w, 0) + gap * Math.max(0, items.length - 1);

        // How many items (in order, optionally skipping one) fit within `available`.
        const fitCount = (available: number, skipIndex: number) => {
            let used = 0;
            let fitted = 0;
            for (let i = 0; i < items.length; i++) {
                if (i === skipIndex) continue;
                const cand = used + (fitted > 0 ? gap : 0) + widths[i];
                if (cand > available) break;
                used = cand;
                fitted += 1;
            }
            return fitted;
        };

        let next: { count: number; promote: boolean };
        if (totalAll <= containerWidth) {
            next = { count: items.length, promote: false };
        } else {
            const moreWidth = moreRef.current?.offsetWidth ?? 0;
            const naturalCount = Math.max(1, fitCount(containerWidth - moreWidth - gap, -1));
            const activeIndex = items.findIndex(isActive);
            if (activeIndex < 0 || activeIndex < naturalCount) {
                next = { count: naturalCount, promote: false };
            } else {
                // Active item overflowed: reserve its slot at the end, fit leading items before it.
                const leadAvailable = containerWidth - moreWidth - widths[activeIndex] - gap * 2;
                next = { count: fitCount(leadAvailable, activeIndex), promote: true };
            }
        }
        setLayout((prev) => (prev.count === next.count && prev.promote === next.promote ? prev : next));
    };

    // Re-measure after every render (item/label changes) and on container resize.
    const recomputeRef = React.useRef(recompute);
    recomputeRef.current = recompute;
    React.useLayoutEffect(() => {
        recomputeRef.current();
    });
    React.useEffect(() => {
        const container = containerRef.current;
        if (!container || typeof ResizeObserver === 'undefined') return;
        const observer = new ResizeObserver(() => recomputeRef.current());
        observer.observe(container);
        return () => observer.disconnect();
    }, []);

    const activeIndex = items.findIndex(isActive);
    let visible: T[];
    let overflow: T[];
    if (layout.promote && activeIndex >= 0) {
        // Pull the active item into the last visible slot; the item it displaces overflows.
        const others = items.filter((_, i) => i !== activeIndex);
        visible = [...others.slice(0, layout.count), items[activeIndex]];
        overflow = others.slice(layout.count);
    } else {
        visible = items.slice(0, layout.count);
        overflow = items.slice(layout.count);
    }

    return {
        containerRef,
        setItemRef: (index: number) => (el: HTMLElement | null) => {
            itemRefs.current[index] = el;
        },
        setMoreRef: (el: HTMLElement | null) => {
            moreRef.current = el;
        },
        visible,
        overflow,
        activeInOverflow: overflow.some(isActive),
    };
}

export interface OverflowMoreMenuProps {
    label: ReactNode;
    /** Classes for the trigger button — pass the same tab-item classes the row uses. */
    triggerClassName?: string;
    /** Icon after the label; the hidden measurement row must render the same one. */
    icon?: ReactNode;
    /**
     * The menu entries, normally `DropdownMenuItem`s rendered by the caller. As a function it gets `close`, for an
     * entry that handles its own click and so stops Radix from closing the menu.
     */
    children: ReactNode | ((close: () => void) => ReactNode);
}

/** Trailing "More" dropdown of overflowed tabs; opens on hover, click, or keyboard. */
export function OverflowMoreMenu({ label, triggerClassName, icon, children }: OverflowMoreMenuProps) {
    const [open, setOpen] = React.useState(false);
    const closeTimer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
    const openedByHover = React.useRef(false);

    const cancelClose = () => {
        if (closeTimer.current) {
            clearTimeout(closeTimer.current);
            closeTimer.current = null;
        }
    };
    const openOnHover = () => {
        cancelClose();
        openedByHover.current = true;
        setOpen(true);
    };
    // Delay the close so the pointer can travel across the gap onto the menu.
    const closeAfterDelay = () => {
        cancelClose();
        closeTimer.current = setTimeout(() => setOpen(false), 150);
    };

    // Clear any pending close timer on unmount.
    React.useEffect(() => () => clearTimeout(closeTimer.current ?? undefined), []);

    return (
        // Non-modal: a modal menu sets body `pointer-events: none` while open, which makes
        // the hover open/close flap. It still closes on outside-click / Escape.
        <DropdownMenu
            modal={false}
            open={open}
            onOpenChange={(next) => {
                // Fired by click / keyboard / dismiss (not by hover); keep our state in sync.
                cancelClose();
                if (next) openedByHover.current = false;
                setOpen(next);
            }}
        >
            <DropdownMenuTrigger asChild>
                {/* Tab-bar primitive: raw button is the menu trigger (asChild). */}
                <button
                    type="button"
                    onMouseEnter={openOnHover}
                    onMouseLeave={closeAfterDelay}
                    className={triggerClassName}
                >
                    {label}
                    {icon ?? <ChevronDownIcon className="ms-1 size-4" />}
                </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent
                align="end"
                className="w-max"
                onMouseEnter={cancelClose}
                onMouseLeave={closeAfterDelay}
                onCloseAutoFocus={(e) => {
                    // Keep hover-opens from returning the focus ring to the trigger.
                    if (openedByHover.current) e.preventDefault();
                }}
            >
                {typeof children === 'function' ? children(() => setOpen(false)) : children}
            </DropdownMenuContent>
        </DropdownMenu>
    );
}

/** Overflow-row tab styling, matching the corresponding `TabsTrigger` variants. */
const OVERFLOW_VARIANT_CLASSES: Record<
    OverflowTabsVariant,
    { base: string; active: string; inactive: string; icon: string }
> = {
    tabs: {
        base: 'flex items-center border-b-2 px-2 py-1.5 text-sm font-medium whitespace-nowrap cursor-pointer shrink-0',
        inactive: 'border-transparent text-muted hover:border-border hover:text-foreground',
        active: 'border-primary text-info',
        icon: 'ms-1 size-4',
    },
    pills: {
        base: 'flex items-center rounded-md px-2 py-1 text-xs font-medium whitespace-nowrap cursor-pointer shrink-0',
        inactive: 'text-muted hover:bg-muted/60',
        active: 'bg-muted text-foreground',
        icon: 'ms-0.5 size-3.5',
    },
};

interface OverflowTabsListProps {
    tabs: Tab[];
    current: string;
    onTabChange: (name: string) => void;
    /** URL of a tab's link (see `TabsBar`); undefined renders a button. */
    getHref?: (tab: Tab) => string | undefined;
    variant?: OverflowTabsVariant;
    className?: string;
}

/**
 * `TabsBar overflow` row: tabs that don't fit collapse into a trailing "More" dropdown. The
 * visible/overflow split is measured from a hidden full-width row.
 */
function OverflowTabsList({ tabs, current, onTabChange, getHref, variant = 'tabs', className }: OverflowTabsListProps) {
    const { t } = useUITranslation();
    const styles = OVERFLOW_VARIANT_CLASSES[variant];
    const { containerRef, setItemRef, setMoreRef, visible, overflow, activeInOverflow } = useOverflowTabs(
        tabs,
        (tab) => tab.name === current,
    );
    const moreLabel = t('agent.moreTabs');

    return (
        // `overflow-x-clip` keeps the full-width measurement row from widening the page (unlike
        // `overflow-hidden` it leaves the underline that sits 1px below the row visible), and
        // `contain: inline-size` stops the tabs' natural width from stretching the container, which
        // would otherwise keep every tab "fitting" and hold off the More menu.
        <div ref={containerRef} className={cn('relative min-w-0 overflow-x-clip [contain:inline-size]', className)}>
            {/* Hidden measurement row: all tabs + More at natural width, kept separate
                from the visible row so measuring can't feed back into the layout. */}
            <div aria-hidden className="pointer-events-none invisible absolute inset-s-0 top-0 flex w-max gap-1">
                {tabs.map((tab, i) => (
                    <button
                        type="button"
                        key={tab.name}
                        tabIndex={-1}
                        ref={setItemRef(i)}
                        className={cn(styles.base, styles.inactive)}
                    >
                        {tab.label}
                    </button>
                ))}
                <button type="button" tabIndex={-1} ref={setMoreRef} className={cn(styles.base, styles.inactive)}>
                    {moreLabel}
                    <ChevronDownIcon className={styles.icon} />
                </button>
            </div>

            {/* Visible row */}
            <div role="tablist" className={cn('flex gap-1 overflow-hidden', variant === 'tabs' && '-mb-px border-b')}>
                {visible.map((tab) => {
                    const isActive = tab.name === current;
                    const href = getHref?.(tab);
                    if (href) {
                        return (
                            // A link, so the tab opens in a new browser tab; a plain click switches in place.
                            <a
                                href={href}
                                role="tab"
                                key={tab.name}
                                aria-selected={isActive}
                                onClick={(event) => handleTabLinkClick(event, () => onTabChange(tab.name))}
                                onKeyDown={handleTabLinkKeyDown}
                                onPointerEnter={(event) => refreshTabHref(event, getHref?.(tab))}
                                onFocus={(event) => refreshTabHref(event, getHref?.(tab))}
                                className={cn(styles.base, isActive ? styles.active : styles.inactive)}
                            >
                                {tab.label}
                            </a>
                        );
                    }
                    return (
                        // Tab-bar primitive: raw button mirrors core TabsTrigger styling and keeps the
                        // tab role, so the row reads like a Radix TabsList to assistive tech and tests.
                        <button
                            type="button"
                            role="tab"
                            key={tab.name}
                            aria-selected={isActive}
                            disabled={tab.disabled}
                            onClick={() => onTabChange(tab.name)}
                            className={cn(
                                styles.base,
                                isActive ? styles.active : styles.inactive,
                                'disabled:pointer-events-none disabled:opacity-50',
                            )}
                        >
                            {tab.label}
                        </button>
                    );
                })}

                {overflow.length > 0 && (
                    <OverflowMoreMenu
                        label={moreLabel}
                        triggerClassName={cn(styles.base, activeInOverflow ? styles.active : styles.inactive)}
                        icon={<ChevronDownIcon className={styles.icon} />}
                    >
                        {(close) =>
                            overflow.map((tab) => {
                                const href = getHref?.(tab);
                                const className = cn(tab.name === current && 'text-info');
                                if (href) {
                                    return (
                                        <DropdownMenuItem key={tab.name} asChild className={className}>
                                            <a
                                                href={href}
                                                // Runs before Radix's own click handler: a plain click is handled
                                                // here (closing the menu), a modified one is left to the browser.
                                                onClick={(event) =>
                                                    handleTabLinkClick(event, () => {
                                                        onTabChange(tab.name);
                                                        close();
                                                    })
                                                }
                                                onPointerEnter={(event) => refreshTabHref(event, getHref?.(tab))}
                                                onFocus={(event) => refreshTabHref(event, getHref?.(tab))}
                                            >
                                                {tab.label}
                                            </a>
                                        </DropdownMenuItem>
                                    );
                                }
                                return (
                                    <DropdownMenuItem
                                        key={tab.name}
                                        disabled={tab.disabled}
                                        onClick={() => onTabChange(tab.name)}
                                        className={className}
                                    >
                                        {tab.label}
                                    </DropdownMenuItem>
                                );
                            })
                        }
                    </OverflowMoreMenu>
                )}
            </div>
        </div>
    );
}

interface TabsPanelProps {
    className?: string;
    /**
     * Keep a tab's content mounted, hidden, once it has been shown: coming back to it finds it as it was left (a
     * loaded file, a scroll position, an edit in progress) instead of rendering and loading it again. A tab not
     * shown yet is still not rendered.
     */
    keepMounted?: boolean;
}

const TabsPanel = ({ className, keepMounted = false }: TabsPanelProps) => {
    const { tabs, current } = React.useContext(TabsContext);
    // The tabs shown so far, the current one included: adding it while rendering avoids a frame without its content.
    const visitedRef = React.useRef(new Set<string>());
    if (current) visitedRef.current.add(current);

    if (!tabs) return null;

    return (
        <>
            {tabs.map((tab) => {
                const kept = keepMounted && visitedRef.current.has(tab.name);
                return (
                    // Radix names the panel via aria-labelledby → its TabsTrigger. `TabsBar overflow` renders no
                    // triggers, so that id is dangling and the browser falls back to this label.
                    <TabsContent
                        key={tab.name}
                        value={tab.name}
                        aria-label={typeof tab.label === 'string' ? tab.label : undefined}
                        // A kept tab is rendered while another is shown: Radix marks it inactive and `hidden`.
                        forceMount={kept ? true : undefined}
                        className={cn(className, kept && 'data-[state=inactive]:hidden')}
                    >
                        {tab.content}
                    </TabsContent>
                );
            })}
        </>
    );
};

type TabsListProps = React.ComponentPropsWithoutRef<typeof TabsPrimitive.List> & {
    size?: number;
    variant?: 'tabs' | 'pills';
};

const TabsList: React.ForwardRefExoticComponent<
    TabsListProps & React.RefAttributes<React.ElementRef<typeof TabsPrimitive.List>>
> = React.forwardRef<React.ElementRef<typeof TabsPrimitive.List>, TabsListProps>(
    ({ className, size, variant = 'tabs', ...props }, ref) => {
        // Keeps the enclosing `Tabs`' context, so a `TabsTrigger` placed by hand gets its tab's link like `TabsBar`'s.
        const parent = React.useContext(TabsContext);
        return (
            <TabsContext.Provider value={{ ...parent, size, variant }}>
                <TabsPrimitive.List
                    ref={ref}
                    className={cn(
                        variant === 'tabs' ? 'border-b -mb-px flex gap-4' : 'flex gap-2 p-1 rounded-md',
                        className,
                    )}
                    {...props}
                />
            </TabsContext.Provider>
        );
    },
);
TabsList.displayName = TabsPrimitive.List.displayName;

type TabsTriggerProps = React.ComponentPropsWithoutRef<typeof TabsPrimitive.Trigger> & {
    /**
     * Renders the trigger as a link to this URL, so the tab can be opened in a new browser tab (right-click,
     * middle-click, Cmd/Ctrl-click). A plain click still switches in place; without an `onClick`, it also pushes
     * `href` onto the history. Without `href`, a trigger inside a `Tabs` that keeps its tab in the URL links to the
     * URL that `Tabs` writes, as `TabsBar`'s do. The trigger is then an `<a>`: the ref and the events given to `onClick`,
     * `onMouseDown` and `onKeyDown` come from it, not from a button.
     */
    href?: string;
    variant?: 'tabs' | 'pills';
};

/**
 * True when the browser should open a tab link itself: in a new tab or window, or from a non-primary button. Alt is
 * not one of them: the browser would download the page, which nobody means on a tab, so Alt-click switches as before.
 */
function isModifiedClick(event: React.MouseEvent) {
    return event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0;
}

/** Click on a tab link: a modified click is left to the browser, a plain one switches the tab in place. */
function handleTabLinkClick(event: React.MouseEvent<HTMLElement>, activate: () => void) {
    if (isModifiedClick(event)) {
        // Keep the click from reaching a clickable ancestor that would also act on it.
        event.stopPropagation();
        return;
    }
    event.preventDefault();
    activate();
}

/** Space activates a button but scrolls the page from a link, so a tab link turns it into its click. */
function handleTabLinkKeyDown(event: React.KeyboardEvent<HTMLElement>) {
    if (event.key === ' ' && !event.defaultPrevented) {
        event.preventDefault();
        event.currentTarget.click();
    }
}

/** Re-reads a tab link's URL before it is followed, since the query string can change without a re-render. */
function refreshTabHref(event: React.SyntheticEvent<HTMLElement>, href: string | undefined) {
    if (href && event.currentTarget.getAttribute('href') !== href) {
        event.currentTarget.setAttribute('href', href);
    }
}

// The ref is an `HTMLElement`: a button, or the `<a>` of a trigger with an `href`.
const TabsTrigger: React.ForwardRefExoticComponent<TabsTriggerProps & React.RefAttributes<HTMLElement>> =
    React.forwardRef<HTMLElement, TabsTriggerProps>(
        (
            {
                className,
                href,
                variant = 'tabs',
                children,
                onClick,
                onMouseDown,
                onKeyDown,
                onPointerEnter,
                onFocus,
                ...props
            },
            ref,
        ) => {
            const { size, linkable, getTabHref, setTab } = React.useContext(TabsContext);
            // The URL `Tabs` writes for this tab, for a trigger placed by hand. `TabsBar` passes it as `href`.
            const deriveHref = () =>
                href === undefined && linkable && !props.disabled ? getTabHref?.(props.value) : undefined;
            const linkHref = href ?? deriveHref();
            // Radix types its trigger's ref as a button; it lands on the `<a>` for a link, which the public type says.
            const triggerRef = ref as React.Ref<HTMLButtonElement>;

            const classes = cn(
                variant === 'tabs'
                    ? cn(
                          'border-b-2 px-2 py-1.5 text-sm font-medium whitespace-nowrap cursor-pointer',
                          'border-transparent text-muted hover:border-border hover:text-foreground',
                          'data-[state=active]:border-primary data-[state=active]:text-info',
                          'disabled:pointer-events-none disabled:opacity-50',
                      )
                    : cn(
                          'px-3 py-1.5 text-sm font-medium whitespace-nowrap cursor-pointer rounded-sm transition-colors',
                          'border border-border bg-muted shadow-xs hover:bg-muted ring-inset',
                          'data-[state=active]:bg-primary data-[state=active]:text-primary data-[state=active]:shadow-sm',
                          'disabled:pointer-events-none disabled:opacity-50',
                      ),
                className,
                size ? `w-1/${size}` : '',
            );

            // A disabled link cannot be disabled, so a disabled tab stays a button.
            if (!linkHref || props.disabled) {
                return (
                    <TabsPrimitive.Trigger
                        ref={triggerRef}
                        className={classes}
                        onClick={onClick}
                        onMouseDown={onMouseDown}
                        onKeyDown={onKeyDown}
                        onPointerEnter={onPointerEnter}
                        onFocus={onFocus}
                        {...props}
                    >
                        {children}
                    </TabsPrimitive.Trigger>
                );
            }

            return (
                <TabsPrimitive.Trigger
                    ref={triggerRef}
                    asChild
                    className={classes}
                    {...props}
                    onMouseDown={(event) => {
                        onMouseDown?.(event);
                        // Radix selects the tab on mousedown for any primary-button press but Ctrl; a modified click
                        // opens the link elsewhere instead, so it must not also switch this page.
                        if (isModifiedClick(event)) event.preventDefault();
                    }}
                    onClick={(event) =>
                        handleTabLinkClick(event, () => {
                            if (onClick) {
                                onClick(event);
                            } else if (href) {
                                pushTabUrl(resolveTabHref(href));
                            } else {
                                // A derived link: `Tabs` writes the URL itself.
                                setTab?.(props.value);
                            }
                        })
                    }
                    onKeyDown={(event) => {
                        onKeyDown?.(event);
                        // A click that only pushes a declared `href` would not select the tab, so Radix's own Space
                        // handling is kept there.
                        if (onClick || !href) handleTabLinkKeyDown(event);
                    }}
                    onPointerEnter={(event) => {
                        onPointerEnter?.(event);
                        refreshTabHref(event, deriveHref());
                    }}
                    onFocus={(event) => {
                        onFocus?.(event);
                        refreshTabHref(event, deriveHref());
                    }}
                >
                    {/* Radix gives its trigger `type="button"`, which means nothing on a link. */}
                    <a href={linkHref} type={undefined}>
                        {children}
                    </a>
                </TabsPrimitive.Trigger>
            );
        },
    );
TabsTrigger.displayName = TabsPrimitive.Trigger.displayName;

type TabsContentProps = React.ComponentPropsWithoutRef<typeof TabsPrimitive.Content>;

const TabsContent: React.ForwardRefExoticComponent<
    TabsContentProps & React.RefAttributes<React.ElementRef<typeof TabsPrimitive.Content>>
> = React.forwardRef<React.ElementRef<typeof TabsPrimitive.Content>, TabsContentProps>(
    ({ className, ...props }, ref) => (
        <TabsPrimitive.Content
            ref={ref}
            className={cn(
                'focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring',
                'flex-1 overflow-y-auto min-h-0 py-2',
                className,
            )}
            {...props}
        />
    ),
);
TabsContent.displayName = TabsPrimitive.Content.displayName;

export { Tabs, TabsBar, TabsContent, TabsList, TabsPanel, TabsTrigger };
