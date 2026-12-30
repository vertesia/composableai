/**
 * The part of react-pdf's `TextLayer.css` that a page needs, under the license below. It is not in the style sheets of
 * this package: an app that imports only some of them would show the text of each page twice.
 *
 * Copyright 2014 Mozilla Foundation, licensed under the Apache License, Version 2.0
 * (http://www.apache.org/licenses/LICENSE-2.0). Changed: only the rules that are used here, without the search highlights.
 * The layer starts at the left also where the interface is written from right to left: it has its own size, which can be
 * wider than a page that is turned. Tagged content is not `display: contents`: the structure of the page (headings,
 * tables) takes its text from it by `aria-owns`, which Chrome ignores for an element without a box.
 */
const PDF_TEXT_LAYER_CSS = `
:root { --react-pdf-text-layer: 1; }
.react-pdf__Page [data-main-rotation='90'] { transform: rotate(90deg) translateY(-100%); }
.react-pdf__Page [data-main-rotation='180'] { transform: rotate(180deg) translate(-100%, -100%); }
.react-pdf__Page [data-main-rotation='270'] { transform: rotate(270deg) translateX(-100%); }
.react-pdf__Page .textLayer {
    color-scheme: only light;
    position: absolute;
    text-align: initial;
    inset: 0 auto auto 0;
    overflow: clip;
    opacity: 1;
    line-height: 1;
    text-size-adjust: none;
    forced-color-adjust: none;
    transform-origin: 0 0;
    z-index: 0;
    --min-font-size: 1;
    --text-scale-factor: calc(var(--total-scale-factor) * var(--min-font-size));
    --min-font-size-inv: calc(1 / var(--min-font-size));
}
.react-pdf__Page .textLayer :is(span, br) {
    color: transparent;
    position: absolute;
    white-space: pre;
    cursor: text;
    margin: 0;
    transform-origin: 0 0;
}
.react-pdf__Page .textLayer > :not(.markedContent),
.react-pdf__Page .textLayer .markedContent span:not(.markedContent) {
    z-index: 1;
    --font-height: 0;
    font-size: calc(var(--text-scale-factor) * var(--font-height));
    --scale-x: 1;
    --rotate: 0deg;
    transform: rotate(var(--rotate)) scaleX(var(--scale-x)) scale(var(--min-font-size-inv));
}
.react-pdf__Page .textLayer .markedContent { position: static; }
.react-pdf__Page .textLayer span[role='img'] { user-select: none; cursor: default; }
.react-pdf__Page .textLayer ::selection { color: transparent; background: color-mix(in srgb, var(--primary) 25%, transparent); }
.react-pdf__Page .textLayer br::selection { background: transparent; }
.react-pdf__Page .textLayer .endOfContent {
    display: block;
    position: absolute;
    inset: 100% 0 0;
    z-index: 0;
    cursor: default;
    user-select: none;
}
.react-pdf__Page .textLayer.selecting .endOfContent { top: 0; }
`;

/** The styles of the text that lies, transparent, over each page. React adds them to the document once. */
export function PdfTextLayerStyles() {
    return (
        <style href="vertesia-pdf-text-layer" precedence="medium">
            {PDF_TEXT_LAYER_CSS}
        </style>
    );
}
