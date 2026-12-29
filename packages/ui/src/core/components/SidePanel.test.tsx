import { fireEvent, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../__tests__/test-utils.js';
import { PagePanel } from '../../layout/page/PagePanel.js';
import { SidePanel } from './SidePanel.js';

function Harness({ backdrop, onClose }: { backdrop?: boolean; onClose: () => void }) {
    const [open, setOpen] = useState(false);
    return (
        <>
            <button type="button" onClick={() => setOpen(true)}>
                Details
            </button>
            <SidePanel
                isOpen={open}
                onClose={() => {
                    onClose();
                    setOpen(false);
                }}
                title="Example"
                backdrop={backdrop}
            >
                <input aria-label="Name" />
                <input type="checkbox" aria-label="Enabled" />
            </SidePanel>
        </>
    );
}

async function openPanel(backdrop?: boolean) {
    const onClose = vi.fn();
    renderWithProviders(<Harness backdrop={backdrop} onClose={onClose} />);
    const trigger = screen.getByRole('button', { name: 'Details' });
    trigger.focus();
    fireEvent.click(trigger);
    return { onClose, trigger, panel: await screen.findByRole('dialog', { name: 'Example' }) };
}

const pressEscape = () => fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });

describe('SidePanel', () => {
    it.each([true, false])(
        'takes the focus, closes on Escape and gives the focus back (backdrop: %s)',
        async (backdrop) => {
            const { trigger, panel } = await openPanel(backdrop);
            await waitFor(() => expect(document.activeElement).toBe(panel));

            pressEscape();
            await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
            await waitFor(() => expect(document.activeElement).toBe(trigger));
        },
    );

    it('with a backdrop and no title, can still be closed by a screen reader without Escape', async () => {
        const onClose = vi.fn();
        renderWithProviders(
            <SidePanel isOpen onClose={onClose} aria-label="Navigation" backdrop>
                Links
            </SidePanel>,
        );
        await screen.findByRole('dialog', { name: 'Navigation' });
        fireEvent.click(screen.getByRole('button', { name: 'Close panel' }));
        expect(onClose).toHaveBeenCalledOnce();
    });

    it('leaves the page usable without a backdrop', async () => {
        const { trigger } = await openPanel(false);
        await new Promise((resolve) => setTimeout(resolve));
        fireEvent.pointerDown(trigger);
        trigger.focus();
        expect(document.activeElement).toBe(trigger);
        expect(screen.getByRole('dialog')).toBeTruthy();
    });

    it('without a backdrop, leaves Escape to a field of the page, and closes from elsewhere in the page', async () => {
        renderWithProviders(<input aria-label="Page field" />);
        const { trigger, onClose } = await openPanel(false);
        screen.getByRole('textbox', { name: 'Page field' }).focus();
        pressEscape();
        expect(onClose).not.toHaveBeenCalled();

        trigger.focus();
        pressEscape();
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    });

    it.each([true, false])('stays open on Escape while the user types in it (backdrop: %s)', async (backdrop) => {
        const { onClose } = await openPanel(backdrop);
        screen.getByRole('textbox', { name: 'Name' }).focus();
        pressEscape();
        expect(onClose).not.toHaveBeenCalled();
    });

    it('closes on Escape from a checkbox, which takes no text', async () => {
        const { onClose } = await openPanel(true);
        screen.getByRole('checkbox', { name: 'Enabled' }).focus();
        pressEscape();
        expect(onClose).toHaveBeenCalledOnce();
    });

    it('with a backdrop, closes before the panel that it opened over', async () => {
        function Nested() {
            const [open, setOpen] = useState(false);
            return (
                <>
                    <button type="button" onClick={() => setOpen(true)}>
                        Interaction
                    </button>
                    <SidePanel isOpen={open} onClose={() => setOpen(false)} title="Inner" backdrop>
                        Inside
                    </SidePanel>
                </>
            );
        }
        const onClose = vi.fn();
        renderWithProviders(
            <SidePanel isOpen onClose={onClose} title="Outer" backdrop>
                <Nested />
            </SidePanel>,
        );
        const row = await screen.findByRole('button', { name: 'Interaction' });
        row.focus();
        fireEvent.click(row);
        const inner = await screen.findByRole('dialog', { name: 'Inner' });
        await waitFor(() => expect(document.activeElement).toBe(inner));

        pressEscape();
        await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Inner' })).toBeNull());
        expect(onClose).not.toHaveBeenCalled();
        await waitFor(() => expect(document.activeElement).toBe(row));
        pressEscape();
        expect(onClose).toHaveBeenCalledOnce();
    });

    it('reports the width it has on a small screen', async () => {
        const width = window.innerWidth;
        window.innerWidth = 400;
        try {
            const { panel } = await openPanel();
            const handle = screen.getByRole('separator', { name: 'Resize panel' });
            expect(handle.getAttribute('aria-valuenow')).toBe('360');
            fireEvent.keyDown(handle, { key: 'Home' });

            window.innerWidth = 1024;
            fireEvent(window, new Event('resize'));
            expect(handle.getAttribute('aria-valuenow')).toBe('480');
            expect(panel.style.width).toBe('480px');
        } finally {
            window.innerWidth = width;
        }
    });

    it('closes the preview docked in it first, wherever the focus is in the panel', async () => {
        const close = { panel: vi.fn(), preview: vi.fn() };
        renderWithProviders(
            <SidePanel isOpen onClose={close.panel} title="Runs" backdrop>
                <button type="button">Run 1</button>
                <PagePanel onClose={close.preview}>Preview</PagePanel>
            </SidePanel>,
        );
        fireEvent.keyDown(await screen.findByRole('button', { name: 'Run 1' }), { key: 'Escape' });
        expect(close.preview).toHaveBeenCalledTimes(1);
        expect(close.panel).not.toHaveBeenCalled();
    });

    it('without a backdrop, leaves Tab to the browser, and Escape to what used it first', async () => {
        const { panel, onClose } = await openPanel(false);
        await waitFor(() => expect(document.activeElement).toBe(panel));
        // `fireEvent` returns false for an event whose default was prevented.
        expect(fireEvent.keyDown(panel, { key: 'Tab' })).toBe(true);
        const useEscape = (event: Event) => event.preventDefault();
        panel.addEventListener('keydown', useEscape);
        pressEscape();
        expect(onClose).not.toHaveBeenCalled();
        panel.removeEventListener('keydown', useEscape);
        pressEscape();
        expect(onClose).toHaveBeenCalledTimes(1);
    });

    it('of two panels beside the page, Escape closes the one with the focus, else the last one', async () => {
        const close = { first: vi.fn(), second: vi.fn() };
        renderWithProviders(
            <>
                <SidePanel isOpen onClose={close.first} title="First">
                    Content
                </SidePanel>
                <SidePanel isOpen onClose={close.second} title="Second">
                    Content
                </SidePanel>
            </>,
        );
        const first = await screen.findByRole('dialog', { name: 'First' });
        fireEvent.keyDown(document.body, { key: 'Escape' });
        expect([close.first.mock.calls.length, close.second.mock.calls.length]).toEqual([0, 1]);
        fireEvent.keyDown(first, { key: 'Escape' });
        expect([close.first.mock.calls.length, close.second.mock.calls.length]).toEqual([1, 1]);
    });

    it('with a preview docked in the page, Escape closes the last one opened, and only the preview from a field', async () => {
        const close = { panel: vi.fn(), preview: vi.fn() };
        const page = (hasPreview: boolean) => (
            <>
                <input aria-label="Search" />
                {hasPreview && <PagePanel onClose={close.preview}>Docked</PagePanel>}
                <SidePanel isOpen onClose={close.panel} title="Assistant">
                    Content
                </SidePanel>
            </>
        );
        const { rerender } = renderWithProviders(page(false));
        const panel = await screen.findByRole('dialog', { name: 'Assistant' });
        rerender(page(true));
        fireEvent.keyDown(document.body, { key: 'Escape' });
        fireEvent.keyDown(screen.getByRole('textbox', { name: 'Search' }), { key: 'Escape' });
        expect(close.preview).toHaveBeenCalledTimes(2);
        expect(close.panel).not.toHaveBeenCalled();
        fireEvent.keyDown(panel, { key: 'Escape' });
        expect(close.panel).toHaveBeenCalledTimes(1);
    });

    it('is named by aria-label when it has no title', async () => {
        renderWithProviders(
            <SidePanel isOpen onClose={() => undefined} aria-label="Navigation">
                Content
            </SidePanel>,
        );
        expect(await screen.findByRole('dialog', { name: 'Navigation' })).toBeTruthy();
    });

    // jsdom is 1024 px wide, which leaves 960 px for the panel.
    it.each([
        ['right', 'ArrowLeft', 'ArrowRight'],
        ['left', 'ArrowRight', 'ArrowLeft'],
    ] as const)(
        'resizes on the %s side with the keyboard, by clicks and by dragging',
        async (side, wider, narrower) => {
            renderWithProviders(
                <SidePanel isOpen onClose={vi.fn()} title="Example" side={side} panelWidth={600}>
                    Content
                </SidePanel>,
            );
            const handle = await screen.findByRole('separator', { name: 'Resize panel' });
            const width = () => Number(handle.getAttribute('aria-valuenow'));

            fireEvent.keyDown(handle, { key: wider });
            expect(width()).toBe(640);
            fireEvent.keyDown(handle, { key: narrower });
            expect(width()).toBe(600);

            for (const expected of [760, 920, 960, 480]) {
                fireEvent.click(handle);
                expect(width()).toBe(expected);
            }

            fireEvent.pointerDown(handle, { button: 0, clientX: 500 });
            fireEvent.pointerMove(document, { clientX: side === 'right' ? 400 : 600 });
            fireEvent.pointerUp(document);
            expect(width()).toBe(580);
            // The click that ends the drag.
            fireEvent.click(handle);
            expect(width()).toBe(580);
        },
    );
});
