/** `online`: the browser has a network again. `visible`: the page came back to the foreground. */
export type BrowserWakeReason = 'online' | 'visible';

/**
 * Calls `onWake` when the network returns or the page becomes visible, and returns the function that stops it.
 * Does nothing where there is no page to listen to: Node, React Native (whose `window` has no events) and workers.
 */
export function listenForBrowserWake(onWake: (reason: BrowserWakeReason) => void): () => void {
    const page = typeof document !== 'undefined' && typeof document.addEventListener === 'function' ? document : null;
    const network = typeof window !== 'undefined' && typeof window.addEventListener === 'function' ? window : null;
    const handleOnline = () => onWake('online');
    const handleVisibilityChange = () => {
        if (page?.visibilityState === 'visible') onWake('visible');
    };
    network?.addEventListener('online', handleOnline);
    page?.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
        network?.removeEventListener('online', handleOnline);
        page?.removeEventListener('visibilitychange', handleVisibilityChange);
    };
}
