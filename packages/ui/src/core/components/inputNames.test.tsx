import { fireEvent, screen, within } from '@testing-library/react';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../__tests__/test-utils.js';
import { SimpleCombobox } from './ComboBox.js';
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
        expect(input.getAttribute('aria-expanded')).toBe('true');
        expect(input.getAttribute('aria-activedescendant')).toBe(option.id);
        expect(screen.getByRole('button', { name: 'Show options' })).toBeTruthy();
    });

    it('InputList: keeps the name of the field once it has a value, and names the removal', () => {
        const onChange = vi.fn();
        renderWithProviders(<InputList value={['react']} onChange={onChange} placeholder="Add a tag" />);
        expect(screen.getByRole('textbox', { name: 'Add a tag' })).toBeTruthy();
        fireEvent.click(screen.getByRole('button', { name: 'Remove react' }));
        expect(onChange).toHaveBeenCalledWith([]);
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
