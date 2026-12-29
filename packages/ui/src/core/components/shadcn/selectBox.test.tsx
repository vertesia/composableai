import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { SelectBox } from './selectBox';

interface Group {
    id: string;
    name: string;
    description: string;
}

const groups: Group[] = [
    { id: '1', name: 'DEV_ADMINS', description: 'Developers' },
    { id: '2', name: 'testers', description: 'Group for Users to Test Apps' },
    { id: '3', name: 'ops', description: 'Operations' },
];

function renderGroups(filterBy: string | ((g: Group) => string)) {
    render(
        <SelectBox<Group>
            inline
            options={groups}
            optionLabel={(g) => g.name}
            filterBy={filterBy}
            by="id"
            onChange={() => {}}
        />,
    );
}

describe('SelectBox', () => {
    beforeAll(() => {
        // cmdk scrolls the active item into view; jsdom does not implement it
        Element.prototype.scrollIntoView ??= () => {};
    });

    it('matches a function filterBy case-insensitively', () => {
        renderGroups((g) => `${g.name} ${g.description}`);

        fireEvent.change(screen.getByPlaceholderText('Search...'), { target: { value: 'dev' } });
        expect(screen.getByText('DEV_ADMINS')).toBeTruthy();
        expect(screen.queryByText('ops')).toBeNull();

        fireEvent.change(screen.getByPlaceholderText('Search...'), { target: { value: 'Group' } });
        expect(screen.getByText('testers')).toBeTruthy();
        expect(screen.queryByText('DEV_ADMINS')).toBeNull();
    });

    it('matches a property filterBy case-insensitively', () => {
        renderGroups('name');

        fireEvent.change(screen.getByPlaceholderText('Search...'), { target: { value: 'ADMINS' } });
        expect(screen.getByText('DEV_ADMINS')).toBeTruthy();
        expect(screen.queryByText('testers')).toBeNull();
    });

    it('shows and clears a saved value that is no longer offered', () => {
        const onChange = vi.fn();
        render(<SelectBox options={['default', 'reserved']} value="flex" onChange={onChange} isClearable />);

        expect(screen.getByRole('button', { name: 'flex' }).getAttribute('aria-invalid')).toBe('true');
        fireEvent.click(screen.getByRole('button', { name: 'Clear selection' }));
        expect(onChange).toHaveBeenCalledWith(undefined);
    });

    it('closes on the choice made with Enter', async () => {
        const onChange = vi.fn();
        render(<SelectBox options={['Apple', 'Banana']} onChange={onChange} placeholder="Fruit" />);
        fireEvent.click(screen.getByRole('button', { name: 'Fruit' }));
        const list = await screen.findByRole('listbox');
        await waitFor(() => expect(document.activeElement).toBe(list));

        fireEvent.keyDown(list, { key: 'ArrowDown' });
        fireEvent.keyDown(list, { key: 'Enter' });
        expect(onChange).toHaveBeenCalledWith('Banana');
        await waitFor(() => expect(screen.queryByRole('option')).toBeNull());
    });

    it('chooses from the search field with the keyboard', async () => {
        const onChange = vi.fn();
        render(
            <SelectBox options={['Apple', 'Apricot']} onChange={onChange} placeholder="Fruit" filterBy={(o) => o} />,
        );
        fireEvent.click(screen.getByRole('button', { name: 'Fruit' }));
        const search = await screen.findByPlaceholderText('Search...');
        await waitFor(() => expect(document.activeElement).toBe(search));

        fireEvent.change(search, { target: { value: 'apr' } });
        await waitFor(() => expect(screen.getAllByRole('option')).toHaveLength(1));
        fireEvent.keyDown(search, { key: 'Enter' });
        expect(onChange).toHaveBeenCalledWith('Apricot');
    });

    it('is named by what it is for and by its value', () => {
        render(
            <>
                <SelectBox options={['Apple']} value="Apple" onChange={() => {}} placeholder="Choose a fruit" />
                <SelectBox options={['Apple']} value="Apple" onChange={() => {}} label="Favorite" />
            </>,
        );
        expect(screen.getByRole('button', { name: 'Choose a fruit Apple' })).toBeTruthy();
        expect(screen.getByRole('button', { name: 'Favorite Apple' })).toBeTruthy();
    });
});
