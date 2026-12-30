import { afterEach, describe, expect, it, vi } from 'vitest';
import { i18nInstance } from '../../../../../i18n/index.js';
import { formatFileSize } from '../../components/fileSize';
import { DocumentTableColumn } from '../../layout/DocumentTableColumn';
import { defaultObjectsLayout } from '../../layout/defaultLayouts';
import { DeleteObjectsAction } from './DeleteObjectsAction';

vi.mock('@vertesia/ui/router', () => ({ useNavigate: () => vi.fn() }));

afterEach(async () => {
    await i18nInstance.changeLanguage('en');
});

describe('texts of the static objects', () => {
    it('write the numbers of the region of the browser', async () => {
        const languages = vi.spyOn(navigator, 'languages', 'get').mockReturnValue(['de-CH']);
        await i18nInstance.changeLanguage('de');
        expect(formatFileSize(1536)).toBe('1.5 KB');
        languages.mockRestore();
    });

    it('follow a change of language after the module is loaded', async () => {
        const columns = defaultObjectsLayout.map((column) => new DocumentTableColumn(column));
        expect(DeleteObjectsAction.name).toBe('Delete');
        expect(columns.map((column) => column.name)).toEqual(['ID', 'Name', 'Type', 'Status', 'Updated']);
        expect(formatFileSize(1536, 2)).toBe('1.50 KB');
        expect([0, 1, 2].map((bytes) => formatFileSize(bytes))).toEqual(['0 Bytes', '1 Byte', '2 Bytes']);

        await i18nInstance.changeLanguage('fr');

        expect(DeleteObjectsAction.name).toBe('Supprimer');
        expect(DeleteObjectsAction.confirmationText).toMatch(/^Voulez-vous|^Êtes-vous/);
        expect(columns.map((column) => column.name)).toEqual(['ID', 'Nom', 'Type', 'Statut', 'Mis à jour']);
        expect(formatFileSize(1536, 2)).toBe('1,50 Ko');
        expect([1, 2].map((bytes) => formatFileSize(bytes))).toEqual(['1 octet', '2 octets']);
    });
});
