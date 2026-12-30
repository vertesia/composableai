import { cleanup, fireEvent, screen } from '@testing-library/react';
import type { ContentObjectItem } from '@vertesia/common';
import { type ReactNode, useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
    DataTable,
    DataTableBody,
    DataTableDateCell,
    DataTableHead,
    DataTableHeader,
    DataTableRow,
    DataTableSelectCell,
    DataTableSelectHead,
} from '../core/components/data-table/index.js';
import { ObjectCoverStack } from '../features/store/objects/components/ObjectCoverStack.js';
import { ObjectCard } from '../features/store/objects/layout/ObjectCard.js';
import { ObjectLoadingCards } from '../features/store/objects/layout/ObjectLoadingCards.js';
import {
    ItemCell,
    ItemLoadingRows,
    ListBody,
    ListCount,
    ListLayout,
    ListRefreshButton,
    ListSearchField,
    ListSelectionAction,
    ListSelectionBar,
    ListToolbar,
} from '../layout/list/index.js';
import { axe } from './axe-helper.js';
import { renderWithProviders } from './test-utils.js';

// The object cards' covers read the session; an object without content loads nothing from it.
vi.mock('@vertesia/ui/session', () => ({
    useUserSession: () => ({ client: {}, project: { id: 'p1' } }),
}));

vi.mock('@vertesia/ui/router', () => ({
    NavLink: ({ href, children }: { href: string; children: ReactNode }) => <a href={href}>{children}</a>,
}));

afterEach(() => {
    cleanup();
});

const ID = '6af775ba7851fad18bb60975';

/** A list page's list: toolbar, table of items with a selection, and the selection bar. */
function List({ loading = false, onOpen = () => undefined }: { loading?: boolean; onOpen?: () => void }) {
    return (
        <ListLayout>
            <ListToolbar
                actions={
                    <>
                        <ListCount>2 collections</ListCount>
                        <ListRefreshButton onRefresh={() => undefined} />
                    </>
                }
            >
                <ListSearchField
                    value=""
                    onChange={() => undefined}
                    onSubmit={() => undefined}
                    placeholder="Search by name"
                />
            </ListToolbar>
            <ListBody
                selectionBar={
                    <ListSelectionBar
                        label="Selection actions"
                        count={1}
                        onClear={() => undefined}
                        clearLabel="Clear selection"
                    >
                        <ListSelectionAction onClick={() => undefined}>Delete</ListSelectionAction>
                    </ListSelectionBar>
                }
            >
                <DataTable>
                    <DataTableHeader>
                        <DataTableRow>
                            <DataTableSelectHead label="Select all" checked={false} onChange={() => undefined} />
                            <DataTableHead fill>Collection</DataTableHead>
                            <DataTableHead width="date">Updated</DataTableHead>
                        </DataTableRow>
                    </DataTableHeader>
                    <DataTableBody>
                        {loading ? (
                            <ItemLoadingRows media="stack" selection fields={['date']} />
                        ) : (
                            <DataTableRow onClick={onOpen}>
                                <DataTableSelectCell label="Select Contracts" checked onChange={() => undefined} />
                                <ItemCell
                                    media={<span role="img" aria-label="Static collection" />}
                                    id={ID}
                                    href={`/collections/${ID}`}
                                    title="Contracts"
                                    description="Signed supplier contracts."
                                    onOpen={onOpen}
                                />
                                <DataTableDateCell date="2026-11-28T14:05:00Z" />
                            </DataTableRow>
                        )}
                    </DataTableBody>
                </DataTable>
            </ListBody>
        </ListLayout>
    );
}

describe('@vertesia/ui accessibility (axe): list', () => {
    it('a list with its toolbar, an item row and the selection bar has no violations', async () => {
        const { container } = renderWithProviders(<List />);
        expect(await axe(container)).toHaveNoViolations();
        expect(screen.getByRole('textbox', { name: 'Search' }).getAttribute('placeholder')).toBe('Search by name');
        expect(screen.getByRole('button', { name: 'Search' })).toBeTruthy();
        expect(screen.getByRole('toolbar', { name: 'Selection actions' }).textContent).toContain('1');
        expect(screen.getByRole('button', { name: 'Clear selection' })).toBeTruthy();
        // The id links to the item's page, the copy icon is named with it.
        expect(screen.getByRole('link', { name: ID }).getAttribute('href')).toBe(`/collections/${ID}`);
        expect(screen.getByRole('button', { name: new RegExp(ID) })).toBeTruthy();
    });

    it('an item without media starts with its id, which can link outside the list module', async () => {
        const { container } = renderWithProviders(
            <DataTable>
                <DataTableBody>
                    <DataTableRow>
                        <ItemCell id={ID} href={`/studio/runs/${ID}`} topLevelNav title="AnalyzeVideo" />
                    </DataTableRow>
                </DataTableBody>
            </DataTable>,
        );
        expect(await axe(container)).toHaveNoViolations();
        // No empty media slot before the text.
        expect(container.querySelector('td > div')?.firstElementChild?.className).toContain('min-w-0');
        expect(screen.getByRole('link', { name: ID }).getAttribute('href')).toBe(`/studio/runs/${ID}`);
        // Shown short, read and copied whole.
        expect(container.textContent).toContain(`~${ID.slice(-7)}`);
    });

    it('shows its badges under the title, its marks under the id', async () => {
        const { container } = renderWithProviders(
            <DataTable>
                <DataTableBody>
                    <DataTableRow>
                        <ItemCell id={ID} title="AnalyzeVideo" description="Analyzes a video" badges={<span>sys</span>}>
                            <span>Shared</span>
                        </ItemCell>
                    </DataTableRow>
                </DataTableBody>
            </DataTable>,
        );
        expect(await axe(container)).toHaveNoViolations();
        const text = container.textContent ?? '';
        expect(text.indexOf('Shared')).toBeLessThan(text.indexOf('AnalyzeVideo'));
        expect(text.indexOf('AnalyzeVideo')).toBeLessThan(text.indexOf('sys'));
        expect(text.indexOf('sys')).toBeLessThan(text.indexOf('Analyzes a video'));
    });

    it('the loading rows have no violations', async () => {
        const { container } = renderWithProviders(<List loading />);
        expect(await axe(container)).toHaveNoViolations();
    });

    it("the item's title is the keyboard way to what a click on the row does", () => {
        const onOpen = vi.fn();
        renderWithProviders(<List onOpen={onOpen} />);
        fireEvent.click(screen.getByRole('button', { name: 'Contracts' }));
        // Once: the title's click does not also reach the row.
        expect(onOpen).toHaveBeenCalledTimes(1);
    });
});

describe('ListSearchField', () => {
    function Field({ onSubmit, onClear }: { onSubmit: () => void; onClear: () => void }) {
        const [value, setValue] = useState('');
        return (
            <ListSearchField
                value={value}
                onChange={setValue}
                onSubmit={onSubmit}
                onClear={onClear}
                placeholder="Search by name"
            />
        );
    }

    it('searches on Enter or the button, never while typing, and says when the field is emptied', () => {
        const onSubmit = vi.fn();
        const onClear = vi.fn();
        renderWithProviders(<Field onSubmit={onSubmit} onClear={onClear} />);
        const field = screen.getByRole('textbox', { name: 'Search' });

        fireEvent.change(field, { target: { value: 'contracts' } });
        expect(onSubmit).not.toHaveBeenCalled();
        fireEvent.keyDown(field, { key: 'Enter' });
        fireEvent.click(screen.getByRole('button', { name: 'Search' }));
        expect(onSubmit).toHaveBeenCalledTimes(2);

        expect(onClear).not.toHaveBeenCalled();
        fireEvent.change(field, { target: { value: '' } });
        expect(onClear).toHaveBeenCalledTimes(1);
    });
});

describe('ObjectCoverStack', () => {
    it('shows three layers whatever the number of objects, hidden from screen readers', async () => {
        const { container } = renderWithProviders(<ObjectCoverStack objects={[]} />);
        expect(await axe(container)).toHaveNoViolations();
        const stack = container.querySelector('[data-slot=object-cover-stack]');
        expect(stack?.getAttribute('aria-hidden')).toBe('true');
        expect(stack?.children.length).toBe(3);
    });
});

describe('DataTableDateCell', () => {
    it('shows who made the change after the date', async () => {
        const { container } = renderWithProviders(
            <DataTable>
                <DataTableHeader>
                    <DataTableRow>
                        <DataTableHead width="change">Updated</DataTableHead>
                    </DataTableRow>
                </DataTableHeader>
                <DataTableBody>
                    <DataTableRow>
                        <DataTableDateCell date="2026-11-28T14:05:00Z" author={<span data-testid="author">AB</span>} />
                    </DataTableRow>
                </DataTableBody>
            </DataTable>,
        );
        expect(await axe(container)).toHaveNoViolations();
        const line = screen.getByTestId('author').closest('td')?.firstElementChild;
        expect(line?.lastElementChild?.contains(screen.getByTestId('author'))).toBe(true);
        expect(line?.textContent).toMatch(/^\S.*·AB$/);
    });
});

describe('ObjectCard', () => {
    const object = {
        id: ID,
        name: 'Hummingbird.mp4',
        status: 'completed',
        type: { id: 'bird', name: 'Bird Video' },
        updated_at: '2026-11-28T14:05:00Z',
    } as unknown as ContentObjectItem;

    it('opens from its title, and its placeholders are hidden from screen readers', async () => {
        // The cover loads once it scrolls into view; jsdom has no observer of that.
        vi.stubGlobal(
            'IntersectionObserver',
            class {
                observe() {}
                unobserve() {}
                disconnect() {}
                takeRecords() {
                    return [];
                }
            },
        );
        const onOpen = vi.fn();
        const { container } = renderWithProviders(
            <div className="grid grid-cols-2">
                <ObjectCard object={object} onOpen={onOpen} />
                <ObjectLoadingCards cards={2} />
            </div>,
        );
        expect(await axe(container)).toHaveNoViolations();
        fireEvent.click(screen.getByRole('button', { name: 'Hummingbird.mp4' }));
        expect(onOpen).toHaveBeenCalledTimes(1);
        expect(container.querySelectorAll('[aria-hidden=true].rounded-lg').length).toBe(2);
        vi.unstubAllGlobals();
    });
});
