import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { FilterBar, FilterBtn, FilterProvider } from './filterBar';
import { FilterDateButton } from './filterDateButton';
import type { Filter, FilterGroup } from './types';

const groups: FilterGroup[] = [
    { name: 'created_at', placeholder: 'Created Date', type: 'date', multiple: true, options: [] },
    { name: 'updated_at', placeholder: 'Updated Date', type: 'date', multiple: true, options: [] },
];

function renderWith(filters: Filter[]) {
    return render(
        <FilterProvider filters={filters} setFilters={vi.fn()} filterGroups={groups} inModal>
            <FilterDateButton />
            <FilterBtn />
            <FilterBar />
        </FilterProvider>,
    );
}

describe('FilterDateButton', () => {
    it('shows one Date button for all the date filters, and no empty Filter menu', () => {
        renderWith([]);
        // FilterBtn has nothing left to offer, so only the Date button renders.
        expect(screen.getAllByRole('button')).toHaveLength(1);
        expect(screen.getByRole('button', { name: 'Date' })).toBeTruthy();
    });

    it('keeps the Date label with a count once a range is applied, and keeps it out of the filter chips', () => {
        renderWith([
            {
                name: 'updated_at',
                placeholder: 'Updated Date',
                type: 'date',
                multiple: true,
                value: [
                    { value: '2026-11-12T00:00:00.000Z', label: '' },
                    { value: '2026-11-15T23:59:59.999Z', label: '' },
                ],
            },
        ]);
        // The range itself is in the hover tooltip, not on the button.
        expect(screen.getByRole('button', { name: 'Date, 1 selected' })).toBeTruthy();
        expect(screen.queryByText('Updated Date')).toBeNull();
    });
});
