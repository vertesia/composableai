import { cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../__tests__/test-utils.js';
import { EditableText } from './EditableText.js';

afterEach(() => {
    cleanup();
});

function renderText(onSave = vi.fn().mockResolvedValue(undefined)) {
    renderWithProviders(
        <EditableText value="A sparrow." label="Description" onSave={onSave}>
            <p>
                A sparrow. <a href="https://example.org">Source</a>
            </p>
        </EditableText>,
    );
    return { onSave, user: userEvent.setup() };
}

describe('EditableText', () => {
    it('opens on a click on the text, not on its links', async () => {
        const { user } = renderText();
        await user.click(screen.getByRole('link', { name: 'Source' }));
        expect(screen.queryByRole('textbox')).toBeNull();

        await user.click(screen.getByText(/A sparrow/));
        expect((screen.getByRole('textbox', { name: 'Description' }) as HTMLInputElement).value).toBe('A sparrow.');
    });

    it('writes new lines with Enter and saves with Cmd+Enter', async () => {
        const { onSave, user } = renderText();
        await user.click(screen.getByRole('button', { name: 'Edit Description' }));
        const field = screen.getByRole('textbox', { name: 'Description' });

        await user.type(field, '{Enter}On a branch.');
        expect(onSave).not.toHaveBeenCalled();
        await user.keyboard('{Meta>}{Enter}{/Meta}');

        expect(onSave).toHaveBeenCalledWith('A sparrow.\nOn a branch.');
        await waitFor(() => expect(screen.queryByRole('textbox')).toBeNull());
    });

    it('saves an emptied text when it may be cleared, and cancels otherwise', async () => {
        const onSave = vi.fn().mockResolvedValue(undefined);
        const user = userEvent.setup();
        const { rerender } = renderWithProviders(
            <EditableText value="A sparrow." label="Note" onSave={onSave}>
                <p>A sparrow.</p>
            </EditableText>,
        );
        await user.click(screen.getByRole('button', { name: 'Edit Note' }));
        await user.clear(screen.getByRole('textbox', { name: 'Note' }));
        await user.keyboard('{Meta>}{Enter}{/Meta}');
        expect(onSave).not.toHaveBeenCalled();

        rerender(
            <EditableText value="A sparrow." label="Note" onSave={onSave} allowEmpty>
                <p>A sparrow.</p>
            </EditableText>,
        );
        await user.click(screen.getByRole('button', { name: 'Edit Note' }));
        await user.clear(screen.getByRole('textbox', { name: 'Note' }));
        await user.keyboard('{Meta>}{Enter}{/Meta}');
        expect(onSave).toHaveBeenCalledWith('');
    });
});
