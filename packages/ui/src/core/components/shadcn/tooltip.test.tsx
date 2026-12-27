import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../../__tests__/test-utils.js';
import { Dialog, DialogContent, DialogTitle } from './modal/dialog';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger, VTooltip } from './tooltip';

const OFF_SCREEN = /, -200%\)$/;

function rect(left: number, top: number, width: number, height: number): DOMRect {
    return new DOMRect(left, top, width, height);
}

/**
 * The events a browser sends for a tap: the pointer events, then the mouse events it emulates. The emulated ones
 * arrive together, so the click can come before React has rendered the effect of the mouseenter.
 */
function tap(target: HTMLElement) {
    const touch = { bubbles: true, pointerType: 'touch', pointerId: 7 };
    for (const type of ['pointerover', 'pointerdown', 'pointerup', 'pointerout']) {
        act(() => {
            target.dispatchEvent(new PointerEvent(type, touch));
        });
    }
    act(() => {
        for (const type of ['mouseover', 'mousemove', 'mousedown', 'mouseup', 'click']) {
            target.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true }));
        }
    });
}

function CustomIcon() {
    return <svg aria-hidden="true" />;
}

function CustomTextChild() {
    return <span>Dynamic label</span>;
}

describe('VTooltip', () => {
    it('names its own button after a string description when it wraps only an icon', () => {
        renderWithProviders(
            <form>
                <VTooltip description="About this page">
                    <svg aria-hidden="true" />
                </VTooltip>
            </form>,
        );
        const button = screen.getByRole('button', { name: 'About this page' });
        // Inside a form, a button without a type would submit it.
        expect(button.getAttribute('type')).toBe('button');
    });

    it('names its own button after a string description when wrapping a custom icon component', () => {
        renderWithProviders(
            <VTooltip description="More details">
                <CustomIcon />
            </VTooltip>,
        );
        const button = screen.getByRole('button', { name: 'More details' });
        expect(button.getAttribute('aria-label')).toBe('More details');
    });

    it('keeps a name rendered by a custom component child without overriding aria-label', () => {
        renderWithProviders(
            <VTooltip description="Tooltip text">
                <CustomTextChild />
            </VTooltip>,
        );
        const button = screen.getByRole('button', { name: 'Dynamic label' });
        expect(button.hasAttribute('aria-label')).toBe(false);
    });

    it('keeps a name the wrapped image already gives', () => {
        renderWithProviders(
            <VTooltip description="A long explanation of what this status means">
                <img src="data:," alt="Status" />
            </VTooltip>,
        );
        const button = screen.getByRole('button', { name: 'Status' });
        expect(button.hasAttribute('aria-label')).toBe(false);
    });

    it('keeps the visible text as the name of its own button', () => {
        renderWithProviders(<VTooltip description="2026-12-06 10:00:00">2 hours ago</VTooltip>);
        const button = screen.getByRole('button', { name: '2 hours ago' });
        expect(button.hasAttribute('aria-label')).toBe(false);
    });

    it('leaves an asChild trigger alone', () => {
        renderWithProviders(
            <VTooltip description="Refresh" asChild>
                <a href="#refresh">Reload</a>
            </VTooltip>,
        );
        const link = screen.getByRole('link', { name: 'Reload' });
        expect(link.hasAttribute('type')).toBe(false);
        expect(link.hasAttribute('aria-label')).toBe(false);
    });

    it('opens on hover and closes on unhover without remounting the trigger DOM node', async () => {
        const user = userEvent.setup();
        renderWithProviders(
            <VTooltip description="Full timestamp">
                <span>2 hours ago</span>
            </VTooltip>,
        );
        const trigger = screen.getByRole('button', { name: '2 hours ago' });
        expect(screen.queryByRole('tooltip')).toBeNull();

        await user.hover(trigger);
        const tooltip = screen.getByRole('tooltip');
        expect(tooltip.textContent).toBe('Full timestamp');
        // Same DOM element must remain mounted so focus, clicks, and refs stay intact.
        expect(screen.getByRole('button', { name: '2 hours ago' })).toBe(trigger);
        expect(trigger.getAttribute('aria-describedby')).toBe(tooltip.id);

        await user.unhover(trigger);
        // Well outside the area between the trigger and the popup, where the tooltip stays open.
        fireEvent.pointerMove(document.body, { clientX: 500, clientY: 500 });
        expect(screen.queryByRole('tooltip')).toBeNull();
        expect(trigger.hasAttribute('aria-describedby')).toBe(false);
    });

    it('opens on keyboard focus and closes on Escape or blur', () => {
        renderWithProviders(
            <VTooltip description="Keyboard help">
                <span>Help</span>
            </VTooltip>,
        );
        const trigger = screen.getByRole('button', { name: 'Help' });

        fireEvent.focus(trigger);
        expect(screen.getByRole('tooltip').textContent).toBe('Keyboard help');

        fireEvent.keyDown(document, { key: 'Escape' });
        expect(screen.queryByRole('tooltip')).toBeNull();

        fireEvent.focus(trigger);
        expect(screen.getByRole('tooltip').textContent).toBe('Keyboard help');

        fireEvent.blur(trigger);
        expect(screen.queryByRole('tooltip')).toBeNull();
    });

    it('preserves existing aria-describedby and click handler on asChild triggers', async () => {
        const user = userEvent.setup();
        const onClick = vi.fn();
        renderWithProviders(
            <div>
                <span id="field-help">Extra help</span>
                <VTooltip description="Run action" asChild>
                    <button type="button" aria-describedby="field-help" onClick={onClick}>
                        Run
                    </button>
                </VTooltip>
            </div>,
        );
        const button = screen.getByRole('button', { name: 'Run' });
        expect(button.getAttribute('aria-describedby')).toBe('field-help');

        await user.hover(button);
        const tooltip = screen.getByRole('tooltip');
        expect(button.getAttribute('aria-describedby')).toBe(`field-help ${tooltip.id}`);

        await user.click(button);
        expect(onClick).toHaveBeenCalledTimes(1);
        expect(screen.queryByRole('tooltip')).toBeNull();
        expect(button.getAttribute('aria-describedby')).toBe('field-help');
    });

    it('closes an open tooltip on window blur and document visibilitychange', async () => {
        const nextFrame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
        renderWithProviders(
            <VTooltip description="Tab switch test">
                <span>Hover target</span>
            </VTooltip>,
        );
        const trigger = screen.getByRole('button', { name: 'Hover target' });

        fireEvent.pointerMove(trigger);
        expect(screen.getByRole('tooltip').textContent).toBe('Tab switch test');

        act(() => {
            window.dispatchEvent(new Event('blur'));
        });
        expect(screen.queryByRole('tooltip')).toBeNull();

        await act(async () => {
            await nextFrame();
        });

        fireEvent.pointerLeave(trigger);
        fireEvent.pointerMove(trigger);
        expect(screen.getByRole('tooltip').textContent).toBe('Tab switch test');

        act(() => {
            document.dispatchEvent(new Event('visibilitychange'));
        });
        expect(screen.queryByRole('tooltip')).toBeNull();

        await act(async () => {
            await nextFrame();
        });
    });

    it('registers zero global listeners when 250 idle tooltips mount and cleans up after closing', () => {
        const winAdd = vi.spyOn(window, 'addEventListener');
        const winRem = vi.spyOn(window, 'removeEventListener');
        const docAdd = vi.spyOn(document, 'addEventListener');
        const docRem = vi.spyOn(document, 'removeEventListener');

        try {
            const view = renderWithProviders(
                <div>
                    {Array.from({ length: 250 }, (_, i) => (
                        <VTooltip key={i} description={`Tooltip ${i}`}>
                            <span>Row {i}</span>
                        </VTooltip>
                    ))}
                </div>,
            );

            const globalAdds = (calls: typeof winAdd.mock.calls, type: string) =>
                calls.filter(([eventType]) => eventType === type).length;

            expect(globalAdds(winAdd.mock.calls, 'blur')).toBe(0);
            expect(globalAdds(docAdd.mock.calls, 'visibilitychange')).toBe(0);
            expect(globalAdds(docAdd.mock.calls, 'keydown')).toBe(0);

            // Opening a single tooltip registers listeners for that tooltip only.
            const firstTrigger = screen.getByRole('button', { name: 'Row 0' });
            fireEvent.pointerMove(firstTrigger);
            expect(screen.getByRole('tooltip').textContent).toBe('Tooltip 0');
            expect(globalAdds(docAdd.mock.calls, 'visibilitychange')).toBe(1);
            // One of its own, one from the Radix layer that handles outside presses.
            expect(globalAdds(winAdd.mock.calls, 'blur')).toBeLessThanOrEqual(2);

            // Closing it removes them all.
            fireEvent.click(firstTrigger);
            expect(screen.queryByRole('tooltip')).toBeNull();
            for (const type of ['blur', 'scroll']) {
                expect(globalAdds(winRem.mock.calls, type)).toBeGreaterThanOrEqual(globalAdds(winAdd.mock.calls, type));
            }
            for (const type of ['visibilitychange', 'keydown', 'pointermove', 'pointerdown', 'tooltip.open']) {
                expect(globalAdds(docRem.mock.calls, type)).toBeGreaterThanOrEqual(globalAdds(docAdd.mock.calls, type));
            }

            view.unmount();
        } finally {
            winAdd.mockRestore();
            winRem.mockRestore();
            docAdd.mockRestore();
            docRem.mockRestore();
        }
    });

    it('supports controlled open state including initial open=true', () => {
        const onOpenChange = vi.fn();
        function ControlledHarness() {
            const [open, setOpen] = useState(true);
            return (
                <VTooltip
                    description="Controlled tip"
                    open={open}
                    onOpenChange={(next) => {
                        onOpenChange(next);
                        setOpen(next);
                    }}
                >
                    <span>Trigger</span>
                </VTooltip>
            );
        }

        renderWithProviders(<ControlledHarness />);
        expect(screen.getByRole('tooltip').textContent).toBe('Controlled tip');

        fireEvent.keyDown(document, { key: 'Escape' });
        expect(onOpenChange).toHaveBeenCalledWith(false);
        expect(screen.queryByRole('tooltip')).toBeNull();
    });

    it('never opens an empty popup when description is missing or empty', () => {
        renderWithProviders(
            <VTooltip description="">
                <span>No tip</span>
            </VTooltip>,
        );
        const trigger = screen.getByRole('button', { name: 'No tip' });
        fireEvent.pointerMove(trigger);
        expect(screen.queryByRole('tooltip')).toBeNull();
    });

    it('stays off screen until its position is known', async () => {
        renderWithProviders(<VTooltip description="Placed tip">Trigger</VTooltip>);
        fireEvent.pointerMove(screen.getByRole('button', { name: 'Trigger' }));

        const tooltip = screen.getByRole('tooltip');
        const wrapper = tooltip.parentElement as HTMLElement;
        expect(wrapper.style.transform).toMatch(OFF_SCREEN);
        // The entry animation would otherwise start from the unplaced position.
        expect(tooltip.style.animation).toBe('none');

        await waitFor(() => expect(wrapper.style.transform).not.toMatch(OFF_SCREEN));
        expect(tooltip.style.animation).toBe('');
    });

    it('stays closed after a click until the pointer leaves and comes back', async () => {
        const user = userEvent.setup();
        renderWithProviders(<VTooltip description="Click tip">Trigger</VTooltip>);
        const trigger = screen.getByRole('button', { name: 'Trigger' });

        await user.hover(trigger);
        expect(screen.getByRole('tooltip')).toBeDefined();

        await user.click(trigger);
        expect(document.activeElement).toBe(trigger);
        expect(screen.queryByRole('tooltip')).toBeNull();

        await user.pointer([{ target: trigger, coords: { x: 3, y: 3 } }]);
        fireEvent.mouseEnter(trigger);
        expect(screen.queryByRole('tooltip')).toBeNull();

        await user.unhover(trigger);
        await user.hover(trigger);
        expect(screen.getByRole('tooltip')).toBeDefined();
    });

    it('does not stay open after a tap', () => {
        renderWithProviders(<VTooltip description="Touch tip">Trigger</VTooltip>);
        const trigger = screen.getByRole('button', { name: 'Trigger' });

        tap(trigger);
        expect(screen.queryByRole('tooltip')).toBeNull();
        tap(trigger);
        expect(screen.queryByRole('tooltip')).toBeNull();
    });

    it('closes on a press outside the trigger', async () => {
        const user = userEvent.setup();
        renderWithProviders(
            <div>
                <VTooltip description="Focus tip">Trigger</VTooltip>
                <p>Elsewhere</p>
            </div>,
        );
        await user.tab();
        expect(screen.getByRole('tooltip')).toBeDefined();
        await user.click(screen.getByText('Elsewhere'));
        expect(screen.queryByRole('tooltip')).toBeNull();
    });

    it('stays open while the pointer moves onto its content, and closes when it moves away (WCAG 1.4.13)', () => {
        renderWithProviders(<VTooltip description="Hoverable tip">Trigger</VTooltip>);
        const trigger = screen.getByRole('button', { name: 'Trigger' });
        // The tooltip sits 4px above the trigger.
        trigger.getBoundingClientRect = () => rect(100, 100, 80, 20);
        fireEvent.pointerMove(trigger, { clientX: 140, clientY: 110 });
        const tooltip = screen.getByRole('tooltip');
        tooltip.getBoundingClientRect = () => rect(90, 66, 100, 30);

        // Through the gap between the two, then onto the content.
        fireEvent.pointerLeave(trigger, { clientX: 140, clientY: 99 });
        fireEvent.pointerMove(document.body, { clientX: 140, clientY: 98 });
        expect(screen.getByRole('tooltip')).toBe(tooltip);
        fireEvent.pointerMove(tooltip, { clientX: 140, clientY: 90 });
        expect(screen.getByRole('tooltip')).toBe(tooltip);

        fireEvent.pointerLeave(tooltip, { clientX: 140, clientY: 65 });
        fireEvent.pointerMove(document.body, { clientX: 140, clientY: 10 });
        expect(screen.queryByRole('tooltip')).toBeNull();
    });

    it('closes when the pointer leaves before the popup is on the page', () => {
        renderWithProviders(<VTooltip description="Swept tip">Trigger</VTooltip>);
        const trigger = screen.getByRole('button', { name: 'Trigger' });
        act(() => {
            trigger.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerType: 'mouse' }));
            trigger.dispatchEvent(
                new PointerEvent('pointerout', { bubbles: true, pointerType: 'mouse', relatedTarget: document.body }),
            );
        });
        expect(screen.queryByRole('tooltip')).toBeNull();
    });

    it('keeps one tooltip open at a time, also next to a tooltip built from the primitives', () => {
        renderWithProviders(
            <div>
                <VTooltip description="First tip">First</VTooltip>
                <VTooltip description="Second tip">Second</VTooltip>
                <TooltipProvider delayDuration={0}>
                    <Tooltip>
                        <TooltipTrigger>Primitive</TooltipTrigger>
                        <TooltipContent>Primitive tip</TooltipContent>
                    </Tooltip>
                </TooltipProvider>
            </div>,
        );
        const openTips = () => screen.queryAllByRole('tooltip').map((tip) => tip.textContent);

        fireEvent.focus(screen.getByRole('button', { name: 'First' }));
        expect(openTips()).toEqual(['First tip']);
        fireEvent.focus(screen.getByRole('button', { name: 'Second' }));
        expect(openTips()).toEqual(['Second tip']);
        fireEvent.focus(screen.getByRole('button', { name: 'Primitive' }));
        expect(openTips()).toEqual(['Primitive tip']);
        fireEvent.focus(screen.getByRole('button', { name: 'First' }));
        expect(openTips()).toEqual(['First tip']);
    });

    it('takes the first Escape for itself when it is open inside a dialog', () => {
        const onOpenChange = vi.fn();
        renderWithProviders(
            <Dialog open onOpenChange={onOpenChange}>
                <DialogContent aria-describedby={undefined}>
                    <DialogTitle>Settings</DialogTitle>
                    <VTooltip description="Dialog tip">Help</VTooltip>
                </DialogContent>
            </Dialog>,
        );
        const trigger = screen.getByRole('button', { name: 'Help' });
        fireEvent.pointerMove(trigger);
        expect(screen.getByRole('tooltip')).toBeDefined();

        fireEvent.keyDown(trigger, { key: 'Escape' });
        expect(screen.queryByRole('tooltip')).toBeNull();
        expect(onOpenChange).not.toHaveBeenCalled();

        fireEvent.keyDown(trigger, { key: 'Escape' });
        expect(onOpenChange).toHaveBeenCalledWith(false);
    });

    it('does not reopen when the browser gives focus back to the trigger with the window', () => {
        renderWithProviders(<VTooltip description="Return tip">Trigger</VTooltip>);
        const trigger = screen.getByRole('button', { name: 'Trigger' });
        act(() => trigger.focus());
        expect(screen.getByRole('tooltip')).toBeDefined();

        // The focused element stays the active element while the window is in the background.
        fireEvent.blur(trigger);
        expect(document.activeElement).toBe(trigger);
        expect(screen.queryByRole('tooltip')).toBeNull();
        fireEvent.focus(trigger);
        expect(screen.queryByRole('tooltip')).toBeNull();

        act(() => trigger.blur());
        act(() => trigger.focus());
        expect(screen.getByRole('tooltip')).toBeDefined();
    });
});
