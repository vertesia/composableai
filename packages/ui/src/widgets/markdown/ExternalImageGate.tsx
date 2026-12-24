import { Button } from '@vertesia/ui/core';
import { useUITranslation } from '@vertesia/ui/i18n';
import { ImageIcon } from 'lucide-react';
import { type MouseEvent, type ReactNode, useState } from 'react';

/** The external image URLs the user chose to load, so that a message rendered again does not ask again. */
const acceptedUrls = new Set<string>();

/**
 * The host an image would be requested from, or undefined when that is no other host: a relative or same-origin
 * URL, or a `data:` or `blob:` one. The URL is resolved the way the browser resolves it for `<img src>`, so
 * `//host` and `/\\host` count as external.
 */
export function externalImageHost(src: string | undefined): string | undefined {
    if (!src) return undefined;
    try {
        const url = new URL(src, window.location.href);
        const isHttp = url.protocol === 'https:' || url.protocol === 'http:';
        return isHttp && url.origin !== window.location.origin ? url.host : undefined;
    } catch {
        // The browser cannot parse it either, so it requests nothing.
        return undefined;
    }
}

export interface ExternalImageGateProps {
    src?: string;
    alt?: string;
    /** The image, rendered at once for our own images and after a click for those of another host. */
    children: ReactNode;
}

/**
 * Holds back an image of another host until the user asks for it. Markdown is often written by an agent, and an
 * agent misled by what it read can put private data in an image URL: a browser that loads the image sends that
 * data to the host without any user action. Images the platform stores (`artifact:`, `image:`) do not come here.
 */
export function ExternalImageGate({ src, alt, children }: ExternalImageGateProps) {
    const { t } = useUITranslation();
    const [acceptedUrl, setAcceptedUrl] = useState<string>();
    const host = externalImageHost(src);

    if (!src || !host || acceptedUrl === src || acceptedUrls.has(src)) return children;

    const load = (event: MouseEvent) => {
        // The rich text editor can draw the image inside a link, which must not open.
        event.preventDefault();
        event.stopPropagation();
        acceptedUrls.add(src);
        setAcceptedUrl(src);
    };

    const label = t('markdown.loadExternalImage', { host });
    return (
        <Button
            variant="outline"
            size="sm"
            className="my-1 h-auto max-w-full whitespace-normal py-1"
            aria-label={alt ? `${alt}. ${label}` : label}
            onClick={load}
        >
            <ImageIcon className="size-4 shrink-0" aria-hidden="true" />
            {alt && <span className="text-start wrap-anywhere">{alt}</span>}
            <span className="text-start text-muted wrap-anywhere">{label}</span>
        </Button>
    );
}
