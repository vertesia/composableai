const callbacks = new Map<object, (entries: []) => void>();

/** For `vi.stubGlobal('ResizeObserver', …)`: jsdom has none. It says nothing until `notifyResize`. */
export class ResizeObserverStub {
    constructor(private callback: (entries: []) => void) {}
    observe() {
        callbacks.set(this, this.callback);
    }
    unobserve() {}
    disconnect() {
        callbacks.delete(this);
    }
}

/** Tells every observer to measure what it observes. */
export function notifyResize() {
    for (const callback of [...callbacks.values()]) callback([]);
}
