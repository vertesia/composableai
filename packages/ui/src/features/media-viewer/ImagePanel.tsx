import { ContentNature, type ContentObject, ImageRenditionFormat } from '@vertesia/common';
import { Button, cn, Spinner } from '@vertesia/ui/core';
import { useUITranslation } from '@vertesia/ui/i18n';
import { useUserSession } from '@vertesia/ui/session';
import { useCallback, useEffect, useState } from 'react';
import { useBrowserFileUrl } from '../document-viewer/useBrowserFileUrl.js';
import { WEB_SUPPORTED_IMAGE_FORMATS } from './formats.js';
import { SvgFrame } from './SvgFrame.js';
import { useStableMediaObject } from './useStableMediaObject.js';

const SVG_MIME = 'image/svg+xml';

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

function ImagePanelContent({ url, source, object, className, onRetry }: ImagePanelProps & { onRetry: () => void }) {
    const { t } = useUITranslation();
    const [failed, setFailed] = useState(false);
    const { client } = useUserSession();
    const browserFileUrl = useBrowserFileUrl(client.files, source ?? object?.content?.source ?? url);
    // A download ticket is fetched with the user's credential in the effect below, never as an <img> src.
    const directUrl = url && !client.files.isAuthenticatedDownloadUrl?.(url) ? url : undefined;
    const [imageUrl, setImageUrl] = useState<string | undefined>(directUrl);
    const [isLoading, setIsLoading] = useState<boolean>(!directUrl && (!!url || !!source || !!object));
    // The text of an SVG object, shown live, unless it turned out not to be showable that way.
    const [svg, setSvg] = useState<string>();
    const [svgUnusable, setSvgUnusable] = useState(false);
    const svgFailed = useCallback(() => {
        setSvg(undefined);
        setSvgUnusable(true);
    }, []);

    useEffect(() => {
        let active = true;
        setFailed(false);
        if (url && !client.files.isAuthenticatedDownloadUrl?.(url)) {
            setImageUrl(url);
            setIsLoading(false);
            return;
        }

        setImageUrl(undefined);

        const load = async () => {
            try {
                if (url) {
                    const resolved = await browserFileUrl({ url });
                    if (active) setImageUrl(resolved);
                    return;
                }
                if (source) {
                    const downloadUrl = await client.files.getDownloadUrl(source);
                    const resolved = await browserFileUrl(downloadUrl);
                    if (active) setImageUrl(resolved);
                    return;
                }

                if (!object) return;

                const mime = object.content?.type?.split(';', 1)[0].trim().toLowerCase();
                const isImage = object.metadata?.type === ContentNature.Image || mime?.startsWith('image/');
                if (!isImage) return;

                const isOriginalWebSupported = mime && WEB_SUPPORTED_IMAGE_FORMATS.includes(mime);

                // The rendition of an SVG is drawn without the fonts it imports, so show the document.
                if (mime === SVG_MIME && object.content?.source && !svgUnusable) {
                    try {
                        const text = await new Response(await client.files.downloadFile(object.content.source)).text();
                        if (active) setSvg(text);
                        return;
                    } catch {
                        // fall through to the rendition
                    }
                }

                try {
                    const rendition = await client.objects.getRendition(object.id, {
                        format: ImageRenditionFormat.jpeg,
                        generate_if_missing: false,
                        sign_url: true,
                    });
                    if (rendition.status === 'found' && rendition.renditions?.length) {
                        const resolved = await browserFileUrl({ url: rendition.renditions[0] });
                        if (active) setImageUrl(resolved);
                        return;
                    }
                } catch {
                    // fall through to original
                }

                if (isOriginalWebSupported && object.content?.source) {
                    const downloadUrl = await client.files.getDownloadUrl(object.content.source);
                    const resolved = await browserFileUrl(downloadUrl);
                    if (active) setImageUrl(resolved);
                } else if (active) {
                    setFailed(true);
                }
            } catch {
                if (active) setFailed(true);
            } finally {
                if (active) setIsLoading(false);
            }
        };

        if (url || source || object) {
            setIsLoading(true);
            void load();
        } else {
            setIsLoading(false);
        }
        return () => {
            active = false;
        };
    }, [url, source, object, client, browserFileUrl, svgUnusable]);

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
        return (
            <SvgFrame
                xml={svg}
                title={object?.name ?? t('intakePolicy.option.image')}
                className={className}
                onError={svgFailed}
            />
        );
    }

    if (!imageUrl) {
        return null;
    }

    return (
        <img
            src={imageUrl}
            alt={object?.name ?? t('intakePolicy.option.image')}
            onError={() => setFailed(true)}
            className={`w-full object-contain ${className ?? ''}`.trim()}
        />
    );
}
