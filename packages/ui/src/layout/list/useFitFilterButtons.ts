import { FILTER_BUTTON_ATTRIBUTE, useFilterContext } from '@vertesia/ui/core';
import { type RefObject, useEffect, useLayoutEffect, useRef } from 'react';
import { fitFilterButtons, mergeButtonOrder } from './fitFilterButtons.js';

/** Until the Filter menu button has been measured. */
const MENU_WIDTH = 88;

/**
 * Collapses into the Filter menu the toolbar's own filter buttons that do not fit on its line, the last ones first,
 * and brings them back when the room comes back. The width of a collapsed button is the one it had when shown, so
 * the toolbar does not go back and forth.
 *
 * Measures nothing without `ResizeObserver`, while the row has no width (hidden by the selection bar, tests), or while
 * a button's menu is open; measures again when it closes.
 */
export function useFitFilterButtons(rowRef: RefObject<HTMLDivElement | null>) {
    const { collapsedButtons, setCollapsedButtons } = useFilterContext();
    const widths = useRef(new Map<string, number>());
    const order = useRef<string[]>([]);
    const menuWidth = useRef(MENU_WIDTH);
    const menuOwn = useRef(false);

    const measure = () => {
        const row = rowRef.current;
        if (!row || typeof ResizeObserver === 'undefined') return;
        const available = row.clientWidth;
        if (!available) return;
        // A button's menu is open (a value being ticked widens it): nothing moves under the user until it closes.
        if (row.querySelector(`[${FILTER_BUTTON_ATTRIBUTE}][data-state=open]`)) return;
        const gap = Number.parseFloat(getComputedStyle(row).columnGap) || 0;
        let fixed = 0;
        let others = 0;
        let menuShown = false;
        const onScreen: string[] = [];
        for (const child of Array.from(row.children) as HTMLElement[]) {
            // The chips take their own line.
            if (child.dataset.slot === 'filter-bar') continue;
            const key = child.getAttribute(FILTER_BUTTON_ATTRIBUTE);
            if (key) {
                widths.current.set(key, child.offsetWidth);
                onScreen.push(key);
            } else if (child.hasAttribute('data-filter-menu')) {
                menuWidth.current = child.offsetWidth;
                menuShown = true;
            } else {
                // The search field shrinks down to its minimum before anything collapses.
                const min =
                    child.dataset.slot === 'search-field' ? Number.parseFloat(getComputedStyle(child).minWidth) : NaN;
                fixed += Number.isFinite(min) ? min : child.offsetWidth;
                others++;
            }
        }
        if (collapsedButtons.size === 0) menuOwn.current = menuShown;
        order.current = mergeButtonOrder(order.current, onScreen);
        const items = order.current.flatMap((key) => {
            const width = widths.current.get(key);
            return width === undefined ? [] : [{ key, width }];
        });
        setCollapsedButtons(
            new Set(
                fitFilterButtons({
                    available,
                    gap,
                    fixed,
                    others,
                    menu: menuWidth.current,
                    menuOwn: menuOwn.current,
                    items,
                }),
            ),
        );
    };
    const measureRef = useRef(measure);
    measureRef.current = measure;

    // Every render: a filter's value changes its button's width.
    useLayoutEffect(() => measureRef.current());

    useEffect(() => {
        const row = rowRef.current;
        if (!row || typeof ResizeObserver === 'undefined') return;
        const observer = new ResizeObserver(() => measureRef.current());
        observer.observe(row);
        // A menu closing re-renders nothing: its trigger's state says it.
        const menus = new MutationObserver(() => measureRef.current());
        menus.observe(row, { subtree: true, attributes: true, attributeFilter: ['data-state'] });
        return () => {
            observer.disconnect();
            menus.disconnect();
        };
    }, [rowRef]);
}
