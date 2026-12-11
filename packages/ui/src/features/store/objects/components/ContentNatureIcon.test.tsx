import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ContentNatureIcon, objectContentType } from './ContentNatureIcon';

/** The lucide icon drawn, from the class it puts on its svg (`lucide-file-off`, `lucide-file`…). */
function iconOf(contentType: string | null | undefined): string | undefined {
    const { container } = render(<ContentNatureIcon contentType={contentType} />);
    const svg = container.querySelector('svg');
    return [...(svg?.classList ?? [])].find((name) => name.startsWith('lucide-') && name !== 'lucide-icon');
}

describe('ContentNatureIcon', () => {
    it('draws a crossed-out file for an object without a file, and the plain file for an unknown type', () => {
        expect(iconOf(null)).toBe('lucide-file-off');
        expect(iconOf(undefined)).toBe('lucide-file');
        expect(iconOf('application/octet-stream')).toBe('lucide-file');
    });

    it('draws the nature of a file from its MIME type', () => {
        expect(iconOf('video/mp4')).toBe('lucide-video');
        expect(iconOf('image/jpeg')).toBe('lucide-image');
        expect(iconOf('application/pdf')).toBe('lucide-file-text');
        expect(iconOf('text/plain')).toBe('lucide-file-text');
    });

    it('draws a spreadsheet for Excel, OpenDocument, CSV and TSV files, not a document', () => {
        expect(iconOf('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')).toBe(
            'lucide-file-spreadsheet',
        );
        expect(iconOf('application/vnd.ms-excel')).toBe('lucide-file-spreadsheet');
        expect(iconOf('application/vnd.oasis.opendocument.spreadsheet')).toBe('lucide-file-spreadsheet');
        expect(iconOf('text/csv')).toBe('lucide-file-spreadsheet');
        expect(iconOf('text/tab-separated-values')).toBe('lucide-file-spreadsheet');
        expect(iconOf('application/vnd.openxmlformats-officedocument.wordprocessingml.document')).toBe(
            'lucide-file-text',
        );
    });
});

describe('objectContentType', () => {
    it("is the file's MIME type, or null without a file", () => {
        expect(objectContentType({ content: { type: 'image/png' } })).toBe('image/png');
        expect(objectContentType({ content: { source: 'gs://b/f' } })).toBeUndefined();
        expect(objectContentType({})).toBeNull();
        // The search's item for an object without a file.
        expect(objectContentType({ content: {} })).toBeNull();
    });
});
