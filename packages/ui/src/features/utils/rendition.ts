import type { VertesiaClient } from '@vertesia/client';
import { type ContentObjectItem, ImageRenditionFormat } from '@vertesia/common';
import { i18nInstance, NAMESPACE } from '@vertesia/ui/i18n';
import { isImage, isPdf, isVideo } from './mimeType.js';

//TODO we must use a setting in Env.
const env = import.meta.env;

const RENDITION_OPTIONS = {
    max_hw: env?.VITE_RENDITION_HW || 256,
    format: ImageRenditionFormat.jpeg,
    generate_if_missing: true,
    // Only the first image is shown, so a PDF must not render its other pages.
    first_page_only: true,
};

const RENDITION_ID = 'vertesia.content_store.renditionId';

export async function retrieveRendition(
    client: VertesiaClient,
    doc: ContentObjectItem,
    setRenditionUrl: (url: string) => void,
    setRenditionAlt: (alt: string) => void,
    setRenditionStatus: (status: string) => void,
    signal?: AbortSignal,
    /** The largest side of the rendition, in pixels: larger for a larger display. Defaults to 256. */
    maxHw: number = RENDITION_OPTIONS.max_hw,
) {
    const t = i18nInstance.getFixedT(null, NAMESPACE);
    if (!doc?.content?.type || !(isImage(doc.content.type) || isVideo(doc.content.type) || isPdf(doc.content.type))) {
        setRenditionStatus(t('rendition.unavailable'));
        return;
    }

    setRenditionStatus(t('rendition.preparing'));
    const currentTime = Date.now() / 1000;

    const savedId = localStorage.getItem(`${RENDITION_ID}_${doc.id}_${maxHw}`);
    const elapsedTime = localStorage.getItem(`${RENDITION_ID}_${doc.id}_${maxHw}_time`);

    if (savedId?.length && elapsedTime && Math.abs(currentTime - parseInt(elapsedTime, 10)) <= 900) {
        setRenditionUrl(savedId);
        setRenditionAlt(t('rendition.alt', { name: doc.name }));
        setRenditionStatus('ready');
        return savedId;
    }

    setRenditionStatus(t('rendition.preparing'));
    client.objects
        .getRendition(doc.id, { ...RENDITION_OPTIONS, max_hw: maxHw })
        .then((response) => {
            if (signal?.aborted) return;
            if (response.status === 'generating') {
                setRenditionStatus(t('rendition.preparing'));
                setRenditionUrl('');
                setRenditionAlt('');
                // Check again in a minute. Once the caller has gone away, the check is skipped.
                setTimeout(() => {
                    if (signal?.aborted) return;
                    void retrieveRendition(
                        client,
                        doc,
                        setRenditionUrl,
                        setRenditionAlt,
                        setRenditionStatus,
                        signal,
                        maxHw,
                    );
                }, 60000);
            } else if (response.status === 'failed') {
                setRenditionStatus(t('rendition.unavailable'));
                setRenditionUrl('');
                setRenditionAlt('');
                return;
            } else {
                if (!response?.renditions?.length) {
                    setRenditionStatus(t('rendition.unavailable'));
                    setRenditionUrl('');
                    setRenditionAlt('');
                    return;
                }
                const rendition = response.renditions[0];

                localStorage.setItem(`${RENDITION_ID}_${doc.id}_${maxHw}`, rendition);
                localStorage.setItem(`${RENDITION_ID}_${doc.id}_${maxHw}_time`, (Date.now() / 1000).toString());
                setRenditionUrl(rendition);
                setRenditionAlt(t('rendition.alt', { name: doc.name }));
                setRenditionStatus('ready');
                console.log(`Rendition for document ${doc.id} retrieved successfully: ${rendition}`);
            }
        })
        .catch((error) => {
            if (signal?.aborted) return;
            setRenditionStatus(t('rendition.unavailable'));
            console.warn('Failed to retrieve rendition:', error);
            setRenditionUrl('');
            setRenditionAlt('');
        });
}
