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

    it.each(['Enter', ' '])('closes on the choice made with "%s"', async (key) => {
        const onChange = vi.fn();
        render(<SelectBox options={['Apple', 'Banana']} onChange={onChange} placeholder="Fruit" />);
        fireEvent.click(screen.getByRole('button', { name: 'Fruit' }));
        const list = await screen.findByRole('listbox');
        await waitFor(() => expect(document.activeElement).toBe(list));

        fireEvent.keyDown(list, { key: 'ArrowDown' });
        fireEvent.keyDown(list, { key });
        expect(onChange).toHaveBeenCalledWith('Banana');
        await waitFor(() => expect(screen.queryByRole('option')).toBeNull());
    });

    it('chooses from the search field with the keyboard', async () => {
        const onChange = vi.fn();
        render(
            <SelectBox options={['Apple', 'Apricot']} onChange={onChange} placeholder="Fruit" filterBy={(o) => o} />,
        );
        fireEvent.click(screen.getByRole('button', { name: 'Fruit' }));
        const search = await screen.findByRole('combobox', { name: 'Search' });
        await waitFor(() => expect(document.activeElement).toBe(search));

        fireEvent.change(search, { target: { value: 'apr' } });
        await waitFor(() => expect(screen.getAllByRole('option')).toHaveLength(1));
        // On the button that clears the search, Enter is for the button.
        fireEvent.keyDown(screen.getByRole('button', { name: 'Clear search' }), { key: 'Enter' });
        expect(onChange).not.toHaveBeenCalled();
        fireEvent.keyDown(search, { key: 'Enter' });
        expect(onChange).toHaveBeenCalledWith('Apricot');
    });

    it('gives the focus back to the search field when it clears it', async () => {
        render(<SelectBox inline options={['Apple']} onChange={() => {}} filterBy={(o) => o} />);
        const search = screen.getByPlaceholderText('Search...');
        fireEvent.change(search, { target: { value: 'app' } });
        fireEvent.click(await screen.findByRole('button', { name: 'Clear search' }));
        expect(document.activeElement).toBe(search);
    });

    it('takes the name of its popup and of its list from the label of the field', async () => {
        render(
            <>
                <label htmlFor="auth">Authentication</label>
                <SelectBox id="auth" options={['None']} value="None" onChange={() => {}} />
            </>,
        );
        // The label takes the place of the value in the name.
        fireEvent.click(screen.getByRole('button', { name: 'Authentication', description: 'None' }));
        expect(await screen.findByRole('dialog', { name: 'Authentication' })).toBeTruthy();
        const list = screen.getByRole('listbox', { name: 'Authentication' });
        // Tab stays in the popup, which has nothing else to focus.
        expect(list.tabIndex).toBe(0);
    });

    it('names its list after its value when nothing names it, and mentions a search only when it has one', async () => {
        render(<SelectBox options={['eu1', 'us1']} value="us1" onChange={() => {}} />);
        fireEvent.click(screen.getByRole('button', { name: 'us1' }));
        expect(await screen.findByRole('listbox', { name: 'us1' })).toBeTruthy();
        expect(screen.getByRole('dialog', { name: 'us1' })).toBeTruthy();
        expect(screen.queryByText('Search')).toBeNull();
    });

    it('tells apart options that show the same text', async () => {
        const onChange = vi.fn();
        const options = [
            { id: 1, name: 'Agent' },
            { id: 2, name: 'Agent' },
        ];
        render(<SelectBox options={options} optionLabel={(o) => o.name} onChange={onChange} placeholder="Agents" />);
        fireEvent.click(screen.getByRole('button', { name: 'Agents' }));
        const list = await screen.findByRole('listbox');
        fireEvent.keyDown(list, { key: 'ArrowDown' });
        fireEvent.keyDown(list, { key: 'Enter' });
        expect(onChange).toHaveBeenCalledWith(options[1]);
    });

    it('says which options are chosen, apart from the highlighted one', () => {
        render(<SelectBox inline multiple options={['A', 'B', 'C']} value={['B', 'C']} onChange={() => {}} />);
        const states = screen.getAllByRole('option').map((option) => option.getAttribute('aria-checked'));
        expect(states).toEqual(['false', 'true', 'true']);
        expect(screen.getByRole('listbox').getAttribute('aria-multiselectable')).toBe('true');
    });

    it('can be reached with Tab when it is inline and has no search field', () => {
        render(<SelectBox inline options={['A']} onChange={() => {}} />);
        expect(screen.getByRole('listbox').tabIndex).toBe(0);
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
