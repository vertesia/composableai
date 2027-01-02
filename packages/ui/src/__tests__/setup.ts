import { cleanup } from '@testing-library/react';
import { afterEach, expect } from 'vitest';
import * as matchers from 'vitest-axe/matchers';

expect.extend(matchers);

afterEach(() => {
    cleanup();
});

function createMemoryStorage(): Storage {
    const values = new Map<string, string>();
    return {
        get length() {
            return values.size;
        },
        clear() {
            values.clear();
        },
        getItem(key: string) {
            return values.get(String(key)) ?? null;
        },
        key(index: number) {
            return Array.from(values.keys())[index] ?? null;
        },
        removeItem(key: string) {
            values.delete(String(key));
        },
        setItem(key: string, value: string) {
            values.set(String(key), String(value));
        },
    };
}

function readWindowStorage(name: 'localStorage' | 'sessionStorage'): Storage | undefined {
    if (typeof window === 'undefined') {
        return undefined;
    }
    const descriptor = Object.getOwnPropertyDescriptor(window, name);
    return descriptor && 'value' in descriptor && descriptor.value ? descriptor.value : undefined;
}

function exposeDomStorage(name: 'localStorage' | 'sessionStorage'): void {
    // Node 26 exposes Web Storage globals through getters that return undefined
    // unless Node is started with --localstorage-file. In jsdom tests, use the
    // jsdom window storage objects as the globals instead; if those are also
    // unavailable, fall back to a minimal in-memory Storage implementation.
    const storage = readWindowStorage(name) ?? createMemoryStorage();
    Object.defineProperty(globalThis, name, {
        configurable: true,
        value: storage,
    });
    if (typeof window !== 'undefined') {
        Object.defineProperty(window, name, {
            configurable: true,
            value: storage,
        });
    }
}

exposeDomStorage('localStorage');
exposeDomStorage('sessionStorage');

// jsdom lacks ResizeObserver, which several Radix-backed components use
// (Popover trigger width measurement, etc.). Provide a no-op polyfill.
if (typeof globalThis.ResizeObserver === 'undefined') {
    class ResizeObserverPolyfill {
        observe(): void {}
        unobserve(): void {}
        disconnect(): void {}
    }
    (globalThis as unknown as { ResizeObserver: typeof ResizeObserverPolyfill }).ResizeObserver =
        ResizeObserverPolyfill;
}

// jsdom lacks IntersectionObserver too. Tests that stub their own remove it before the component unmounts, and an effect
// that runs in between must still find one.
if (typeof globalThis.IntersectionObserver === 'undefined') {
    class IntersectionObserverPolyfill {
        observe(): void {}
        unobserve(): void {}
        disconnect(): void {}
    }
    (globalThis as unknown as { IntersectionObserver: typeof IntersectionObserverPolyfill }).IntersectionObserver =
        IntersectionObserverPolyfill;
}

// jsdom's players have lists of tracks that tell of no change: the player listens to them.
if (typeof HTMLMediaElement !== 'undefined') {
    for (const name of ['textTracks', 'audioTracks']) {
        const lists = new WeakMap<HTMLMediaElement, EventTarget>();
        Object.defineProperty(HTMLMediaElement.prototype, name, {
            configurable: true,
            get(this: HTMLMediaElement) {
                const list =
                    lists.get(this) ??
                    Object.assign(new EventTarget(), { length: 0, [Symbol.iterator]: [][Symbol.iterator] });
                lists.set(this, list);
                return list;
            },
        });
    }
}

// Chart and Mermaid modules probe canvas support during import. jsdom's default
// implementation only logs a noisy "not implemented" error, so return the same
// unsupported value without polluting otherwise successful UI test output.
if (typeof HTMLCanvasElement !== 'undefined') {
    Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', {
        configurable: true,
        value: () => null,
    });
}

// ProseMirror asks the browser for caret geometry during pointer/keyboard input.
// jsdom has no layout engine, so provide stable empty geometry for interaction tests.
if (typeof document !== 'undefined' && typeof document.elementFromPoint !== 'function') {
    document.elementFromPoint = () => document.querySelector('.ProseMirror') ?? document.body;
}
if (typeof Range !== 'undefined') {
    const emptyRect = () => new DOMRect(0, 0, 0, 0);
    if (typeof Range.prototype.getBoundingClientRect !== 'function') {
        Range.prototype.getBoundingClientRect = emptyRect;
    }
    if (typeof Range.prototype.getClientRects !== 'function') {
        Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
    }
}
