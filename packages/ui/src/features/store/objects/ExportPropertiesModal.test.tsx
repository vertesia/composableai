import { fireEvent, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../../__tests__/test-utils.js';
import { ExportPropertiesModal } from './ExportPropertiesModal.js';

function radio(name: string | RegExp) {
    return screen.getByRole('radio', { name }) as HTMLInputElement;
}

describe('ExportPropertiesModal', () => {
    // The export button sat in the body, full width, with no way to cancel but the corner cross.
    it('has Cancel and Export in its footer', async () => {
        const onClose = vi.fn();
        renderWithProviders(<ExportPropertiesModal isOpen isExporting={false} onClose={onClose} selectedCount={3} />);

        const dialog = await screen.findByRole('dialog', { name: 'Export properties' });
        const buttons = Array.from(dialog.querySelectorAll('button')).map((button) => button.textContent?.trim());
        expect(buttons.indexOf('Cancel')).toBeLessThan(buttons.lastIndexOf('Export properties'));

        fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
        expect(onClose).toHaveBeenCalledWith(undefined);
    });

    // On an object's page it asked to choose "selected objects", the object itself, before exporting.
    it("names the choices for an object's page, the object and CSV chosen", async () => {
        const onClose = vi.fn();
        renderWithProviders(<ExportPropertiesModal isOpen isExporting={false} onClose={onClose} scope="object" />);
        await screen.findByRole('dialog', { name: 'Export properties' });

        expect(radio('This object').checked).toBe(true);
        expect(radio('This object and its child objects').checked).toBe(false);
        expect(radio('CSV').checked).toBe(true);

        fireEvent.click(screen.getByRole('button', { name: 'Export properties' }));
        expect(onClose).toHaveBeenCalledWith('CSV', false);
    });

    it('says how many objects a list has selected, and exports all on request', async () => {
        const onClose = vi.fn();
        renderWithProviders(<ExportPropertiesModal isOpen isExporting={false} onClose={onClose} selectedCount={3} />);
        await screen.findByRole('dialog', { name: 'Export properties' });

        expect(radio('Selected objects (3)').checked).toBe(true);
        fireEvent.click(radio('All objects matching the search'));
        fireEvent.click(radio('JSON'));
        fireEvent.click(screen.getByRole('button', { name: 'Export properties' }));
        expect(onClose).toHaveBeenCalledWith('JSON', true);
    });

    it('offers only all objects when a list has nothing selected', async () => {
        renderWithProviders(<ExportPropertiesModal isOpen isExporting={false} onClose={() => {}} selectedCount={0} />);
        await screen.findByRole('dialog', { name: 'Export properties' });
        expect(screen.queryByRole('radio', { name: /^Selected objects/ })).toBeNull();
        expect(radio('All objects matching the search').checked).toBe(true);
    });

    it('keeps the choices and Cancel out of reach while exporting', async () => {
        renderWithProviders(<ExportPropertiesModal isOpen isExporting onClose={() => {}} selectedCount={3} />);
        await screen.findByRole('dialog', { name: 'Export properties' });
        expect(screen.getByRole('button', { name: 'Cancel' }).hasAttribute('disabled')).toBe(true);
        expect(radio('CSV').disabled).toBe(true);
    });
});
