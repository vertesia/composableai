import type { ContentObject } from '@vertesia/common';
import { Button } from '@vertesia/ui/core';
import { useUITranslation } from '@vertesia/ui/i18n';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { UniversalDocumentSource } from '../../../document-viewer/UniversalDocumentViewer.js';
import { ImagePanel } from '../../../media-viewer/ImagePanel.js';

type Resolver = (source: UniversalDocumentSource, disposition: 'inline' | 'attachment') => Promise<string>;

/**
 * The image of a document of another project. ImagePanel can't reach that project's client, so this hands it
 * the URL from the shared resolver. The URL expires, or names a file the document no longer has, so each opening
 * of the panel and each Retry resolves a new one, and only the latest lookup is shown.
 */
export function CrossProjectImagePanel({ object, resolveUrl }: { object: ContentObject; resolveUrl?: Resolver }) {
    const { t } = useUITranslation();
    const [attempt, setAttempt] = useState(0);
    const [image, setImage] = useState<{ url?: string; failed?: boolean }>({});
    const retry = useCallback(() => setAttempt((value) => value + 1), []);
    // Callers pass the resolver inline: a new function on a render is not a reason to look the URL up again.
    const latestResolveUrl = useRef(resolveUrl);
    latestResolveUrl.current = resolveUrl;

    useEffect(() => {
        let active = true;
        void attempt;
        setImage({});
        const source: UniversalDocumentSource = {
            id: object.id,
            title: object.name,
            fileName: object.content?.name || object.name,
            contentType: object.content?.type,
            sourcePath: object.content?.source,
        };
        Promise.resolve(latestResolveUrl.current?.(source, 'inline')).then(
            (url) => {
                if (active) setImage({ url });
            },
            () => {
                if (active) setImage({ failed: true });
            },
        );
        return () => {
            active = false;
        };
    }, [object, attempt]);

    if (image.failed) {
        return (
            <div role="alert" className="flex flex-col items-center gap-2 p-4">
                <p>{t('store.failedToLoadDocument')}</p>
                <Button variant="outline" onClick={retry}>
                    {t('agent.retry')}
                </Button>
            </div>
        );
    }
    // Keyed by attempt: a retry that resolves the same URL must still load the image again.
    return <ImagePanel key={attempt} url={image.url} onRetry={retry} />;
}
