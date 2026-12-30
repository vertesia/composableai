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

    it('renders nothing before its group has had values, then stays when the results leave it none', () => {
        const button = (filterGroups: FilterGroup[]) => (
            <FilterProvider filters={[]} setFilters={vi.fn()} filterGroups={filterGroups} inModal>
                <FilterGroupButton name="status" />
            </FilterProvider>
        );
        const { rerender } = render(button([]));
        expect(screen.queryByRole('button', { name: 'Status' })).toBeNull();

        rerender(button(groups));
        expect(screen.getByRole('button', { name: 'Status' })).toBeTruthy();

        // No results: the facets drop the group, or empty it. The toolbar keeps the button.
        rerender(button([]));
        expect(screen.getByRole('button', { name: 'Status' })).toBeTruthy();
        rerender(button([{ ...groups[0], options: [] }]));
        expect(screen.getByRole('button', { name: 'Status' })).toBeTruthy();
    });

    it('names itself and its value from the group, not from the language of the moment they were first shown in', () => {
        const button = (filterGroups: FilterGroup[]) => (
            <FilterProvider
                filters={[
                    {
                        name: 'status',
                        placeholder: 'Status',
                        type: 'select',
                        value: [{ value: 'completed', label: 'completed' }],
                    },
                ]}
                setFilters={vi.fn()}
                filterGroups={filterGroups}
                inModal
            >
                <FilterGroupButton name="status" />
            </FilterProvider>
        );
        const french = { ...groups[0], placeholder: 'Statut', options: [{ value: 'completed', label: 'terminé' }] };
        const { rerender } = render(button(groups));
        rerender(button([french]));
        expect(screen.getByRole('button', { name: 'Statut: terminé' })).toBeTruthy();
        rerender(button([{ ...french, options: [] }]));
        expect(screen.getByRole('button', { name: /^Statut/ })).toBeTruthy();
    });

    it("writes the value with the group's label renderer, its facet count left out, not its id", () => {
        const environments: FilterGroup[] = [
            {
                name: 'environment',
                placeholder: 'Environment',
                type: 'select',
                options: [{ value: 'env-1', label: '(6183)' }],
                labelRenderer: () => (
                    <>
                        <span>Bedrock</span>
                        <span data-facet-count="">(6183)</span>
                    </>
                ),
            },
        ];
        render(
            <FilterProvider
                filters={[
                    {
                        name: 'environment',
                        type: 'select',
                        value: [{ value: 'env-1', label: '(6183)' }],
                    },
                ]}
                setFilters={vi.fn()}
                filterGroups={environments}
                inModal
            >
                <FilterGroupButton name="environment" />
            </FilterProvider>,
        );
        const button = screen.getByRole('button', { name: /^Environment: Bedrock/ });
        expect(button.textContent).not.toContain('env-1');
        // The count is there for the list, hidden on the button.
        expect(button.querySelector('[data-facet-count]')?.closest('[class*="data-facet-count"]')).toBeTruthy();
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
