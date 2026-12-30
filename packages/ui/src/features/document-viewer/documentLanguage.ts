import type { ContentMetadata, ContentObject } from '@vertesia/common';

/**
 * An HTML document for a preview in a frame. It says its language, unless it does already: a parser ignores what a
 * second `<html>` repeats. The keyboard scrolls it, so the focus must show: a page cannot style a frame that has it.
 */
export function toHtmlPreview(html: string, language: string | undefined): string {
    const lang = language ? ` lang="${language}"` : '';
    const style = 'html:focus-visible { outline: 2px solid LinkText; outline-offset: -2px; }';
    return `${html}<html${lang} tabindex="0"><style>${style}</style>`;
}

/**
 * The main language of a document, for the `lang` of what shows its content: a screen reader then reads it with the
 * right voice, whatever the language of the page. Intake detects it, the main one first.
 */
export function getDocumentLanguage(object: Pick<ContentObject, 'metadata'> | undefined): string | undefined {
    const language = (object?.metadata as ContentMetadata | undefined)?.languages?.[0];
    if (!language) return undefined;
    try {
        return Intl.getCanonicalLocales(language)[0];
    } catch {
        // Not a language tag: a wrong `lang` is worse than none.
        return undefined;
    }
}
