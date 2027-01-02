import { ContentNature, type ContentObject, ImageRenditionFormat } from '@vertesia/common';
import { useUserSession } from '@vertesia/ui/session';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useBrowserFileUrl } from '../document-viewer/useBrowserFileUrl.js';
import { WEB_SUPPORTED_IMAGE_FORMATS } from './formats.js';

const SVG_MIME = 'image/svg+xml';

interface ImageSource {
    url?: string;
    source?: string;
    /** The same one as long as its file is the same: see `useStableMediaObject`. */
    object?: ContentObject;
}

/** What a browser can show of an image: an address, or the text of an SVG object. Priority: `url` > `source` > `object`. */
export function useImageUrl({ url, source, object }: ImageSource) {
    const [failed, setFailed] = useState(false);
    const { client } = useUserSession();
    const browserFileUrl = useBrowserFileUrl(client.files, source ?? object?.content?.source ?? url);
    // A download ticket is fetched with the user's credential in the effect below, never as an <img> src.
    const directUrl = url && !client.files.isAuthenticatedDownloadUrl?.(url) ? url : undefined;
    const [imageUrl, setImageUrl] = useState<string | undefined>(directUrl);
    const [isLoading, setIsLoading] = useState<boolean>(!directUrl && (!!url || !!source || !!object));
    /** Whether it is the reduced copy of an original that the browser can show too, and that does not move as a GIF can. */
    const [isReduced, setIsReduced] = useState(false);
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
        setIsReduced(false);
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
                        if (!active) return;
                        setImageUrl(resolved);
                        setIsReduced(!!isOriginalWebSupported && mime !== 'image/gif' && !!object.content?.source);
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

    const original = isReduced ? object?.content?.source : undefined;
    const getOriginal = useMemo(
        () => original && (async () => await browserFileUrl(await client.files.getDownloadUrl(original))),
        [original, client, browserFileUrl],
    );

    return { imageUrl, getOriginal: getOriginal || undefined, svg, failed, isLoading, setFailed, svgFailed };
}
