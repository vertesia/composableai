import * as React from 'react';

/**
 * Whether a `Tabs` below may render its tabs as links. A modal or side panel is not part of the page's URL, so a
 * tab in one has nothing to open in a new browser tab: the link would load the page underneath without it.
 * `Modal` and `SidePanel` provide `false`; `TabsWithoutLinks` does it for any other overlay.
 */
export const TabLinksContext = React.createContext(true);

/**
 * Keeps the `Tabs` inside from rendering their tabs as links, for an overlay other than `Modal` and `SidePanel`
 * (a drawer, a sheet, a popover) whose tabs a URL cannot reopen.
 */
export function TabsWithoutLinks({ children }: { children: React.ReactNode }) {
    return React.createElement(TabLinksContext.Provider, { value: false }, children);
}
