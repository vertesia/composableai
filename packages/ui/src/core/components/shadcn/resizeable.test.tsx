import { fireEvent, render, screen } from '@testing-library/react';
import type React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// Capture the props the wrapper forwards to the underlying react-resizable-panels
// primitive, and stub out its layout machinery so the assertions run in jsdom.
const mocks = vi.hoisted(() => ({ panelProps: vi.fn() }));

vi.mock('react-resizable-panels', () => ({
    Group: ({ children }: { children?: React.ReactNode }) => <div data-testid="group">{children}</div>,
    Panel: (props: Record<string, unknown>) => {
        mocks.panelProps(props);
        return <div data-testid="panel" />;
    },
    Separator: (props: React.ComponentProps<'div'>) => (
        // biome-ignore lint/a11y/useSemanticElements: as the library renders it
        <div
            role="separator"
            tabIndex={0}
            aria-orientation="vertical"
            aria-valuenow={50}
            aria-valuemax={80}
            {...props}
        />
    ),
}));

import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from './resizeable';

function forwardedPanelProps() {
    return mocks.panelProps.mock.calls[0]?.[0] as Record<string, unknown>;
}

describe('ResizablePanel size coercion', () => {
    beforeEach(() => {
        mocks.panelProps.mockClear();
    });

    // Regression guard for the react-resizable-panels v3 -> v4 upgrade: v4 treats bare
    // numeric sizes as PIXELS (v3 and below treated them as percentages). Every call site
    // passes percentage-intended numbers, so the wrapper must re-add the "%" unit — without
    // it, panels get clamped to a few pixels and the split can no longer be resized.
    it('coerces bare numeric sizes to percentage strings', () => {
        render(
            <ResizablePanelGroup direction="horizontal">
                <ResizablePanel defaultSize={50} minSize={20} maxSize={80} collapsedSize={5} />
            </ResizablePanelGroup>,
        );

        expect(mocks.panelProps).toHaveBeenCalledTimes(1);
        expect(forwardedPanelProps()).toMatchObject({
            defaultSize: '50%',
            minSize: '20%',
            maxSize: '80%',
            collapsedSize: '5%',
        });
    });

    it('passes explicit unit strings through unchanged', () => {
        render(
            <ResizablePanelGroup direction="horizontal">
                <ResizablePanel defaultSize="300px" minSize="10rem" maxSize="50%" />
            </ResizablePanelGroup>,
        );

        expect(mocks.panelProps).toHaveBeenCalledTimes(1);
        expect(forwardedPanelProps()).toMatchObject({
            defaultSize: '300px',
            minSize: '10rem',
            maxSize: '50%',
        });
    });

    it('leaves unspecified sizes undefined', () => {
        render(
            <ResizablePanelGroup direction="horizontal">
                <ResizablePanel />
            </ResizablePanelGroup>,
        );

        expect(mocks.panelProps).toHaveBeenCalledTimes(1);
        const props = forwardedPanelProps();
        expect(props.defaultSize).toBeUndefined();
        expect(props.minSize).toBeUndefined();
        expect(props.maxSize).toBeUndefined();
    });
});

describe('ResizableHandle', () => {
    function renderHandle(props: React.ComponentProps<typeof ResizableHandle> = {}) {
        const onKeyDown = vi.fn((event: React.KeyboardEvent) => event.key);
        render(<ResizableHandle onKeyDown={onKeyDown} {...props} />);
        return { handle: screen.getByRole('separator'), pressed: () => onKeyDown.mock.results.map((r) => r.value) };
    }

    it('does by a click what an arrow key does, for whoever cannot drag', () => {
        const { handle, pressed } = renderHandle();
        fireEvent.click(handle);
        expect(pressed()).toEqual(['ArrowRight']);
    });

    it('starts over from the smallest size', () => {
        const { handle, pressed } = renderHandle({ 'aria-valuenow': 80 });
        fireEvent.click(handle);
        expect(pressed()).toEqual(['Home']);
    });

    it('does nothing for the click that ends a drag, or the second one of a double click', () => {
        const { handle, pressed } = renderHandle();
        fireEvent.pointerDown(handle, { clientX: 100, clientY: 10 });
        fireEvent.click(handle, { clientX: 160, clientY: 10 });
        fireEvent.pointerDown(handle, { clientX: 100, clientY: 10 });
        fireEvent.click(handle, { clientX: 100, clientY: 10, detail: 2 });
        expect(pressed()).toEqual([]);
    });
});
