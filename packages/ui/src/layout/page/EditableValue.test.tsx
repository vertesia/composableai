import { cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../__tests__/test-utils.js';
import { EditableValue } from './EditableValue.js';

afterEach(() => {
    cleanup();
});

describe('EditableValue', () => {
    it('edits the raw value, not its display, and saves with Enter', async () => {
        const onSave = vi.fn().mockResolvedValue(undefined);
        const user = userEvent.setup();
        renderWithProviders(
            <EditableValue value="1234.5" label="Weight" onSave={onSave}>
                1,234.5 g
            </EditableValue>,
        );

        await user.click(screen.getByRole('button', { name: /Edit Weight/ }));
        const field = screen.getByRole('textbox', { name: 'Weight' });
        expect((field as HTMLInputElement).value).toBe('1234.5');

        await user.clear(field);
        await user.type(field, '980{Enter}');

        expect(onSave).toHaveBeenCalledWith('980');
        await waitFor(() => expect(screen.queryByRole('textbox')).toBeNull());
    });

    it('keeps the field open with the message when the value is refused', async () => {
        const onSave = vi.fn().mockRejectedValue(new Error('Enter a number.'));
        const user = userEvent.setup();
        renderWithProviders(
            <EditableValue value="12" label="Count" onSave={onSave}>
                12
            </EditableValue>,
        );

        await user.click(screen.getByRole('button', { name: /Edit Count/ }));
        await user.type(screen.getByRole('textbox', { name: 'Count' }), 'abc{Enter}');

        expect(await screen.findByText('Enter a number.')).toBeTruthy();
        expect(screen.getByRole('textbox', { name: 'Count' })).toBeTruthy();
    });
});
