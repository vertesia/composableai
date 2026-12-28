import { fireEvent, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { renderWithProviders } from '../../../../__tests__/test-utils.js';
import { ConfirmModal } from './ConfirmModal.js';
import { Modal, ModalBody, ModalFooter, ModalTitle } from './dialog.js';

describe('Modal', () => {
    it('moves focus into the dialog when it opens', async () => {
        function Harness() {
            const [open, setOpen] = useState(false);
            return (
                <>
                    <button type="button" onClick={() => setOpen(true)}>
                        Open modal
                    </button>
                    <Modal isOpen={open} onClose={() => setOpen(false)} noCloseButton>
                        <ModalTitle>Example modal</ModalTitle>
                        <ModalBody>
                            <input aria-label="Modal input" />
                        </ModalBody>
                    </Modal>
                </>
            );
        }

        renderWithProviders(<Harness />);
        const trigger = screen.getByRole('button', { name: 'Open modal' });
        trigger.focus();
        fireEvent.click(trigger);

        const dialog = await screen.findByRole('dialog', { name: 'Example modal' });
        await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true));
        expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'Modal input' }));
    });

    it('renders no placeholder description, and links a real one only while open', async () => {
        const { rerender } = renderWithProviders(
            <Modal isOpen={false} onClose={() => undefined} description="Pick a file to upload">
                <ModalTitle>Upload</ModalTitle>
            </Modal>,
        );
        // Closed: nothing of the modal is in the page for a screen reader to read.
        expect(screen.queryByText('Pick a file to upload')).toBeNull();

        rerender(
            <Modal isOpen onClose={() => undefined} description="Pick a file to upload">
                <ModalTitle>Upload</ModalTitle>
            </Modal>,
        );
        const dialog = await screen.findByRole('dialog', { name: 'Upload' });
        const description = screen.getByText('Pick a file to upload');
        expect(dialog.getAttribute('aria-describedby')).toBe(description.id);

        rerender(
            <Modal isOpen onClose={() => undefined}>
                <ModalTitle>Upload</ModalTitle>
            </Modal>,
        );
        await waitFor(() => expect(screen.getByRole('dialog').hasAttribute('aria-describedby')).toBe(false));
        expect(screen.queryByText('Modal Description')).toBeNull();
    });

    // The close button came first and took the focus on opening, which opened its tooltip.
    it('gives the opening focus to the content, not to the close button, which has no tooltip', async () => {
        renderWithProviders(
            <Modal isOpen onClose={() => {}}>
                <ModalTitle>Example modal</ModalTitle>
                <ModalBody>
                    <input aria-label="Modal input" />
                </ModalBody>
            </Modal>,
        );

        const input = await screen.findByRole('textbox', { name: 'Modal input' });
        await waitFor(() => expect(document.activeElement).toBe(input));
        const close = screen.getByRole('button', { name: 'Close' });
        expect(close.getAttribute('title')).toBeNull();
        expect(close.getAttribute('data-variant')).toBe('ghost');
    });
});

describe('Modal height', () => {
    // A later `grid` class kept the modal a grid: the whole modal scrolled, not its body. jsdom has no layout, so the
    // classes that make it are checked.
    it('is a column whose body scrolls between a fixed title and footer', async () => {
        renderWithProviders(
            <Modal isOpen onClose={() => {}}>
                <ModalTitle>Example modal</ModalTitle>
                <ModalBody>Long content</ModalBody>
                <ModalFooter>
                    <button type="button">Save</button>
                </ModalFooter>
            </Modal>,
        );
        const dialog = await screen.findByRole('dialog');
        const classes = dialog.className.split(' ');
        expect(classes).toContain('flex');
        expect(classes).toContain('flex-col');
        expect(classes).not.toContain('grid');
        const body = screen.getByText('Long content');
        expect(body.className.split(' ')).toEqual(expect.arrayContaining(['min-h-0', 'flex-1', 'overflow-y-auto']));
    });
});

describe('ConfirmModal', () => {
    // It put Confirm before Cancel, the reverse of every other modal.
    it('puts Cancel before the action, as every modal does', async () => {
        renderWithProviders(
            <ConfirmModal title="Remove?" content="Gone for good." isOpen onConfirm={() => {}} onCancel={() => {}} />,
        );
        const dialog = await screen.findByRole('dialog');
        const labels = Array.from(dialog.querySelectorAll('button'))
            .map((button) => button.textContent?.trim())
            .filter((label) => label === 'Cancel' || label === 'Confirm');
        expect(labels).toEqual(['Cancel', 'Confirm']);
        // The footer's buttons are large, as the page header's.
        expect(screen.getByRole('button', { name: 'Cancel' }).getAttribute('data-size')).toBe('lg');
    });
});
