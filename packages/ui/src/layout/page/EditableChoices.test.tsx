import { cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../__tests__/test-utils.js';
import { EditableChoices } from './EditableChoices.js';

afterEach(() => {
    cleanup();
});

const OPTIONS = [
    { value: 't1', label: 'Invoice' },
    { value: 't2', label: 'Contract' },
    { value: 't3', label: 'Bird Video' },
];

describe('EditableChoices', () => {
    it('shows the picked values by their labels, and removes one with its cross', () => {
        const onSave = vi.fn().mockResolvedValue(undefined);
        renderWithProviders(
            <EditableChoices value={['t1', 't2']} options={OPTIONS} label="Allowed types" onSave={onSave} />,
        );

        expect(screen.getByText('Invoice')).toBeTruthy();
        fireEvent.click(screen.getByRole('button', { name: 'Remove Invoice from Allowed types' }));

        expect(onSave).toHaveBeenCalledWith(['t2']);
    });

    it('offers only the values not picked yet, and adds the one picked', () => {
        const onSave = vi.fn().mockResolvedValue(undefined);
        renderWithProviders(<EditableChoices value={['t1']} options={OPTIONS} label="Allowed types" onSave={onSave} />);

        fireEvent.keyDown(screen.getByRole('button', { name: 'Add to Allowed types' }), { key: 'Enter' });

        expect(screen.queryByRole('menuitem', { name: 'Invoice' })).toBeNull();
        fireEvent.click(screen.getByRole('menuitem', { name: 'Bird Video' }));

        expect(onSave).toHaveBeenCalledWith(['t1', 't3']);
    });

    it('has no "Add" once every value is picked', () => {
        renderWithProviders(
            <EditableChoices value={['t1', 't2', 't3']} options={OPTIONS} label="Allowed types" onSave={vi.fn()} />,
        );

        expect(screen.queryByRole('button', { name: 'Add to Allowed types' })).toBeNull();
    });

    it('shows the message when the save fails', async () => {
        const onSave = vi.fn().mockRejectedValue(new Error('Forbidden'));
        renderWithProviders(<EditableChoices value={['t1']} options={OPTIONS} label="Allowed types" onSave={onSave} />);

        fireEvent.click(screen.getByRole('button', { name: 'Remove Invoice from Allowed types' }));

        expect(await screen.findByText('Forbidden')).toBeTruthy();
    });
});
