import type { ContentObject } from '@vertesia/common';
import { useMemo } from 'react';
import {
    type UniversalDocumentSource,
    UniversalDocumentViewer,
} from '../../../document-viewer/UniversalDocumentViewer.js';

/**
 * The PDF of a document. The viewer reloads when its source changes, so the source is built once per object:
 * switching to another panel keeps the loaded PDF, and a new version of the object loads it again.
 */
export function PdfPreviewPanel({
    object,
    resolveUrl,
}: {
    object: ContentObject;
    resolveUrl?: (source: UniversalDocumentSource, disposition: 'inline' | 'attachment') => Promise<string>;
}) {
    const source = useMemo<UniversalDocumentSource>(
        () => ({
            id: object.id,
            title: object.name,
            fileName: object.content?.name || object.name,
            contentType: object.content?.type,
            sourcePath: object.content?.source,
        }),
        [object],
    );

    return (
        <div className="h-full">
            <UniversalDocumentViewer source={source} className="h-full" showHeader={false} resolveUrl={resolveUrl} />
        </div>
    );
}
