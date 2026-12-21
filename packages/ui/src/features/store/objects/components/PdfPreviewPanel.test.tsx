import type { ContentObject } from '@vertesia/common';
import { expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../../../__tests__/test-utils.js';

const { viewer } = vi.hoisted(() => ({ viewer: vi.fn((_props: { source: unknown }) => null) }));
vi.mock('../../../document-viewer/UniversalDocumentViewer.js', () => ({ UniversalDocumentViewer: viewer }));

import { PdfPreviewPanel } from './PdfPreviewPanel.js';

it('keeps the source of an unchanged object, so the viewer does not load the PDF again', () => {
    const object = { id: 'object', name: 'Contract', content: { source: 'contract', etag: '1' } } as ContentObject;
    const view = renderWithProviders(<PdfPreviewPanel object={object} />);
    view.rerender(<PdfPreviewPanel object={object} />);
    view.rerender(
        <PdfPreviewPanel object={{ ...object, content: { ...object.content, etag: '2' } } as ContentObject} />,
    );

    const sources = viewer.mock.calls.map(([props]) => props.source);
    expect(sources).toHaveLength(3);
    expect(sources[1]).toBe(sources[0]);
    expect(sources[2]).not.toBe(sources[0]);
});
