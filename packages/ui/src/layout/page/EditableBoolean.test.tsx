import { cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../__tests__/test-utils.js';
import { EditableBoolean } from './EditableBoolean.js';

afterEach(() => {
    cleanup();
});

describe('EditableBoolean', () => {
    it('saves the new value on click', async () => {
        const onSave = vi.fn().mockResolvedValue(undefined);
        const user = userEvent.setup();
        renderWithProviders(<EditableBoolean value={false} label="Verified" onSave={onSave} />);

        await user.click(screen.getByRole('switch', { name: 'Verified' }));

        expect(onSave).toHaveBeenCalledWith(true);
    });

    it('goes back and shows the message when the save fails', async () => {
        const onSave = vi.fn().mockRejectedValue(new Error('Forbidden'));
        const user = userEvent.setup();
        renderWithProviders(<EditableBoolean value={false} label="Verified" onSave={onSave} />);

        await user.click(screen.getByRole('switch', { name: 'Verified' }));

        expect(await screen.findByText('Forbidden')).toBeTruthy();
        await waitFor(() => expect(screen.getByRole('switch').getAttribute('aria-checked')).toBe('false'));
    });
});
