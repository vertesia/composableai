import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../__tests__/test-utils.js';
import { SimpleCombobox } from './ComboBox.js';
import { FormItem } from './FormItem.js';
import { InputList } from './InputList.js';
import { Overlay } from './Overlay.js';
import { Button } from './shadcn/button.js';
import { Panel } from './shadcn/Panel.js';
import { Switch } from './shadcn/switch.js';
import { TagsInput } from './TagsInput.js';

describe('names and roles of the shared components', () => {
    beforeAll(() => {
        // jsdom does not implement it.
        Element.prototype.scrollIntoView ??= () => undefined;
    });

    it('TagsInput: a named combobox whose list and options are announced', async () => {
        const onChange = vi.fn();
        renderWithProviders(
            <TagsInput aria-label="Languages" options={['Go', 'Rust']} value={['Go']} onChange={onChange} />,
        );
        fireEvent.click(screen.getByRole('button', { name: 'Remove Go' }));
        expect(onChange).toHaveBeenLastCalledWith([]);

        const input = screen.getByRole('combobox', { name: 'Languages' });
        fireEvent.focus(input);
        const option = within(await screen.findByRole('listbox')).getByRole('option', { name: 'Rust' });
        expect(input.getAttribute('aria-activedescendant')).toBe(option.id);
        fireEvent.keyDown(input, { key: 'Enter' });
        expect(onChange).toHaveBeenLastCalledWith(['Go', 'Rust']);
    });

    it('ComboBox: the buttons have a name, and the highlighted option is announced', async () => {
        renderWithProviders(<SimpleCombobox options={['Vue', 'React']} value="Vue" placeholder="Framework" />);
        const input = screen.getByRole('combobox', { name: 'Framework' });
        fireEvent.change(input, { target: { value: 'R' } });
        fireEvent.keyDown(input, { key: 'ArrowDown' });
        // The popup stays hidden in jsdom, which has no layout, so its options have no computed name.
        const option = await screen.findByRole('option', { hidden: true });
        expect(option.textContent).toBe('React');
        expect(screen.getByRole('listbox', { hidden: true }).getAttribute('aria-label')).toBe('Framework');
        expect(input.getAttribute('aria-expanded')).toBe('true');
        expect(input.getAttribute('aria-activedescendant')).toBe(option.id);
        expect(screen.getByRole('button', { name: 'Show options' })).toBeTruthy();
    });

    it('ComboBox: the button that shows the options says whether they show, and keeps Escape for them', async () => {
        renderWithProviders(
            <>
                <SimpleCombobox options={['Vue']} aria-label="Framework" />
                <SimpleCombobox options={[]} aria-label="Nothing" />
            </>,
        );
        const [withOptions, withoutOptions] = screen.getAllByRole('button', { name: 'Show options' });
        fireEvent.click(withoutOptions);
        expect(withoutOptions.getAttribute('aria-expanded')).toBe('false');
        fireEvent.click(withOptions);
        expect(withOptions.getAttribute('aria-expanded')).toBe('true');
        expect(withOptions.closest('[data-handles-escape]')).toBeTruthy();
        expect(withoutOptions.closest('[data-handles-escape]')).toBeNull();
        // A modal dialog turns the pointer events of the body off.
        const popup = (await screen.findByRole('listbox', { hidden: true })).closest<HTMLElement>('[style*="z-index"]');
        expect(popup?.style.pointerEvents).toBe('auto');
    });

    it('TagsInput: starts from the first option each time it opens', async () => {
        renderWithProviders(
            <TagsInput options={['Rust', 'Ruby']} value={[]} onChange={() => undefined} aria-label="Tags" />,
        );
        const input = screen.getByRole('combobox', { name: 'Tags' });
        fireEvent.focus(input);
        fireEvent.change(input, { target: { value: 'Ru' } });
        fireEvent.keyDown(input, { key: 'ArrowDown' });
        const second = await screen.findByRole('option', { name: 'Ruby' });
        expect(input.getAttribute('aria-activedescendant')).toBe(second.id);
        fireEvent.keyDown(input, { key: 'Escape' });
        fireEvent.keyDown(input, { key: 'ArrowDown' });
        const option = await screen.findByRole('option', { name: 'Rust' });
        expect(input.getAttribute('aria-activedescendant')).toBe(option.id);
    });

    it('ComboBox: keeps Escape while it says that nothing matches', () => {
        renderWithProviders(<SimpleCombobox options={['Vue']} aria-label="Framework" noMatchMessage="No match" />);
        const input = screen.getByRole('combobox', { name: 'Framework' });
        fireEvent.change(input, { target: { value: 'V' } });
        fireEvent.change(input, { target: { value: 'Vx' } });
        expect(input.getAttribute('aria-expanded')).toBe('false');
        expect(input.closest('[data-handles-escape]')).toBeTruthy();
    });

    it('TagsInput: highlights an option that is there once the options are fewer, and names the list', async () => {
        const tags = (value: string[]) => (
            <>
                <span id="tags-label">Languages</span>
                <TagsInput
                    options={['Go', 'Rust']}
                    value={value}
                    onChange={() => undefined}
                    aria-labelledby="tags-label"
                />
            </>
        );
        const { rerender } = renderWithProviders(tags([]));
        const input = screen.getByRole('combobox', { name: 'Languages' });
        fireEvent.focus(input);
        expect(await screen.findByRole('listbox', { name: 'Languages' })).toBeTruthy();
        fireEvent.keyDown(input, { key: 'ArrowDown' });
        rerender(tags(['Go']));
        expect(input.getAttribute('aria-activedescendant')).toBe(screen.getByRole('option', { name: 'Rust' }).id);
    });

    it('TagsInput and ComboBox: a FormItem names the list too', async () => {
        renderWithProviders(
            <>
                <FormItem label="Scopes">
                    <TagsInput options={['read']} value={[]} onChange={() => undefined} placeholder="e.g. read" />
                </FormItem>
                <FormItem label="Framework">
                    <SimpleCombobox options={['Vue']} placeholder="e.g. Vue" />
                </FormItem>
            </>,
        );
        fireEvent.focus(screen.getByRole('combobox', { name: 'Scopes' }));
        expect(await screen.findByRole('listbox', { name: 'Scopes' })).toBeTruthy();
        fireEvent.click(screen.getByRole('button', { name: 'Show options' }));
        await waitFor(() => {
            const [, list] = screen.getAllByRole('listbox', { hidden: true });
            const label = document.getElementById(list.getAttribute('aria-labelledby') ?? '');
            expect(label?.textContent).toBe('Framework');
        });
    });

    it('InputList: keeps the name of the field once it has a value, and names the removal', () => {
        const onChange = vi.fn();
        renderWithProviders(<InputList value={['react']} onChange={onChange} placeholder="Add a tag" />);
        expect(screen.getByRole('textbox', { name: 'Add a tag' })).toBeTruthy();
        fireEvent.click(screen.getByRole('button', { name: 'Remove react' }));
        expect(onChange).toHaveBeenCalledWith([]);
    });

    it('InputList: has no button when it is disabled', () => {
        renderWithProviders(<InputList value={['react']} onChange={() => undefined} disabled />);
        expect(screen.queryByRole('button')).toBeNull();
    });

    it('TagsInput: is not expanded without an option to show', async () => {
        renderWithProviders(<TagsInput options={['Go']} value={['Go']} onChange={() => undefined} aria-label="Tags" />);
        const input = screen.getByRole('combobox', { name: 'Tags' });
        fireEvent.focus(input);
        expect(await screen.findByRole('status')).toBeTruthy();
        expect(input.getAttribute('aria-expanded')).toBe('false');
    });

    it('Overlay: a button is the trigger itself, with its own classes and the ones asked for', () => {
        renderWithProviders(
            <Overlay overlayContent="Content" triggerClassName="w-full">
                <button type="button" className="px-2">
                    Open
                </button>
            </Overlay>,
        );
        expect(screen.getByRole('button', { name: 'Open' }).className).toBe('px-2 w-full');
    });

    it('Panel: the button of a collapsible panel says which panel, and its state', () => {
        renderWithProviders(
            <Panel title="Advanced" collapsible>
                Content
            </Panel>,
        );
        const button = screen.getByRole('button', { name: 'Advanced', expanded: true });
        fireEvent.click(button);
        expect(button.getAttribute('aria-expanded')).toBe('false');
    });

    it('Switch: is named by the text beside it', () => {
        renderWithProviders(
            <Switch value onChange={() => undefined}>
                Notifications
            </Switch>,
        );
        expect(screen.getByRole('switch', { name: 'Notifications' })).toBeTruthy();
    });

    it('Overlay: a button child is the trigger itself, and the overlay is a dialog', async () => {
        renderWithProviders(
            <Overlay aria-label="Preview" overlayContent="Content">
                <Button>Open</Button>
            </Overlay>,
        );
        expect(screen.getAllByRole('button')).toHaveLength(1);
        fireEvent.click(screen.getByRole('button', { name: 'Open' }));
        const dialog = await screen.findByRole('dialog', { name: 'Preview' });
        fireEvent.click(within(dialog).getByRole('button', { name: 'Close panel' }));
        expect(screen.queryByRole('dialog')).toBeNull();
    });
});
