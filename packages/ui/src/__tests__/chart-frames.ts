import { fireEvent } from '@testing-library/react';
import { onTestFinished, vi } from 'vitest';
import { runChartFrame } from '../features/agent/chat/chartFrameRuntime';

/**
 * Runs the real code of each chart frame in the test's own document, below its iframe element: jsdom does not run
 * the scripts of a sandboxed document. What the sandbox itself blocks can only be tested in a browser.
 * A test that uses it also has to mock `@vertesia/ui/chart-frame`, whose text only the build produces.
 */
export function runChartFramesInPage(): void {
    vi.spyOn(HTMLIFrameElement.prototype, 'contentWindow', 'get').mockImplementation(function (
        this: HTMLIFrameElement,
    ) {
        const postMessage = (_start: unknown, _origin: string, [port]: [MessagePort]) => {
            const root = document.createElement('div');
            this.append(root);
            runChartFrame(port, root);
        };
        // The frame draws the chart in a second one inside it.
        return [{ postMessage }] as unknown as Window;
    });
    loadFrames();
}

/** Fires the `load` event of each iframe added during the test. jsdom does not for one that React adds. */
export function loadFrames(): void {
    const observer = new MutationObserver((records) => {
        // Once each: a batch can have a record for the frame and one for an element around it.
        const added = new Set<HTMLIFrameElement>();
        for (const node of records.flatMap((record) => [...record.addedNodes])) {
            if (node instanceof HTMLIFrameElement) added.add(node);
            else if (node instanceof Element) for (const frame of node.querySelectorAll('iframe')) added.add(frame);
        }
        for (const frame of added) fireEvent.load(frame);
    });
    observer.observe(document.body, { childList: true, subtree: true });
    onTestFinished(() => observer.disconnect());
}
