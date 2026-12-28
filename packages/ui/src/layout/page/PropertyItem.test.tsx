import { cleanup, fireEvent, screen } from '@testing-library/react';
import { createPortal } from 'react-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../__tests__/test-utils.js';
import { EditableBoolean } from './EditableBoolean.js';
import { EditableChoice } from './EditableChoice.js';
import { EditableTags } from './EditableTags.js';
import { EditableValue } from './EditableValue.js';
import { PropertyItem } from './PropertyItem.js';
import { PropertyList } from './PropertyList.js';

afterEach(() => {
    cleanup();
});

function renderEditable(onEdit: () => void) {
    renderWithProviders(
        <PropertyList>
            <PropertyItem label="Collections" onEdit={onEdit}>
                <a href="/collections/c1">Birds</a> and more
            </PropertyItem>
        </PropertyList>,
    );
}

describe('PropertyItem with onEdit', () => {
    it('opens the editor from a click anywhere on the line, the label included', () => {
        const onEdit = vi.fn();
        renderEditable(onEdit);

        fireEvent.click(screen.getByText(/and more/));
        expect(onEdit).toHaveBeenCalledTimes(1);
        fireEvent.click(screen.getByRole('button', { name: 'Edit Collections' }));
        expect(onEdit).toHaveBeenCalledTimes(2);
    });

    it('leaves a link to where it goes', () => {
        const onEdit = vi.fn();
        renderEditable(onEdit);

        fireEvent.click(screen.getByRole('link', { name: 'Birds' }));
        expect(onEdit).not.toHaveBeenCalled();
    });

    // Picking a type in the Create collection dialog, opened from the line, opened the list again.
    it('ignores a click in a dialog the value opened, rendered elsewhere', () => {
        const onEdit = vi.fn();
        renderWithProviders(
            <PropertyList>
                <PropertyItem label="Collections" onEdit={onEdit}>
                    Birds
                    {createPortal(<div>In the dialog</div>, document.body)}
                </PropertyItem>
            </PropertyList>,
        );

        fireEvent.click(screen.getByText('In the dialog'));
        expect(onEdit).not.toHaveBeenCalled();
    });

    it('is a plain line without it', () => {
        renderWithProviders(
            <PropertyList>
                <PropertyItem label="Collections">Birds</PropertyItem>
            </PropertyList>,
        );
        expect(screen.queryByRole('button')).toBeNull();
    });
});

/** The label of a value edited in place opens it, as an HTML label gives its field the focus. */
describe('PropertyItem around an editable value', () => {
    const save = () => Promise.resolve();

    it('opens a text value from its label, or a click on the line', () => {
        renderWithProviders(
            <PropertyList>
                <PropertyItem label="Location">
                    <EditableValue value="Lyon" label="Location" onSave={save}>
                        Lyon
                    </EditableValue>
                </PropertyItem>
            </PropertyList>,
        );

        fireEvent.click(screen.getByRole('button', { name: 'Edit Location' }));
        expect(screen.getByRole('textbox')).toBeTruthy();
    });

    it('opens the menu of a choice under the value, from its label', () => {
        renderWithProviders(
            <PropertyList>
                <PropertyItem label="Status">
                    <EditableChoice
                        value="draft"
                        options={[
                            { value: 'draft', label: 'Draft' },
                            { value: 'done', label: 'Done' },
                        ]}
                        label="Status"
                        onSave={save}
                    >
                        Draft
                    </EditableChoice>
                </PropertyItem>
            </PropertyList>,
        );

        fireEvent.click(screen.getByRole('button', { name: 'Edit Status' }));
        expect(screen.getByRole('menuitemradio', { name: 'Done' })).toBeTruthy();
        // The menu belongs to the value's trigger, so it opens under the value, not under the label.
        expect(screen.getByRole('button', { name: 'Status: Draft', hidden: true }).getAttribute('aria-expanded')).toBe(
            'true',
        );
    });

    it('opens the field to add a tag from its label', () => {
        renderWithProviders(
            <PropertyList>
                <PropertyItem label="Tags">
                    <EditableTags value={['bird']} label="Tags" onSave={save} />
                </PropertyItem>
            </PropertyList>,
        );

        fireEvent.click(screen.getByRole('button', { name: 'Edit Tags' }));
        expect(screen.getByRole('textbox', { name: 'Add to Tags' })).toBeTruthy();
    });

    it('gives a switch the focus from its label, without turning it (a turn saves)', () => {
        const onSave = vi.fn().mockResolvedValue(undefined);
        renderWithProviders(
            <PropertyList>
                <PropertyItem label="Shared">
                    <EditableBoolean value={false} label="Shared" onSave={onSave} />
                </PropertyItem>
            </PropertyList>,
        );

        fireEvent.click(screen.getByRole('button', { name: 'Edit Shared' }));
        expect(document.activeElement).toBe(screen.getByRole('switch'));
        expect(onSave).not.toHaveBeenCalled();
    });

    it('keeps a plain label for a value that is only shown', () => {
        renderWithProviders(
            <PropertyList>
                <PropertyItem label="Location">Lyon</PropertyItem>
            </PropertyList>,
        );
        expect(screen.queryByRole('button', { name: 'Edit Location' })).toBeNull();
    });
});
