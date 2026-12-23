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

    it('writes the applied range on the button, the field named, and keeps it out of the filter chips', () => {
        renderWith([
            {
                name: 'updated_at',
                placeholder: 'Updated Date',
                type: 'date',
                multiple: true,
                value: [
                    { value: '2026-11-12T12:00:00.000Z', label: '' },
                    { value: '2026-11-15T12:00:00.000Z', label: '' },
                ],
            },
        ]);
        expect(screen.getByRole('button', { name: /^Date: Updated 12 Nov( 2026)? – 15 Nov( 2026)?$/ })).toBeTruthy();
        expect(screen.queryByText('Updated Date')).toBeNull();
    });

    it('applies a range on each date together, and then says how many', () => {
        const range = (from: string, to: string) => [
            { value: from, label: '' },
            { value: to, label: '' },
        ];
        renderWith([
            {
                name: 'created_at',
                type: 'date',
                multiple: true,
                value: range('2026-03-01T12:00:00.000Z', '2026-03-31T12:00:00.000Z'),
            },
            {
                name: 'updated_at',
                type: 'date',
                multiple: true,
                value: range('2026-11-12T12:00:00.000Z', '2026-11-15T12:00:00.000Z'),
            },
        ]);
        expect(screen.getByRole('button', { name: 'Date: 2 selected' })).toBeTruthy();
    });
});
