import { fireEvent, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../../__tests__/test-utils.js';
import { CreateCollectionModal } from './CreateCollection.js';

const create = vi.fn();

vi.mock('@vertesia/ui/session', () => ({
    useUserSession: () => ({ client: { store: { collections: { create } } } }),
}));
vi.mock('@vertesia/ui/router', () => ({ useNavigate: () => vi.fn() }));
// The type pickers load the project's types: not what this test is about.
vi.mock('../types/SelectContentType', () => ({ SelectContentType: () => null }));

function renderModal() {
    const onClose = vi.fn();
    renderWithProviders(<CreateCollectionModal isOpen onClose={onClose} />);
    return onClose;
}

describe('CreateCollectionModal', () => {
    // It had Create alone in the footer, enabled with no name (a toast then asked for one), and no Cancel.
    it('has Cancel and Create, Create waiting for a name', async () => {
        const onClose = renderModal();
        await screen.findByRole('dialog', { name: 'Create collection' });

        expect(screen.getByRole('button', { name: 'Create' }).hasAttribute('disabled')).toBe(true);
        fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
        expect(onClose).toHaveBeenCalled();
    });

    it('creates on Enter in the name field', async () => {
        create.mockResolvedValueOnce({ id: 'c1', name: 'Birds' });
        const onClose = renderModal();
        const name = await screen.findByRole('textbox', { name: /Name/ });

        fireEvent.change(name, { target: { value: '  Birds ' } });
        fireEvent.submit(name.closest('form') as HTMLFormElement);

        await waitFor(() => expect(onClose).toHaveBeenCalled());
        expect(create).toHaveBeenCalledWith(expect.objectContaining({ name: 'Birds', dynamic: false }));
    });

    it('stays open with a short sentence when the creation fails', async () => {
        create.mockRejectedValueOnce(new Error('E11000 duplicate key'));
        const onClose = renderModal();
        const name = await screen.findByRole('textbox', { name: /Name/ });

        fireEvent.change(name, { target: { value: 'Birds' } });
        fireEvent.click(screen.getByRole('button', { name: 'Create' }));

        expect(await screen.findByRole('alert')).toBeTruthy();
        expect(screen.getByRole('alert').textContent).toBe('Failed to create collection');
        expect(onClose).not.toHaveBeenCalled();
    });
});
