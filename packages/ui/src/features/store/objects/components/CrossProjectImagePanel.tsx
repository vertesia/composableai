import type { ContentObject } from '@vertesia/common';
import { useFetch } from '@vertesia/ui/core';
import type { UniversalDocumentSource } from '../../../document-viewer/UniversalDocumentViewer.js';
import { ImagePanel } from '../../../media-viewer/ImagePanel.js';

/**
 * The image of a document of another project. ImagePanel can't reach that project's client, so this hands it
 * the URL from the shared resolver. The URL expires, so each opening of the panel (a new mount) resolves its own.
 */
export function CrossProjectImagePanel({
    object,
    resolveUrl,
}: {
    object: ContentObject;
    resolveUrl?: (source: UniversalDocumentSource, disposition: 'inline' | 'attachment') => Promise<string>;
}) {
    const { data: url } = useFetch(
        async () =>
            resolveUrl?.(
                {
                    id: object.id,
                    title: object.name,
                    fileName: object.content?.name || object.name,
                    contentType: object.content?.type,
                    sourcePath: object.content?.source,
                },
                'inline',
            ),
        [object.id],
    );
    return <ImagePanel url={url} />;
}
