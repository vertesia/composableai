import type { ContentObject } from '@vertesia/common';
import { Button, useFetch } from '@vertesia/ui/core';
import { useUITranslation } from '@vertesia/ui/i18n';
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
    const { t } = useUITranslation();
    const {
        data: url,
        error,
        refetch,
    } = useFetch(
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
    if (error) {
        return (
            <div role="alert" className="flex flex-col items-center gap-2 p-4">
                <p>{t('store.failedToLoadDocument')}</p>
                <Button variant="outline" onClick={() => void refetch()}>
                    {t('agent.retry')}
                </Button>
            </div>
        );
    }
    return <ImagePanel url={url} />;
}
