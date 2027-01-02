import { Button, useFullscreenLayer } from '@vertesia/ui/core';
import { useUITranslation } from '@vertesia/ui/i18n';
import { Maximize2, X } from 'lucide-react';
import { useRef, useState } from 'react';
import { PdfPageSlider, type PdfPageSliderProps } from './PdfPageSlider';

interface FullscreenPageSliderProps extends Omit<PdfPageSliderProps, 'compact' | 'headerExtra' | 'headerEnd'> {
    /** What it is, for screen readers, in full screen. */
    label: string;
}

/** The pages with their controls, in the room that the host gives or in full screen. */
export function FullscreenPageSlider({ label, className, headerContainer, ...props }: FullscreenPageSliderProps) {
    const { t } = useUITranslation();
    const [isFullscreen, setIsFullscreen] = useState(false);
    const viewerRef = useRef<HTMLDivElement>(null);
    const fullscreenButtonRef = useRef<HTMLButtonElement>(null);
    const layerProps = useFullscreenLayer(viewerRef, {
        label,
        isOpen: isFullscreen,
        onClose: () => setIsFullscreen(false),
        returnFocusRef: fullscreenButtonRef,
    });

    // The same slider in both layouts: opening fullscreen keeps the loaded file instead of fetching it again.
    return (
        <div
            ref={viewerRef}
            {...layerProps}
            className={
                isFullscreen
                    ? 'fixed inset-0 bg-background z-50 flex flex-col overflow-hidden outline-none'
                    : 'relative h-full flex flex-col'
            }
        >
            <PdfPageSlider
                {...props}
                // min-h-0 lets the slider shrink below its content in the fullscreen column
                className={isFullscreen ? 'flex-1 min-h-0' : className}
                compact={!isFullscreen}
                headerContainer={isFullscreen ? undefined : headerContainer}
                headerExtra={
                    isFullscreen ? undefined : (
                        <Button
                            ref={fullscreenButtonRef}
                            title={t('pdf.fullscreen')}
                            tooltipPlacement="bottom"
                            variant="unstyled"
                            className="p-1 rounded cursor-pointer transition-colors text-muted hover:text-foreground hover:bg-muted"
                            onClick={() => setIsFullscreen(true)}
                        >
                            <Maximize2 className="size-4" />
                        </Button>
                    )
                }
                headerEnd={
                    isFullscreen && (
                        <Button
                            variant="ghost"
                            size="xs"
                            onClick={() => setIsFullscreen(false)}
                            title={t('pdf.closeFullscreen')}
                        >
                            <X className="size-4" />
                        </Button>
                    )
                }
            />
        </div>
    );
}
