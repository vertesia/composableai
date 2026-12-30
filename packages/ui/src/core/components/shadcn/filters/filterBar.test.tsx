import { fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { act, useState } from 'react';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { renderWithProviders } from '../../../../__tests__/test-utils.js';
import { i18nInstance } from '../../../../i18n/instance.js';
import { FilterBar, FilterBtn, FilterProvider } from './filterBar';
import type { Filter, FilterGroup } from './types';

const groups: FilterGroup[] = [
    {
        name: 'status',
        placeholder: 'Status',
        type: 'select',
        options: [
            { value: 'running', label: 'running' },
            { value: 'failed', label: 'failed' },
        ],
    },
    { name: 'name', placeholder: 'Name', type: 'text' },
];

function Harness({ initial = [], filterGroups = groups }: { initial?: Filter[]; filterGroups?: FilterGroup[] }) {
    const [filters, setFilters] = useState<Filter[]>(initial);
    return (
        <FilterProvider filters={filters} setFilters={setFilters} filterGroups={filterGroups} inModal>
            <FilterBtn />
            <FilterBar />
            <output data-testid="filters">{JSON.stringify(filters.map((f) => f.name))}</output>
        </FilterProvider>
    );
}

beforeAll(() => {
    // cmdk scrolls the selected item into view; jsdom does not implement it.
    Element.prototype.scrollIntoView ??= () => undefined;
});

describe('FilterBtn', () => {
    it('opens with the keyboard and lets arrow keys and Enter pick a filter', async () => {
        const user = userEvent.setup();
        renderWithProviders(<Harness />);

        screen.getByRole('combobox', { name: 'Filter' }).focus();
        await user.keyboard('{Enter}');

        // The first view lists the filters; focus must be where cmdk listens for keys.
        await screen.findByRole('option', { name: 'Status' });
        await user.keyboard('{ArrowDown}');
        expect(screen.getByRole('option', { name: 'Name' }).getAttribute('aria-selected')).toBe('true');
        await user.keyboard('{ArrowUp}{Enter}');

        // Enter opened the Status view, whose search input takes focus.
        expect(await screen.findByRole('option', { name: 'running' })).toBeTruthy();
    });

    it('closes after a filter is applied', async () => {
        const user = userEvent.setup();
        renderWithProviders(<Harness />);

        await user.click(screen.getByRole('combobox', { name: 'Filter' }));
        await user.click(await screen.findByRole('option', { name: 'Name' }));
        const input = await screen.findByRole('textbox');
        await user.type(input, 'report{Enter}');

        expect(screen.getByTestId('filters').textContent).toBe('["name"]');
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    });
});

describe('the search in the values of a filter', () => {
    const translated: FilterGroup[] = [
        {
            name: 'status',
            placeholder: 'Durum',
            type: 'select',
            options: [
                { value: 'FAILED', label: 'Başarısız (2)' },
                { value: 'processing', label: 'İşleniyor (1)' },
            ],
        },
    ];

    it.each([
        ['the value', 'failed', 'Başarısız (2)'],
        ['the shown name', 'başarı', 'Başarısız (2)'],
        ['the shown name, by the rules of its language', 'işleniyor', 'İşleniyor (1)'],
    ])('finds %s', async (_what, text, found) => {
        const user = userEvent.setup();
        renderWithProviders(<Harness filterGroups={translated} />);
        await act(() => i18nInstance.changeLanguage('tr'));
        try {
            await user.click(screen.getByRole('combobox'));
            await user.click(await screen.findByRole('option', { name: 'Durum' }));
            await user.keyboard(text);
            await waitFor(() =>
                expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual([found]),
            );
        } finally {
            await act(() => i18nInstance.changeLanguage('en'));
        }
    });
});

describe('the count of a value', () => {
    it('is not searched', async () => {
        const user = userEvent.setup();
        const options = [
            { value: 'failed', label: 'failed (12)' },
            { value: 'phase 1', label: 'phase 1 (3)' },
        ];
        renderWithProviders(<Harness filterGroups={[{ name: 'status', type: 'select', options }]} />);
        await user.click(screen.getByRole('combobox'));
        await user.click(await screen.findByRole('option'));
        await user.keyboard('1');
        await waitFor(() =>
            expect(screen.getAllByRole('option').map(({ textContent }) => textContent)).toEqual(['phase 1 (3)']),
        );
    });
});

describe('FilterBar chips', () => {
    it('finds another value by its shown name or its own', async () => {
        const user = userEvent.setup();
        const options = [
            { value: 'programmatic', label: 'programmatisch (3)' },
            { value: 'supervised', label: 'überwacht (1)' },
        ];
        renderWithProviders(
            <Harness
                filterGroups={[{ name: 'mode', type: 'select', multiple: true, options }]}
                initial={[{ name: 'mode', type: 'select', multiple: true, value: [options[0]] }]}
            />,
        );
        await user.click(screen.getByRole('button', { name: 'programmatisch' }));
        const shown = () => screen.queryAllByRole('option').map(({ textContent }) => textContent);
        const search = await screen.findByRole('combobox', { expanded: true });
        await user.type(search, 'supervised');
        await waitFor(() => expect(shown()).toEqual(['überwacht (1)']));
        await user.clear(search);
        await user.type(search, 'überw');
        await waitFor(() => expect(shown()).toEqual(['überwacht (1)']));
        await user.type(search, 'zzz');
        expect(await screen.findByText('No results found.')).toBeTruthy();
    });

    it('renders the value chip as a real button and names the remove button', async () => {
        renderWithProviders(
            <Harness
                initial={[{ name: 'status', placeholder: 'Status', type: 'select', value: [{ value: 'running' }] }]}
            />,
        );

        const remove = screen.getByRole('button', { name: 'Remove Status filter' });
        const chip = screen.getByRole('button', { name: /running/ });
        expect(chip.tagName).toBe('BUTTON');
        expect(chip.getAttribute('aria-haspopup')).toBe('dialog');
        expect(chip.tabIndex).toBe(0);

        fireEvent.click(remove);
        await waitFor(() => expect(screen.getByTestId('filters').textContent).toBe('[]'));
    });

    it('is named in the language of the moment, not in the one the filter was made in', () => {
        renderWithProviders(
            <Harness initial={[{ name: 'name', placeholder: 'Nom', type: 'text', value: [{ value: 'report' }] }]} />,
        );
        expect(screen.getByRole('button', { name: 'Remove Name filter' })).toBeTruthy();
    });

    it('has a value named in the language of the moment too', () => {
        renderWithProviders(
            <Harness
                initial={[
                    {
                        name: 'status',
                        placeholder: 'Statut',
                        type: 'select',
                        value: [{ value: 'failed', label: 'échoué' }],
                    },
                ]}
            />,
        );
        expect(screen.getByRole('button', { name: 'failed' })).toBeTruthy();
    });

    it('writes the value without the count of its facet', () => {
        renderWithProviders(
            <Harness
                initial={[
                    {
                        name: 'status',
                        placeholder: 'Status',
                        type: 'select',
                        value: [{ value: 'completed', label: 'completed (9859)' }],
                    },
                ]}
            />,
        );
        expect(screen.getByRole('button', { name: 'completed' })).toBeTruthy();
    });
});

describe('FilterProvider URL sync', () => {
    function UrlHarness({ value }: { value: string }) {
        const [filters, setFilters] = useState<Filter[]>([]);
        return (
            <FilterProvider filters={filters} setFilters={setFilters} filterGroups={groups}>
                <button type="button" onClick={() => setFilters([{ name: 'name', type: 'text', value: [value] }])}>
                    apply
                </button>
            </FilterProvider>
        );
    }

    afterEach(() => {
        window.history.replaceState({}, '', '/');
    });

    it('keeps writing after the page moves into one of its sub-routes', async () => {
        window.history.replaceState({}, '', '/reports');
        renderWithProviders(<UrlHarness value="report" />);
        // The list settles on its first tab after mounting.
        window.history.replaceState({}, '', '/reports/recent#list');

        fireEvent.click(screen.getByRole('button', { name: 'apply' }));

        await waitFor(() => expect(new URLSearchParams(window.location.search).get('filters')).toBe('name:report'));
        expect(window.location.pathname).toBe('/reports/recent');
        expect(window.location.hash).toBe('#list');
    });

    it('does not write its filters into another page', async () => {
        window.history.replaceState({}, '', '/agents/runs');
        renderWithProviders(<UrlHarness value="report" />);
        window.history.replaceState({}, '', '/agents/schedules');

        fireEvent.click(screen.getByRole('button', { name: 'apply' }));

        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(window.location.search).toBe('');
    });
});
