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

    it('writes the selected value on the button, without its count, and keeps it out of the filter chips', () => {
        renderWith([
            {
                name: 'status',
                placeholder: 'Status',
                type: 'select',
                multiple: true,
                value: [{ value: 'completed', label: 'completed (12)' }],
            },
            { name: 'name', placeholder: 'Name', type: 'text', value: [{ value: 'bird', label: 'bird' }] },
        ]);
        expect(screen.getByRole('button', { name: 'Status: completed' })).toBeTruthy();
        // The Name filter still shows as a chip; Status does not.
        expect(screen.getByText('Name')).toBeTruthy();
        expect(screen.queryAllByText(/^Status/)).toHaveLength(1);
    });

    it('says how many values when there are several', () => {
        renderWith([
            {
                name: 'status',
                placeholder: 'Status',
                type: 'select',
                multiple: true,
                value: [
                    { value: 'completed', label: 'completed (12)' },
                    { value: 'failed', label: 'failed (3)' },
                ],
            },
        ]);
        expect(screen.getByRole('button', { name: 'Status: 2 selected' })).toBeTruthy();
    });
});
