import { cleanup, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../__tests__/test-utils.js';
import { EditableTags } from './EditableTags.js';

afterEach(() => {
    cleanup();
});

describe('EditableTags', () => {
    it('removes a tag with its cross', async () => {
        const onSave = vi.fn().mockResolvedValue(undefined);
        const user = userEvent.setup();
        renderWithProviders(<EditableTags value={['bird', 'sparrow']} label="Keywords" onSave={onSave} />);

        await user.click(screen.getByRole('button', { name: 'Remove bird from Keywords' }));

        expect(onSave).toHaveBeenCalledWith(['sparrow']);
    });

    it('adds tags typed with commas, without duplicates', async () => {
        const onSave = vi.fn().mockResolvedValue(undefined);
        const user = userEvent.setup();
        renderWithProviders(<EditableTags value={['bird']} label="Keywords" onSave={onSave} />);

        await user.click(screen.getByRole('button', { name: 'Add to Keywords' }));
        await user.type(screen.getByRole('textbox', { name: 'Add to Keywords' }), 'sparrow, bird, city{Enter}');

        expect(onSave).toHaveBeenCalledWith(['bird', 'sparrow', 'city']);
    });

    it('shows the message when the save fails', async () => {
        const onSave = vi.fn().mockRejectedValue(new Error('Forbidden'));
        const user = userEvent.setup();
        renderWithProviders(<EditableTags value={['bird']} label="Keywords" onSave={onSave} />);

        await user.click(screen.getByRole('button', { name: 'Remove bird from Keywords' }));

        expect(await screen.findByText('Forbidden')).toBeTruthy();
    });

    it('saves once when the field loses the focus while saving (Enter, then blur)', async () => {
        let resolve: () => void = () => undefined;
        const onSave = vi.fn(() => new Promise<void>((r) => (resolve = r)));
        const user = userEvent.setup();
        renderWithProviders(<EditableTags value={[]} label="Compartments" onSave={onSave} />);

        await user.click(screen.getByRole('button', { name: 'Add to Compartments' }));
        await user.type(screen.getByRole('textbox', { name: 'Add to Compartments' }), 'test{Enter}');
        await user.tab();
        resolve();

        expect(onSave).toHaveBeenCalledTimes(1);
        expect(onSave).toHaveBeenCalledWith(['test']);
    });

    it('shows a short sentence, not the server error, when the save fails', async () => {
        const failure = Object.assign(new Error('Conflict: No matching document found… Request: PUT …'), {
            status: 409,
        });
        const onSave = vi.fn().mockRejectedValue(failure);
        vi.spyOn(console, 'error').mockImplementation(() => undefined);
        const user = userEvent.setup();
        renderWithProviders(<EditableTags value={['bird']} label="Keywords" onSave={onSave} />);

        await user.click(screen.getByRole('button', { name: 'Remove bird from Keywords' }));

        expect(await screen.findByText('The object changed meanwhile. Reload it and try again.')).toBeTruthy();
    });
});
