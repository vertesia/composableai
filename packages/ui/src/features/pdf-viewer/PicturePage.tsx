import { Center, Spinner } from '@vertesia/ui/core';
import { type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { pictureGeometry } from './annotations/picture.js';
import type { PdfThumbnailListProps } from './PdfPageRenderer.js';
import { createPageLayout, type PdfViewRotation, turnedAspectRatio } from './pageLayout.js';
import { turnedBox } from './turnedBox.js';

/** A picture shown in place of the pages of a PDF. */
export interface PagePicture {
    alt: string;
    /** Resolves a larger copy of it, when what is shown is a reduced one and the browser can show the other. */
    getOriginal?: () => Promise<string>;
}

// How much the proportions of a copy may differ from those of its original, beside the rounding to pixels (chosen)
const MAX_RATIO_DIFFERENCE = 0.02;

interface PicturePageProps
    extends Required<Pick<PdfThumbnailListProps, 'calculateItemHeight' | 'onLayoutChange' | 'onPageCountChange'>> {
    url: string;
    picture: PagePicture;
    rotation: PdfViewRotation;
    /** In CSS pixels, once turned. */
    width?: number;
    isZoomed: boolean;
    /** Width over height, before it is turned. */
    onAspectRatioChange: (aspectRatio: number) => void;
    onLoadError?: (error: Error) => void;
    renderPage: PdfThumbnailListProps['renderThumbnail'];
}

/** A picture as the only page of a viewer, as `PdfThumbnailList` draws the pages of a PDF. Its key is its address. */
export function PicturePage({
    url,
    picture: { alt, getOriginal },
    rotation,
    width,
    isZoomed,
    onAspectRatioChange,
    onLayoutChange,
    onPageCountChange,
    onLoadError,
    calculateItemHeight,
    renderPage,
}: PicturePageProps): ReactNode {
    /** Its size as the browser shows it: turned as the camera that took it says. */
    const [size, setSize] = useState<{ width: number; height: number }>();
    const [original, setOriginal] = useState<string>();
    /** Kept while the zoom goes down and up again: each download of it can be large. */
    const loadingRef = useRef<Promise<HTMLImageElement>>(undefined);
    const aspectRatio = size && size.width / size.height;
    const geometry = useMemo(() => size && pictureGeometry(size), [size]);
    const height =
        aspectRatio && width
            ? Math.max(1, Math.round(width / turnedAspectRatio({ aspectRatio, rotation: 0 }, rotation)))
            : undefined;

    useLayoutEffect(() => {
        if (height !== undefined) onLayoutChange(createPageLayout([calculateItemHeight(height)]));
    }, [height, onLayoutChange, calculateItemHeight]);

    // At the size of the view, the reduced copy is enough.
    const drawnWidth = rotation % 180 === 0 ? width : height;
    const isTooSmall =
        isZoomed && size !== undefined && (drawnWidth ?? 0) * (window.devicePixelRatio || 1) > size.width;
    const wantsOriginal = isTooSmall && getOriginal !== undefined && original === undefined;
    useEffect(() => {
        if (!wantsOriginal || !getOriginal || !size) return;
        let isActive = true;
        const load = async () => {
            const loaded = new Image();
            loaded.src = await getOriginal();
            // Drawn only once it is there: the copy stays until then.
            await loaded.decode();
            return loaded;
        };
        loadingRef.current ??= load();
        loadingRef.current.then(
            (loaded) => {
                if (!isActive) return;
                // A copy made by an earlier version can lie on its side: what is drawn on it would not fit the original.
                const { width, height } = size;
                const ratio = (loaded.naturalWidth * height) / (loaded.naturalHeight * width);
                // The short side of a narrow one can be rounded by more than that.
                const maxDifference = Math.max(MAX_RATIO_DIFFERENCE, 1 / Math.min(width, height));
                if (Math.abs(ratio - 1) <= maxDifference) setOriginal(loaded.src);
            },
            (error: unknown) => {
                loadingRef.current = undefined;
                console.warn('The original of this picture cannot be shown', error);
            },
        );
        return () => {
            isActive = false;
        };
    }, [wantsOriginal, getOriginal, size]);

    const image = (
        <img
            src={original ?? url}
            alt={alt}
            // What the pointer drags is an annotation.
            draggable={false}
            // White as paper: a transparent one can have black lines.
            className="absolute inset-0 size-full max-w-none select-none bg-white"
            style={turnedBox(rotation, width ?? 0, height ?? 0)}
            onLoad={({ currentTarget: { naturalWidth, naturalHeight } }) => {
                // The original has the same proportions, and is the same picture for what is drawn on it.
                if (size || !naturalWidth || !naturalHeight) return;
                setSize({ width: naturalWidth, height: naturalHeight });
                onAspectRatioChange(naturalWidth / naturalHeight);
                onPageCountChange(1);
            }}
            onError={() => onLoadError?.(new Error('The picture could not be loaded'))}
        />
    );
    if (!width || !height) {
        return (
            <Center className="relative size-full">
                <Spinner size="lg" />
                <div className="invisible absolute">{image}</div>
            </Center>
        );
    }
    return renderPage({
        pageNumber: 1,
        isSelected: true,
        pageElement: (
            <div className="relative" style={{ width, height }}>
                {image}
            </div>
        ),
        pageHeight: height,
        geometry,
        onSelect: () => {},
    });
}
