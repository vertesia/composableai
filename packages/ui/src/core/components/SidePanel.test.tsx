import { fireEvent, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../__tests__/test-utils.js';
import { SidePanel } from './SidePanel.js';

function Harness({ backdrop }: { backdrop?: boolean }) {
    const [open, setOpen] = useState(false);
    return (
        <>
            <button type="button" onClick={() => setOpen(true)}>
                Details
            </button>
            <SidePanel isOpen={open} onClose={() => setOpen(false)} title="Example" backdrop={backdrop}>
                <input aria-label="Name" />
                <input aria-label="Inline" data-handles-escape />
            </SidePanel>
        </>
    );
}

async function openPanel(backdrop?: boolean) {
    renderWithProviders(<Harness backdrop={backdrop} />);
    const trigger = screen.getByRole('button', { name: 'Details' });
    trigger.focus();
    fireEvent.click(trigger);
    return { trigger, panel: await screen.findByRole('dialog', { name: 'Example' }) };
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

    it('leaves the page usable without a backdrop', async () => {
        const { trigger } = await openPanel(false);
        await new Promise((resolve) => setTimeout(resolve));
        fireEvent.pointerDown(trigger);
        trigger.focus();
        expect(document.activeElement).toBe(trigger);
        expect(screen.getByRole('dialog')).toBeTruthy();
    });

    it('leaves Escape to a field that uses it', async () => {
        await openPanel();
        screen.getByRole('textbox', { name: 'Inline' }).focus();
        pressEscape();
        expect(screen.getByRole('dialog').getAttribute('data-state')).toBe('open');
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
