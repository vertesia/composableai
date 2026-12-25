import { act, fireEvent, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../../__tests__/test-utils.js';
import { VTooltip } from './tooltip';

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

        fireEvent.mouseEnter(trigger);
        expect(screen.getByRole('tooltip').textContent).toBe('Tab switch test');

        act(() => {
            window.dispatchEvent(new Event('blur'));
        });
        expect(screen.queryByRole('tooltip')).toBeNull();

        await act(async () => {
            await nextFrame();
        });

        fireEvent.mouseEnter(trigger);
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

            // Opening a single tooltip registers exactly one shared listener of each type.
            const firstTrigger = screen.getByRole('button', { name: 'Row 0' });
            fireEvent.mouseEnter(firstTrigger);
            expect(screen.getByRole('tooltip').textContent).toBe('Tooltip 0');
            expect(globalAdds(winAdd.mock.calls, 'blur')).toBe(1);
            expect(globalAdds(docAdd.mock.calls, 'visibilitychange')).toBe(1);
            expect(globalAdds(docAdd.mock.calls, 'keydown')).toBe(1);

            // Closing it removes all shared global listeners.
            fireEvent.mouseLeave(firstTrigger);
            expect(screen.queryByRole('tooltip')).toBeNull();
            expect(globalAdds(winRem.mock.calls, 'blur')).toBe(1);
            expect(globalAdds(docRem.mock.calls, 'visibilitychange')).toBe(1);
            expect(globalAdds(docRem.mock.calls, 'keydown')).toBe(1);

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
        fireEvent.mouseEnter(trigger);
        expect(screen.queryByRole('tooltip')).toBeNull();
    });
});
