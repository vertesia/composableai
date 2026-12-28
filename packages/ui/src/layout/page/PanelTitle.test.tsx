import { cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../__tests__/test-utils.js';
import { PanelTitle } from './PanelTitle.js';

afterEach(() => {
    cleanup();
});

describe('PanelTitle', () => {
    it('renders a plain heading without onRename', () => {
        renderWithProviders(<PanelTitle>Petit moineau</PanelTitle>);
        expect(screen.getByRole('heading', { level: 2, name: 'Petit moineau' })).toBeTruthy();
        expect(screen.queryByRole('button')).toBeNull();
    });

    it('edits in a text area and saves with Enter, without a new line', async () => {
        const onRename = vi.fn().mockResolvedValue(undefined);
        const user = userEvent.setup();
        renderWithProviders(<PanelTitle onRename={onRename}>Petit moineau</PanelTitle>);

        await user.click(screen.getByRole('button', { name: /Petit moineau/ }));
        const field = screen.getByRole('textbox', { name: 'Title' });
        expect(field.tagName).toBe('TEXTAREA');

        await user.clear(field);
        await user.type(field, 'Moineau domestique{Enter}');

        expect(onRename).toHaveBeenCalledWith('Moineau domestique');
        await waitFor(() => expect(screen.queryByRole('textbox')).toBeNull());
    });

    it('keeps the editor open with the error when the save fails', async () => {
        const onRename = vi.fn().mockRejectedValue(new Error('Forbidden'));
        const user = userEvent.setup();
        renderWithProviders(<PanelTitle onRename={onRename}>Petit moineau</PanelTitle>);

        await user.click(screen.getByRole('button', { name: /Petit moineau/ }));
        await user.type(screen.getByRole('textbox', { name: 'Title' }), ' 2{Enter}');

        expect(await screen.findByText('Forbidden')).toBeTruthy();
        expect(screen.getByRole('textbox', { name: 'Title' })).toBeTruthy();
    });
});
