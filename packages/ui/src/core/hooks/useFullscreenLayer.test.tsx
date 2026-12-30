import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { type ReactNode, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useCloseOnEscape } from '../components/libs/escapePanels.js';
import { Modal, ModalTitle } from '../components/shadcn/modal/dialog.js';
import { PortalContainerContext } from './PortalContainerProvider.js';
import { useFullscreenLayer } from './useFullscreenLayer.js';

function Layer({ onClose, children }: { onClose: () => void; children?: ReactNode }) {
    const ref = useRef<HTMLDivElement>(null);
    return (
        <div ref={ref} {...useFullscreenLayer(ref, { label: 'Layer', onClose })}>
            <input aria-label="Edited" data-handles-escape />
            <input aria-label="Field" />
            {children}
        </div>
    );
}

function Page() {
    const [isOpen, setIsOpen] = useState(false);
    return (
        <>
            <button type="button" onClick={() => setIsOpen(true)}>
                Open
            </button>
            <div data-over-layers data-testid="live">
                <button type="button">In a message</button>
            </div>
            {isOpen && <Layer onClose={() => setIsOpen(false)} />}
        </>
    );
}

const open = (button: HTMLElement) => {
    button.focus();
    fireEvent.click(button);
};

afterEach(() => {
    cleanup();
    document.body.replaceChildren();
});

describe('useFullscreenLayer', () => {
    it('makes the page behind inert, and gives the focus back on Escape', () => {
        render(<Page />);
        const button = screen.getByText('Open');
        open(button);
        const layer = screen.getByRole('dialog', { name: 'Layer' });
        expect(document.activeElement).toBe(layer);
        expect(button.closest('[inert]')).not.toBeNull();
        expect(layer.closest('[inert]')).toBeNull();

        fireEvent.keyDown(layer, { key: 'Escape' });
        expect(screen.queryByRole('dialog')).toBeNull();
        expect(button.closest('[inert]')).toBeNull();
        expect(document.activeElement).toBe(button);
    });

    it('keeps the messages, those already there too', () => {
        render(<Page />);
        open(screen.getByText('Open'));
        expect(screen.getByTestId('live').closest('[inert]')).toBeNull();
        expect(screen.getByText('In a message').closest('[inert]')).toBeNull();
    });

    it('closes on Escape after its focused control is gone, and inside a modal, which stays open', () => {
        const onClose = vi.fn();
        const onCloseModal = vi.fn();
        render(
            <Modal isOpen onClose={onCloseModal}>
                <ModalTitle>Modal</ModalTitle>
                <Layer onClose={onClose} />
            </Modal>,
        );
        fireEvent.keyDown(screen.getByLabelText('Field'), { key: 'Escape' });
        expect(onClose).toHaveBeenCalledTimes(1);
        // The modal takes the focus.
        fireEvent.keyDown(screen.getByRole('dialog', { name: 'Modal' }), { key: 'Escape' });
        expect(onClose).toHaveBeenCalledTimes(2);
        expect(onCloseModal).not.toHaveBeenCalled();
    });

    it('closes before the layer around it, also when the focus is on neither', () => {
        const onClose = vi.fn();
        const onCloseAround = vi.fn();
        render(
            <Layer onClose={onCloseAround}>
                <Layer onClose={onClose} />
            </Layer>,
        );
        fireEvent.keyDown(document.body, { key: 'Escape' });
        expect(onClose).toHaveBeenCalledOnce();
        expect(onCloseAround).not.toHaveBeenCalled();
    });

    it('takes a panel around it out of the order of Tab while it is open', () => {
        const page = (isOpen: boolean) => (
            // biome-ignore lint/a11y/noNoninteractiveTabindex: as the panel of a tab
            <div tabIndex={0} data-testid="panel">
                {isOpen && <Layer onClose={() => {}} />}
            </div>
        );
        const { rerender } = render(page(true));
        expect(screen.getByTestId('panel').tabIndex).toBe(-1);
        rerender(page(false));
        expect(screen.getByTestId('panel').tabIndex).toBe(0);
    });

    it('closes on Escape in a message, before the panel behind it', () => {
        const onClosePanel = vi.fn();
        function Panel() {
            const ref = useRef<HTMLDivElement>(null);
            useCloseOnEscape(ref, onClosePanel);
            return <div ref={ref} />;
        }
        render(
            <>
                <Panel />
                <Page />
            </>,
        );
        open(screen.getByText('Open'));
        fireEvent.keyDown(screen.getByText('In a message'), { key: 'Escape' });
        expect(screen.queryByRole('dialog')).toBeNull();
        expect(onClosePanel).not.toHaveBeenCalled();
        fireEvent.keyDown(screen.getByText('In a message'), { key: 'Escape' });
        expect(onClosePanel).toHaveBeenCalledOnce();
    });

    it('leaves Escape to a field that uses it, and not to the others', () => {
        const onClose = vi.fn();
        render(<Layer onClose={onClose} />);
        fireEvent.keyDown(screen.getByLabelText('Edited'), { key: 'Escape' });
        expect(onClose).not.toHaveBeenCalled();
        fireEvent.keyDown(screen.getByLabelText('Field'), { key: 'Escape' });
        expect(onClose).toHaveBeenCalledOnce();
    });

    it('covers the page in and around a shadow root', () => {
        const host = document.body.appendChild(document.createElement('div'));
        const outside = document.body.appendChild(document.createElement('button'));
        const root = host.attachShadow({ mode: 'open' });
        render(createPortal(<Page />, root as unknown as Element));
        const button = root.querySelector('button') as HTMLButtonElement;
        open(button);
        expect(root.activeElement?.getAttribute('aria-label')).toBe('Layer');
        expect(button.hasAttribute('inert')).toBe(true);
        expect(outside.hasAttribute('inert')).toBe(true);
        expect(host.hasAttribute('inert')).toBe(false);

        fireEvent.keyDown(root.activeElement as Element, { key: 'Escape' });
        expect(root.activeElement).toBe(button);
        expect(outside.hasAttribute('inert')).toBe(false);
    });

    it('keeps the container of its popups, in a shadow root of its own', () => {
        const host = document.body.appendChild(document.createElement('div'));
        const popups = host.attachShadow({ mode: 'open' }).appendChild(document.createElement('div'));
        render(
            <PortalContainerContext.Provider value={popups}>
                <Page />
            </PortalContainerContext.Provider>,
        );
        open(screen.getByText('Open'));
        expect(host.closest('[inert]')).toBeNull();
        expect(popups.closest('[inert]')).toBeNull();
    });
});
