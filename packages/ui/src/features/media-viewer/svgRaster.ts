import { prepareSvgSource } from './svgRasterSource.js';

/** Longest side of a rasterized SVG, in pixels, unless the caller sets its own. */
const DEFAULT_MAX_SIDE = 2048;
/** Size used when an SVG declares no intrinsic size. */
const FALLBACK_SIDE = 512;

export interface RasterizeSvgOptions {
    /** Longest side of the PNG, in pixels. The SVG is drawn at its declared size, scaled down to fit. */
    maxSide?: number;
    /**
     * Embed the Google Fonts the SVG imports, so its text is drawn in them: a browser loads nothing
     * for an SVG drawn as an image. A font that cannot be fetched is left out, and its text falls back
     * to another typeface. The page must be allowed to fetch both Google Fonts hosts.
     */
    embedFonts?: boolean;
}

/**
 * Draws an SVG into a PNG. The SVG is decoded as an image, where a browser runs no script and loads no
 * external resources, and the canvas output is inert pixels. The SVG's own blob: URL is never rendered
 * or handed to the page, and is revoked once decoded.
 */
export async function rasterizeSvg(svg: Blob | string, options: RasterizeSvgOptions = {}): Promise<Blob> {
    const { maxSide = DEFAULT_MAX_SIDE, embedFonts = false } = options;
    const source = URL.createObjectURL(await prepareSvgSource(svg, embedFonts));
    try {
        const image = new Image();
        image.decoding = 'async';
        image.src = source;
        await image.decode();
        const width = image.naturalWidth || FALLBACK_SIDE;
        const height = image.naturalHeight || FALLBACK_SIDE;
        const scale = Math.min(1, maxSide / Math.max(width, height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(width * scale));
        canvas.height = Math.max(1, Math.round(height * scale));
        const context = canvas.getContext('2d');
        if (!context) throw new Error('Canvas 2D context unavailable');
        context.drawImage(image, 0, 0, canvas.width, canvas.height);
        return await new Promise<Blob>((resolve, reject) => {
            canvas.toBlob((png) => (png ? resolve(png) : reject(new Error('SVG rasterization failed'))), 'image/png');
        });
    } finally {
        URL.revokeObjectURL(source);
    }
}
