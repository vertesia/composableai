import { Button } from '@vertesia/ui/core';
import { useUITranslation } from '@vertesia/ui/i18n';
import { ImageIcon } from 'lucide-react';
import { type MouseEvent, type ReactNode, useState } from 'react';
import { acceptUrls, externalHosts, externalImageHost, isHeldUrl } from './externalUrlPolicy';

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
    const [, setAcceptedUrl] = useState<string>();

    if (!src || !isHeldUrl(src)) return children;

    const label = t('markdown.loadExternalImage', { host: externalImageHost(src) });
    const load = () => {
        acceptUrls([src]);
        setAcceptedUrl(src);
    };
    return <LoadExternalButton alt={alt} label={label} onLoad={load} />;
}

export interface ExternalContentButtonProps {
    /** The held URLs of one piece of content, such as a mockup or a chart. */
    urls: readonly string[];
    /** Called once the URLs are accepted, to render the content again. */
    onLoad: () => void;
}

/** The button under content drawn without its external resources. Renders nothing when none is held. */
export function ExternalContentButton({ urls, onLoad }: ExternalContentButtonProps) {
    const { t } = useUITranslation();
    if (urls.length === 0) return null;

    const label = t('markdown.loadExternalContent', { host: externalHosts(urls).join(', ') });
    const load = () => {
        acceptUrls(urls);
        onLoad();
    };
    return <LoadExternalButton label={label} onLoad={load} />;
}

function LoadExternalButton({ alt, label, onLoad }: { alt?: string; label: string; onLoad: () => void }) {
    const load = (event: MouseEvent) => {
        // The rich text editor can draw the image inside a link, which must not open.
        event.preventDefault();
        event.stopPropagation();
        onLoad();
    };
    return (
        <Button
            variant="outline"
            size="sm"
            className="my-1 h-auto max-w-full self-start whitespace-normal py-1"
            aria-label={alt ? `${alt}. ${label}` : label}
            onClick={load}
        >
            <ImageIcon className="size-4 shrink-0" aria-hidden="true" />
            {alt && <span className="text-start wrap-anywhere">{alt}</span>}
            <span className="text-start text-muted wrap-anywhere">{label}</span>
        </Button>
    );
}
