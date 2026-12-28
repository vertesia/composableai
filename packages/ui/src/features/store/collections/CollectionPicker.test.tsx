import { fireEvent, screen, waitFor } from '@testing-library/react';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { axe } from '../../../__tests__/axe-helper.js';
import { renderWithProviders } from '../../../__tests__/test-utils.js';
import { CollectionPicker } from './CollectionPicker.js';

const search = vi.fn();
const session = { client: { store: { collections: { search } } } };
vi.mock('@vertesia/ui/session', () => ({ useUserSession: () => session }));

beforeAll(() => {
    // cmdk scrolls the active item into view; jsdom has no layout.
    Element.prototype.scrollIntoView = vi.fn();
});

const COLLECTIONS = [
    { id: 'c1', name: 'Annual reports' },
    { id: 'c2', name: 'Birds' },
    { id: 'c3', name: 'Contracts' },
];

function renderPicker(props: Partial<Parameters<typeof CollectionPicker>[0]> = {}) {
    search.mockResolvedValue(COLLECTIONS);
    const onSelect = vi.fn();
    const onCreate = vi.fn();
    const result = renderWithProviders(
        <CollectionPicker open onOpenChange={() => {}} onSelect={onSelect} onCreate={onCreate} {...props}>
            <div>Line</div>
        </CollectionPicker>,
    );
    return { ...result, onSelect, onCreate };
}

describe('CollectionPicker', () => {
    it('lists the static collections, those checked first, and picks one', async () => {
        const { onSelect } = renderPicker({ selected: ['c3'] });

        const options = await screen.findAllByRole('option');
        expect(options.map((option) => option.textContent)).toEqual([
            expect.stringContaining('Contracts'),
            'Annual reports',
            'Birds',
        ]);
        // The box of the filter menus, checked for the collections the object is in.
        const box = (option: HTMLElement) =>
            option.querySelector('[data-slot=dropdown-menu-checkbox-item-indicator]')?.parentElement;
        expect(box(options[0])?.getAttribute('data-state')).toBe('checked');
        expect(box(options[1])?.getAttribute('data-state')).toBe('unchecked');
        // Dynamic collections are not offered: nothing can be added to them.
        expect(search).toHaveBeenCalledWith(expect.objectContaining({ dynamic: false }));

        fireEvent.click(screen.getByRole('option', { name: 'Birds' }));
        expect(onSelect).toHaveBeenCalledWith(COLLECTIONS[1]);
    });

    it('filters by name as one types', async () => {
        renderPicker();
        await screen.findAllByRole('option');

        fireEvent.change(screen.getByRole('combobox'), { target: { value: 'bir' } });

        await waitFor(() => expect(screen.getAllByRole('option')).toHaveLength(1));
        expect(screen.getByRole('option', { name: 'Birds' })).toBeTruthy();
    });

    it('always offers "Create collection" at the bottom, and shows why a pick failed', async () => {
        const { onCreate } = renderPicker({ error: 'The collections could not be changed.' });
        await screen.findAllByRole('option');

        expect(screen.getByRole('alert').textContent).toBe('The collections could not be changed.');
        fireEvent.click(screen.getByRole('button', { name: 'Create collection' }));
        expect(onCreate).toHaveBeenCalled();
    });

    it('has no accessibility violations when open', async () => {
        renderPicker({ selected: ['c1'] });
        await screen.findAllByRole('option');
        // The list itself (a whole page would need landmarks around it).
        expect(await axe(screen.getByRole('dialog'))).toHaveNoViolations();
    });
});
