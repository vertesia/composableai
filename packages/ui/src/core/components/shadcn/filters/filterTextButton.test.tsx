import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useEffect, useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { FilterBar, FilterBtn, FilterProvider, useFilterContext } from './filterBar';
import { FilterTextButton } from './filterTextButton';
import type { Filter, FilterGroup } from './types';

const groups: FilterGroup[] = [
    { name: 'name', placeholder: 'Name', type: 'text', options: [] },
    { name: 'tags', placeholder: 'Tags', type: 'stringList', multiple: true, options: [] },
];

let current: Filter[] = [];

/** Collapses the given buttons, as the toolbar does when it lacks room. */
function Collapse({ keys }: { keys: string[] }) {
    const { setCollapsedButtons } = useFilterContext();
    const joined = keys.join(',');
    useEffect(() => setCollapsedButtons(new Set(joined.split(',').filter(Boolean))), [joined, setCollapsedButtons]);
    return null;
}

function Toolbar({ initial = [], collapsed = [] }: { initial?: Filter[]; collapsed?: string[] }) {
    const [filters, setFilters] = useState<Filter[]>(initial);
    current = filters;
    return (
        <FilterProvider filters={filters} setFilters={setFilters} filterGroups={groups} inModal>
            <Collapse keys={collapsed} />
            <FilterTextButton name="name" />
            <FilterTextButton name="tags" />
            <FilterBtn />
            <FilterBar />
        </FilterProvider>
    );
}

function open(name: string | RegExp) {
    fireEvent.click(screen.getByRole('button', { name }));
}

describe('FilterTextButton', () => {
    afterEach(() => {
        cleanup();
        current = [];
    });

    it('shows each text group as a button named after it, and no empty Filter menu', () => {
        render(<Toolbar />);
        expect(screen.getByRole('button', { name: 'Name' })).toBeTruthy();
        expect(screen.getByRole('button', { name: 'Tags' })).toBeTruthy();
        expect(screen.queryByRole('combobox', { name: 'Filter' })).toBeNull();
    });

    it('applies the text typed, writes it on the button, and keeps it out of the chips', () => {
        render(<Toolbar />);
        open('Name');
        const field = screen.getByRole('textbox', { name: 'Name' });
        fireEvent.change(field, { target: { value: ' invoice ' } });
        fireEvent.submit(field);
        expect(current).toEqual([
            { name: 'name', placeholder: 'Name', type: 'text', value: [{ value: 'invoice', label: 'invoice' }] },
        ]);
        expect(screen.getByRole('button', { name: 'Name: invoice' })).toBeTruthy();
        expect(screen.queryByText('invoice', { selector: '[data-slot=filter-bar] *' })).toBeNull();
    });

    it('combines with another text filter, and removes its own', () => {
        render(
            <Toolbar
                initial={[
                    {
                        name: 'name',
                        placeholder: 'Name',
                        type: 'text',
                        value: [{ value: 'invoice', label: 'invoice' }],
                    },
                    { name: 'tags', placeholder: 'Tags', type: 'stringList', value: ['q1', 'eu'] },
                ]}
            />,
        );
        expect(screen.getByRole('button', { name: 'Tags: 2 selected' })).toBeTruthy();
        open('Name: invoice');
        fireEvent.click(screen.getByRole('button', { name: 'Remove Name filter' }));
        expect(current).toEqual([{ name: 'tags', placeholder: 'Tags', type: 'stringList', value: ['q1', 'eu'] }]);
    });

    it('collapsed for lack of room: offered in Filter again, its value as a chip', () => {
        render(
            <Toolbar
                collapsed={['tags']}
                initial={[{ name: 'tags', placeholder: 'Tags', type: 'stringList', value: ['q1'] }]}
            />,
        );
        expect(screen.queryByRole('button', { name: /^Tags/ })).toBeNull();
        expect(screen.getByRole('combobox', { name: 'Filter' })).toBeTruthy();
        expect(screen.getByText('q1')).toBeTruthy();
        // The shown one stays a button.
        expect(screen.getByRole('button', { name: 'Name' })).toBeTruthy();
    });
});
