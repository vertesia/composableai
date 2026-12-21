export interface FitFilterButtonsInput {
    /** The width of the toolbar's left part (search field and filters). */
    available: number;
    /** The space between two of its parts. */
    gap: number;
    /** The width of its other parts (the search field at its minimum, Clear All…). */
    fixed: number;
    /** How many other parts. */
    others: number;
    /** The width of the Filter menu button. */
    menu: number;
    /** The Filter menu is shown even with every button in place (it has groups of its own). */
    menuOwn: boolean;
    /** The own filter buttons, in the toolbar's order, with their width. */
    items: { key: string; width: number }[];
}

/**
 * Which own filter buttons the toolbar has no room for: none when everything fits on one line, else the last ones,
 * as few as possible, keeping room for the Filter menu that then holds them.
 */
export function fitFilterButtons({
    available,
    gap,
    fixed,
    others,
    menu,
    menuOwn,
    items,
}: FitFilterButtonsInput): string[] {
    const width = (shown: number, withMenu: boolean) => {
        const parts = others + shown + (withMenu ? 1 : 0);
        const buttons = items.slice(0, shown).reduce((sum, item) => sum + item.width, 0);
        return fixed + buttons + (withMenu ? menu : 0) + gap * Math.max(0, parts - 1);
    };
    if (width(items.length, menuOwn) <= available) return [];
    let shown = items.length - 1;
    while (shown > 0 && width(shown, true) > available) shown--;
    return items.slice(shown).map((item) => item.key);
}

/** The buttons' order: the one on screen, with the collapsed ones kept at the place they had. */
export function mergeButtonOrder(previous: string[], onScreen: string[]): string[] {
    const order = [...previous];
    for (const [index, key] of onScreen.entries()) {
        if (order.includes(key)) continue;
        const before = onScreen[index - 1];
        order.splice(before === undefined ? 0 : order.indexOf(before) + 1, 0, key);
    }
    return order;
}
