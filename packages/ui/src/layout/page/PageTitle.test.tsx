import { cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../__tests__/test-utils.js';
import { PageTitle } from './PageTitle.js';

vi.mock('@vertesia/ui/router', () => ({
    usePageTitle: vi.fn(),
}));

afterEach(() => {
    cleanup();
});

function renderEditable(onRename = vi.fn().mockResolvedValue(undefined)) {
    renderWithProviders(<PageTitle onRename={onRename}>Penna</PageTitle>);
    return { onRename, user: userEvent.setup() };
}

describe('PageTitle', () => {
    it('renders a plain heading without onRename', () => {
        renderWithProviders(<PageTitle>Content Objects</PageTitle>);
        expect(screen.getByRole('heading', { level: 1, name: 'Content Objects' })).toBeTruthy();
        expect(screen.queryByRole('button')).toBeNull();
    });

    it('opens the editor on click and saves with Enter', async () => {
        const { onRename, user } = renderEditable();
        await user.click(screen.getByRole('button', { name: /Penna/ }));
        const input = screen.getByRole('textbox', { name: 'Title' });
        expect((input as HTMLInputElement).value).toBe('Penna');

        await user.clear(input);
        await user.type(input, 'Penna QA{Enter}');

        expect(onRename).toHaveBeenCalledWith('Penna QA');
        await waitFor(() => expect(screen.queryByRole('textbox')).toBeNull());
    });

    it('cancels with Escape without saving', async () => {
        const { onRename, user } = renderEditable();
        await user.click(screen.getByRole('button', { name: /Penna/ }));
        await user.type(screen.getByRole('textbox', { name: 'Title' }), ' changed{Escape}');

        expect(onRename).not.toHaveBeenCalled();
        expect(screen.getByRole('heading', { level: 1 }).textContent).toContain('Penna');
    });

    it('cancels with the Cancel button without saving on blur', async () => {
        const { onRename, user } = renderEditable();
        await user.click(screen.getByRole('button', { name: /Penna/ }));
        await user.type(screen.getByRole('textbox', { name: 'Title' }), ' changed');
        await user.click(screen.getByRole('button', { name: 'Cancel' }));

        expect(onRename).not.toHaveBeenCalled();
        expect(screen.queryByRole('textbox')).toBeNull();
    });

    it('does not save an empty or unchanged name', async () => {
        const { onRename, user } = renderEditable();
        await user.click(screen.getByRole('button', { name: /Penna/ }));
        await user.type(screen.getByRole('textbox', { name: 'Title' }), '{Enter}');
        await user.click(screen.getByRole('button', { name: /Penna/ }));
        await user.clear(screen.getByRole('textbox', { name: 'Title' }));
        await user.keyboard('{Enter}');

        expect(onRename).not.toHaveBeenCalled();
    });

    it('stays open and shows the error when saving fails', async () => {
        const { user } = renderEditable(vi.fn().mockRejectedValue(new Error('Name already taken')));
        await user.click(screen.getByRole('button', { name: /Penna/ }));
        const input = screen.getByRole('textbox', { name: 'Title' });
        await user.type(input, ' 2{Enter}');

        expect(await screen.findByText('Name already taken')).toBeTruthy();
        expect(screen.getByRole('textbox', { name: 'Title' }).getAttribute('aria-invalid')).toBe('true');
    });
});
