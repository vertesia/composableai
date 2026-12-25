import { Button, onActivateKey } from '@vertesia/ui/core';
import { useUITranslation } from '@vertesia/ui/i18n';
import { ExternalLink, X } from 'lucide-react';
import { createContext, type ReactNode, useCallback, useContext, useMemo, useState } from 'react';

interface ImageLightboxContextValue {
    openImage: (src: string, alt?: string) => void;
    closeImage: () => void;
}

const ImageLightboxContext = createContext<ImageLightboxContextValue | null>(null);

export function useImageLightbox() {
    const ctx = useContext(ImageLightboxContext);
    if (!ctx) {
        // Return a fallback that opens in new tab if no provider
        return {
            openImage: (src: string) => window.open(src, '_blank'),
            closeImage: () => {},
        };
    }
    return ctx;
}

interface ImageLightboxProviderProps {
    children: ReactNode;
}

export function ImageLightboxProvider({ children }: ImageLightboxProviderProps) {
    const [image, setImage] = useState<{ src: string; alt?: string } | null>(null);

    const openImage = useCallback((src: string, alt?: string) => {
        setImage({ src, alt });
    }, []);

    const closeImage = useCallback(() => {
        setImage(null);
    }, []);

    // Every message reads this context, so a new object on each render of the parent re-renders all of them.
    const value = useMemo(() => ({ openImage, closeImage }), [openImage, closeImage]);

    const { t } = useUITranslation();

    return (
        <ImageLightboxContext.Provider value={value}>
            {children}
            {image && (
                // biome-ignore lint/a11y/useSemanticElements: backdrop contains nested Button + <a> tags; button-in-button is invalid HTML so role="button" on a div is the pragmatic choice.
                <div
                    role="button"
                    tabIndex={-1}
                    aria-label={t('agent.close')}
                    className="fixed inset-0 z-[100] flex items-center justify-center bg-black/80 backdrop-blur-sm"
                    onClick={closeImage}
                    onKeyDown={onActivateKey(closeImage)}
                >
                    <div className="relative max-w-[90vw] max-h-[90vh]">
                        <img
                            src={image.src}
                            alt={image.alt || t('agent.enlargedView')}
                            className="max-w-full max-h-[90vh] object-contain rounded-lg shadow-2xl"
                        />
                        {/* Close button */}
                        <Button
                            variant="unstyled"
                            className="absolute top-2 inset-e-2 text-white bg-black/50 rounded-full p-2 hover:bg-black/70 transition-colors"
                            onClick={closeImage}
                            title={t('agent.close')}
                        >
                            <X className="size-6" />
                        </Button>
                        {/* Open in new tab button */}
                        <a
                            href={image.src}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="absolute bottom-2 inset-e-2 text-white bg-black/50 rounded-full p-2 hover:bg-black/70 transition-colors"
                            onClick={(e) => e.stopPropagation()}
                            title={t('agent.openInNewTab')}
                        >
                            <ExternalLink className="size-5" />
                        </a>
                    </div>
                </div>
            )}
        </ImageLightboxContext.Provider>
    );
}

// Clickable image component that opens in lightbox
interface LightboxImageProps {
    src: string;
    alt?: string;
    className?: string;
}

export function LightboxImage({ src, alt, className }: LightboxImageProps) {
    const { openImage } = useImageLightbox();

    const open = () => openImage(src, alt);

    return (
        <Button
            variant="unstyled"
            className="block p-0"
            onClick={(e) => {
                e.stopPropagation();
                open();
            }}
            aria-label={alt || src}
        >
            <img
                src={src}
                alt={alt}
                className={`cursor-pointer hover:opacity-90 transition-opacity ${className || ''}`}
            />
        </Button>
    );
}
