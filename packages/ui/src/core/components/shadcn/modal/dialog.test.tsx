import { fireEvent, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../../../__tests__/test-utils.js';
import { SimpleCombobox } from '../../ComboBox.js';
import { Command, CommandInput } from '../command.js';
import { Popover, PopoverContent, PopoverTrigger } from '../popover.js';
import { ConfirmModal } from './ConfirmModal.js';
import { Modal, ModalBody, ModalFooter, ModalTitle } from './dialog.js';

describe('Modal', () => {
    const pressEscape = () => fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });

    it('gives the focus back to what opened it, also past a field that takes it at once', async () => {
        function Harness() {
            const [open, setOpen] = useState(false);
            return (
                <>
                    <button type="button" onClick={() => setOpen(true)}>
                        Rename
                    </button>
                    <Modal isOpen={open} onClose={() => setOpen(false)}>
                        <ModalTitle>Rename the file</ModalTitle>
                        {/* biome-ignore lint/a11y/noAutofocus: the case under test */}
                        <input aria-label="Name" autoFocus />
                    </Modal>
                </>
            );
        }
        renderWithProviders(<Harness />);
        const trigger = screen.getByRole('button', { name: 'Rename' });
        trigger.focus();
        fireEvent.click(trigger);
        await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'Name' })));

        pressEscape();
        await waitFor(() => expect(document.activeElement).toBe(trigger));
    });

    it('gives the focus back to the button of the popover that opened it', async () => {
        function Harness() {
            const [open, setOpen] = useState<'popover' | 'modal'>();
            return (
                <>
                    <Popover open={open === 'popover'} onOpenChange={(isOpen) => isOpen && setOpen('popover')}>
                        <PopoverTrigger asChild>
                            <button type="button">Notifications</button>
                        </PopoverTrigger>
                        <PopoverContent>
                            <button type="button" onClick={() => setOpen('modal')}>
                                Settings
                            </button>
                        </PopoverContent>
                    </Popover>
                    <Modal isOpen={open === 'modal'} onClose={() => setOpen(undefined)}>
                        <ModalTitle>Notification settings</ModalTitle>
                    </Modal>
                </>
            );
        }
        renderWithProviders(<Harness />);
        const trigger = screen.getByRole('button', { name: 'Notifications' });
        fireEvent.click(trigger);
        const settings = await screen.findByRole('button', { name: 'Settings' });
        settings.focus();
        fireEvent.click(settings);
        await screen.findByRole('dialog', { name: 'Notification settings' });
        pressEscape();
        await waitFor(() => expect(document.activeElement).toBe(trigger));
    });

    it('gives the focus back to the button of the menu that opened it', async () => {
        const modal = (isOpen: boolean) => (
            <>
                <button type="button" id="more">
                    More
                </button>
                {!isOpen && (
                    <div role="menu" aria-labelledby="more">
                        <button type="button" role="menuitem">
                            Delete
                        </button>
                    </div>
                )}
                <Modal isOpen={isOpen} onClose={() => undefined}>
                    <ModalTitle>Delete the file</ModalTitle>
                </Modal>
            </>
        );
        const { rerender } = renderWithProviders(modal(false));
        screen.getByRole('menuitem').focus();
        rerender(modal(true));
        await screen.findByRole('dialog');

        rerender(
            <>
                <button type="button" id="more">
                    More
                </button>
                <Modal isOpen={false} onClose={() => undefined}>
                    <ModalTitle>Delete the file</ModalTitle>
                </Modal>
            </>,
        );
        await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'More' })));
    });

    it.each([
        [false, 1],
        [true, 0],
    ])('with disableCloseOnClickOutside: %s, a click outside closes it %s times', async (disabled, times) => {
        const onClose = vi.fn();
        renderWithProviders(
            <Modal isOpen onClose={onClose} disableCloseOnClickOutside={disabled}>
                <ModalTitle>Edit</ModalTitle>
            </Modal>,
        );
        await screen.findByRole('dialog');
        // Radix listens to clicks outside from the next task on, and handles them after the event.
        await new Promise((resolve) => setTimeout(resolve));
        fireEvent.pointerDown(document.body);
        fireEvent.click(document.body);
        await new Promise((resolve) => setTimeout(resolve));
        expect(onClose).toHaveBeenCalledTimes(times);
    });

    it.each(['a popup of an editor', 'the list of a ComboBox'])('stays open on a click in %s', async (popup) => {
        const onClose = vi.fn();
        renderWithProviders(
            <>
                {/* As the popups of an editor: React does not render it in the modal. */}
                <div data-dialog-popup>Diagnostic</div>
                <Modal isOpen onClose={onClose}>
                    <ModalTitle>Edit</ModalTitle>
                    <SimpleCombobox options={['Vue']} aria-label="Framework" />
                </Modal>
            </>,
        );
        await screen.findByRole('dialog');
        await new Promise((resolve) => setTimeout(resolve));
        const isList = popup === 'the list of a ComboBox';
        if (isList) fireEvent.click(screen.getByRole('button', { name: 'Show options' }));
        const target = isList ? await screen.findByRole('option', { hidden: true }) : screen.getByText('Diagnostic');
        expect(target.isConnected).toBe(true);
        fireEvent.pointerDown(target);
        fireEvent.click(target);
        await new Promise((resolve) => setTimeout(resolve));
        expect(onClose).not.toHaveBeenCalled();
        if (isList) expect(screen.getByRole<HTMLInputElement>('combobox').value).toBe('Vue');
    });

    it('with disableCloseOnClickOutside, closes on Escape', async () => {
        const onClose = vi.fn();
        renderWithProviders(
            <Modal isOpen onClose={onClose} disableCloseOnClickOutside>
                <ModalTitle>Edit</ModalTitle>
            </Modal>,
        );
        await screen.findByRole('dialog');

        pressEscape();
        expect(onClose).toHaveBeenCalledTimes(1);
    });

    it('stays open on Escape when it offers no way to close', async () => {
        const onClose = vi.fn();
        renderWithProviders(
            <Modal isOpen onClose={onClose} disableCloseOnClickOutside noCloseButton>
                <ModalTitle>Saving</ModalTitle>
            </Modal>,
        );
        await screen.findByRole('dialog');
        pressEscape();
        expect(onClose).not.toHaveBeenCalled();
    });

    it('leaves Escape to a field that uses it', async () => {
        const onClose = vi.fn();
        renderWithProviders(
            <Modal isOpen onClose={onClose}>
                <ModalTitle>Edit</ModalTitle>
                <input aria-label="Inline name" data-handles-escape />
            </Modal>,
        );
        await screen.findByRole('dialog');
        screen.getByRole('textbox', { name: 'Inline name' }).focus();
        pressEscape();
        expect(onClose).not.toHaveBeenCalled();
    });

    it.each([
        ['open', 0],
        ['closed', 1],
    ])('with the search box of a read-only editor %s, Escape closes it %s times', async (search, times) => {
        const onClose = vi.fn();
        renderWithProviders(
            <Modal isOpen onClose={onClose}>
                <ModalTitle>Source</ModalTitle>
                {/* The classes of Monaco. */}
                <div className="monaco-editor">
                    <textarea aria-label="Code" readOnly />
                    <div className={`find-widget ${search === 'open' ? 'visible' : ''}`} />
                </div>
            </Modal>,
        );
        (await screen.findByRole('textbox', { name: 'Code' })).focus();
        pressEscape();
        expect(onClose).toHaveBeenCalledTimes(times);
    });

    it('closes on Escape from the search field of a command list', async () => {
        const onClose = vi.fn();
        renderWithProviders(
            <Modal isOpen onClose={onClose}>
                <ModalTitle>Go to</ModalTitle>
                <Command>
                    <CommandInput placeholder="Search pages" />
                </Command>
            </Modal>,
        );
        (await screen.findByPlaceholderText('Search pages')).focus();
        pressEscape();
        expect(onClose).toHaveBeenCalledOnce();
    });

    it('calls onClose once from the close button', async () => {
        const onClose = vi.fn();
        renderWithProviders(
            <Modal isOpen onClose={onClose}>
                <ModalTitle>Edit</ModalTitle>
            </Modal>,
        );
        fireEvent.click(await screen.findByRole('button', { name: 'Close' }));
        expect(onClose).toHaveBeenCalledTimes(1);
    });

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
