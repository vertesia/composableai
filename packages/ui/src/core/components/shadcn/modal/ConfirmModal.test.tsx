import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../../../__tests__/test-utils.js';
import { ConfirmModal } from './ConfirmModal.js';

function deferred() {
    let resolve!: () => void;
    let reject!: (reason: unknown) => void;
    const promise = new Promise<void>((res, rej) => {
        resolve = res;
        reject = rej;
    });
    return { promise, resolve, reject };
}

function renderModal(
    props: Pick<ComponentProps<typeof ConfirmModal>, 'onConfirm' | 'isLoading' | 'noCloseButton'> & {
        onCancel?: () => void;
    },
) {
    const onCancel = props.onCancel ?? vi.fn();
    renderWithProviders(
        <ConfirmModal
            isOpen
            title="Promote Version"
            content="Promote this version?"
            onConfirm={props.onConfirm}
            onCancel={onCancel}
            isLoading={props.isLoading}
            noCloseButton={props.noCloseButton}
        />,
    );
    return {
        onCancel,
        confirm: () => screen.getByRole('button', { name: 'Confirm' }),
        cancel: () => screen.getByRole('button', { name: 'Cancel' }),
    };
}

describe('ConfirmModal', () => {
    it('shows a pending onConfirm in flight and runs it only once', async () => {
        const action = deferred();
        const onConfirm = vi.fn(() => action.promise);
        const { confirm } = renderModal({ onConfirm });

        fireEvent.click(confirm());
        fireEvent.click(confirm());

        expect(onConfirm).toHaveBeenCalledTimes(1);
        expect(confirm()).toHaveProperty('disabled', true);

        await act(async () => action.resolve());

        await waitFor(() => expect(confirm()).toHaveProperty('disabled', false));
    });

    // An action that never settles must not trap the user in the modal.
    it('can still be cancelled while the action is in flight', () => {
        const onConfirm = vi.fn(() => new Promise<void>(() => undefined));
        const { confirm, cancel, onCancel } = renderModal({ onConfirm });

        fireEvent.click(confirm());
        expect(cancel()).toHaveProperty('disabled', false);
        fireEvent.click(cancel());
        expect(onCancel).toHaveBeenCalledTimes(1);
    });

    it('ends the pending state when onConfirm rejects, without an unhandled rejection', async () => {
        const unhandled = vi.fn();
        process.on('unhandledRejection', unhandled);
        try {
            const onConfirm = vi.fn(() => Promise.reject(new Error('conflict')));
            const { confirm } = renderModal({ onConfirm });

            fireEvent.click(confirm());
            await waitFor(() => expect(confirm()).toHaveProperty('disabled', false));
            await new Promise((resolve) => setTimeout(resolve, 0));
            expect(unhandled).not.toHaveBeenCalled();
        } finally {
            process.off('unhandledRejection', unhandled);
        }
    });

    it('allows another attempt once a failed action has been reported', async () => {
        const action = deferred();
        const onConfirm = vi.fn(() => action.promise.catch(() => undefined));
        const { confirm } = renderModal({ onConfirm });

        fireEvent.click(confirm());
        expect(confirm()).toHaveProperty('disabled', true);
        await act(async () => action.reject(new Error('conflict')));

        await waitFor(() => expect(confirm()).toHaveProperty('disabled', false));
        fireEvent.click(confirm());
        expect(onConfirm).toHaveBeenCalledTimes(2);
    });

    it('ignores confirms, but not a cancel, while the caller reports it is loading', () => {
        const onConfirm = vi.fn();
        const { confirm, cancel, onCancel } = renderModal({ onConfirm, isLoading: true });

        expect(confirm()).toHaveProperty('disabled', true);
        fireEvent.click(confirm());
        expect(onConfirm).not.toHaveBeenCalled();
        fireEvent.click(cancel());
        expect(onCancel).toHaveBeenCalledTimes(1);
    });

    it('closes on cancel when nothing is in flight', () => {
        const { cancel, onCancel } = renderModal({ onConfirm: vi.fn() });
        fireEvent.click(cancel());
        expect(onCancel).toHaveBeenCalledTimes(1);
    });

    it('shows the close button at the top unless asked not to', () => {
        const { unmount } = renderWithProviders(
            <ConfirmModal isOpen title="Promote Version" content="Promote?" onConfirm={vi.fn()} onCancel={vi.fn()} />,
        );
        expect(screen.getByRole('button', { name: 'Close' })).toBeTruthy();
        unmount();

        const { cancel } = renderModal({ onConfirm: vi.fn(), noCloseButton: true });
        expect(screen.queryByRole('button', { name: 'Close' })).toBeNull();
        expect(cancel()).toBeTruthy();
    });
});
