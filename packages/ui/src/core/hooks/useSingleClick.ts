import { useEffect, useRef } from 'react';

/** Milliseconds. The second click of a double click comes sooner. */
const DOUBLE_CLICK_DELAY = 300;

/**
 * Runs an action on a click, but not on a double click, which does something else. It waits for the second click: an
 * action that moves the element at once would move it away from that click.
 * Call `onClick` with the event of each click, and `cancel` when the pointer goes down: what follows may be a drag.
 */
export function useSingleClick() {
    const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
    useEffect(() => () => clearTimeout(timer.current), []);

    const cancel = () => clearTimeout(timer.current);
    const onClick = (event: { detail: number }, action: () => void) => {
        cancel();
        if (event.detail <= 1) timer.current = setTimeout(action, DOUBLE_CLICK_DELAY);
    };
    return { onClick, cancel };
}
