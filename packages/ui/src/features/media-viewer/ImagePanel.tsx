import type { ContentObject } from '@vertesia/common';
import { Button, cn, Spinner } from '@vertesia/ui/core';
import { useUITranslation } from '@vertesia/ui/i18n';
import { useMemo, useState } from 'react';
import type { PdfAnnotations } from '../pdf-viewer/annotations/types.js';
import { FullscreenPageSlider } from '../pdf-viewer/FullscreenPageSlider.js';
import { SvgFrame } from './SvgFrame.js';
import { useImageUrl } from './useImageUrl.js';
import { useStableMediaObject } from './useStableMediaObject.js';

interface ImagePanelProps {
    /** Direct signed URL — used as-is, no resolution. */
    url?: string;
    /** Storage path; resolved via `client.files.getDownloadUrl`. */
    source?: string;
    /**
     * ContentObject — an SVG is shown as the document itself; anything else tries the JPEG rendition
     * first and falls back to the original if web-supported.
     */
    object?: ContentObject;
    /** Extra classes for the wrapper. */
    className?: string;
    /** Called by Retry instead of loading the same `url` again, for a URL the caller must resolve anew. */
    onRetry?: () => void;
    /** The annotations of `object`, with the tools to change them. Not for an SVG. The image then has controls too. */
    annotations?: PdfAnnotations;
    /** A flex row of the host that gets these controls, except in full screen. `null` until it is there. */
    headerContainer?: HTMLElement | null;
}

/**
 * Renders an image from a direct URL, a storage source path, or a Vertesia ContentObject.
 * Resolution priority: `url` > `source` > `object`.
 */
export function ImagePanel(givenProps: ImagePanelProps) {
    // Not reloaded when the page reloads the same object (after an edit).
    const props = { ...givenProps, object: useStableMediaObject(givenProps.object) };
    const [attempt, setAttempt] = useState(0);
    const identity =
        props.url ??
        props.source ??
        `${props.object?.id}:${props.object?.content?.source}:${props.object?.content?.etag}`;
    return (
        <ImagePanelContent
            key={`${identity}:${attempt}`}
            {...props}
            onRetry={props.onRetry ?? (() => setAttempt((value) => value + 1))}
        />
    );
}

function ImagePanelContent({
    url,
    source,
    object,
    className,
    onRetry,
    annotations,
    headerContainer,
}: ImagePanelProps & { onRetry: () => void }) {
    const { t } = useUITranslation();
    const { imageUrl, getOriginal, svg, failed, isLoading, setFailed, svgFailed } = useImageUrl({
        url,
        source,
        object,
    });
    const alt = object?.name ?? t('intakePolicy.option.image');
    const picture = useMemo(() => ({ alt, getOriginal }), [alt, getOriginal]);

    if (isLoading) {
        return (
            <div className={cn('flex items-center justify-center', className)}>
                <Spinner size="md" />
            </div>
        );
    }

    if (failed) {
        return (
            <div role="alert" className={`flex flex-col items-center gap-2 p-4 ${className ?? ''}`.trim()}>
                <p>{t('store.failedToLoadDocument')}</p>
                <Button variant="outline" onClick={onRetry}>
                    {t('agent.retry')}
                </Button>
            </div>
        );
    }

    if (svg) {
        return <SvgFrame xml={svg} title={alt} className={className} onError={svgFailed} />;
    }

    if (!imageUrl) {
        return null;
    }

    if (annotations) {
        return (
            <FullscreenPageSlider
                label={t('pdf.imageViewer')}
                pdfUrl={imageUrl}
                picture={picture}
                pageCount={1}
                currentPage={1}
                onChange={() => {}}
                onLoadError={() => setFailed(true)}
                className="h-full"
                annotations={annotations}
                headerContainer={headerContainer}
            />
        );
    }

    return (
        <img
            src={imageUrl}
            alt={alt}
            onError={() => setFailed(true)}
            className={`w-full object-contain ${className ?? ''}`.trim()}
        />
    );
}
