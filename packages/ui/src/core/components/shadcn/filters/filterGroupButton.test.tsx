import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { FilterBar, FilterProvider } from './filterBar';
import { FilterGroupButton } from './filterGroupButton';
import type { Filter, FilterGroup } from './types';

const groups: FilterGroup[] = [
    {
        name: 'status',
        placeholder: 'Status',
        type: 'select',
        multiple: true,
        options: [
            { value: 'created', label: 'created' },
            { value: 'completed', label: 'completed' },
        ],
    },
    { name: 'name', placeholder: 'Name', type: 'text', options: [] },
];

function renderWith(filters: Filter[]) {
    return render(
        <FilterProvider filters={filters} setFilters={vi.fn()} filterGroups={groups} inModal>
            <FilterGroupButton name="status" />
            <FilterBar />
        </FilterProvider>,
    );
}

describe('FilterGroupButton', () => {
    it('shows the group as a button named after it', () => {
        renderWith([]);
        expect(screen.getByRole('button', { name: 'Status' })).toBeTruthy();
    });

    it('counts the selected values on the button, and keeps them out of the filter chips', () => {
        renderWith([
            {
                name: 'status',
                placeholder: 'Status',
                type: 'select',
                multiple: true,
                value: [{ value: 'completed', label: 'completed' }],
            },
            { name: 'name', placeholder: 'Name', type: 'text', value: [{ value: 'bird', label: 'bird' }] },
        ]);
        expect(screen.getByRole('button', { name: 'Status, 1 selected' })).toBeTruthy();
        // The Name filter still shows as a chip; Status does not.
        expect(screen.getByText('Name')).toBeTruthy();
        expect(screen.queryAllByText('Status')).toHaveLength(1);
    });
});
