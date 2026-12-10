import { useEffect, useMemo, useState } from 'react';

/**
 * What the framed document may load: pictures embedded in it, its own styles, and Google Fonts,
 * which generated SVGs name their typefaces from. Nothing else leaves the frame.
 */
const FRAME_POLICY = [
    "default-src 'none'",
    'img-src data:',
    "style-src 'unsafe-inline' https://fonts.googleapis.com",
    'font-src data: https://fonts.gstatic.com',
].join('; ');

export interface SvgDimensions {
    width: number;
    height: number;
    /** The document's coordinate system: min-x, min-y, width and height in user units. */
    viewBox: [number, number, number, number];
}

/** The display size and coordinate system of an SVG root, or nothing when it declares no usable size. */
export function svgDimensions(root: Element): SvgDimensions | undefined {
    const box = (root.getAttribute('viewBox') ?? '')
        .trim()
        .split(/[\s,]+/)
        .map(Number);
    const declared = box.length === 4 && box.every(Number.isFinite) && box[2] > 0 && box[3] > 0;
    const width = pixels(root.getAttribute('width')) || (declared ? box[2] : 0);
    const height = pixels(root.getAttribute('height')) || (declared ? box[3] : 0);
    if (!(width > 0) || !(height > 0)) return undefined;
    return { width, height, viewBox: declared ? [box[0], box[1], box[2], box[3]] : [0, 0, width, height] };
}

/** A length attribute as a number, unless it is a percentage of a viewport this code does not know. */
function pixels(length: string | null): number {
    return !length || length.trim().endsWith('%') ? 0 : Number.parseFloat(length);
}

/**
 * The page `SvgFrame` shows: the document scaled to fill the frame, under a policy that lets it load
 * its fonts and nothing else. Nothing is returned for text that is not an SVG with a usable size.
 */
export function svgFramePage(xml: string): (SvgDimensions & { html: string }) | undefined {
    const root = new DOMParser().parseFromString(xml, 'image/svg+xml').documentElement;
    if (root.localName !== 'svg') return undefined;
    const dimensions = svgDimensions(root);
    if (!dimensions) return undefined;
    root.setAttribute('viewBox', dimensions.viewBox.join(' '));
    root.setAttribute('width', '100%');
    root.setAttribute('height', '100%');
    const html =
        `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${FRAME_POLICY}">` +
        '<style>html,body{margin:0;height:100%;overflow:hidden}svg{display:block}</style>' +
        new XMLSerializer().serializeToString(root);
    return { ...dimensions, html };
}

interface SvgFrameProps {
    /** The SVG document, as text. */
    xml: string;
    title: string;
    className?: string;
    /** Called when the text is not an SVG that can be shown. */
    onError?: () => void;
}

/**
 * Shows an SVG as a live document rather than a picture, so its text is drawn in the fonts it names:
 * a browser loads no font for an SVG used as an image. The frame is sandboxed, so the document runs
 * no script and its ids and styles stay apart from the page.
 */
export function SvgFrame({ xml, title, className, onError }: SvgFrameProps) {
    const page = useMemo(() => svgFramePage(xml), [xml]);
    const [url, setUrl] = useState<string>();
    useEffect(() => {
        if (!page) {
            onError?.();
            return;
        }
        const created = URL.createObjectURL(new Blob([page.html], { type: 'text/html' }));
        setUrl(created);
        return () => {
            setUrl(undefined);
            URL.revokeObjectURL(created);
        };
    }, [page, onError]);

    if (!page || !url) return null;
    return (
        <iframe
            title={title}
            sandbox=""
            src={url}
            className={`w-full max-w-full overflow-hidden border-0 ${className ?? ''}`.trim()}
            style={{ aspectRatio: `${page.width} / ${page.height}` }}
        />
    );
}
