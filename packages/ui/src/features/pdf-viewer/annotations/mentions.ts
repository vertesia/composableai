import type { PdfAnnotationMention } from './types.js';

/**
 * What a word goes on with, except in the scripts that have no space between words: "@田中さん" mentions 田中. Their marks
 * belong to several scripts, so `scx`. The variation selectors at the end of some emojis are marks too.
 */
const WORD =
    '(?![\\p{scx=Han}\\p{scx=Hiragana}\\p{scx=Katakana}\\p{scx=Hangul}\\p{scx=Thai}\\p{Variation_Selector}])[\\p{L}\\p{N}\\p{M}]';
/** An `@` after one of these is in an email address, not a mention. */
const BEFORE = `(?<!${WORD}|[_.])`;

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** A text in parts: the names that it mentions, each after an `@`, and what is around them. */
export function textParts(
    text: string,
    mentions: readonly PdfAnnotationMention[] = [],
): { text: string; isMention: boolean }[] {
    if (mentions.length === 0) return [{ text, isMention: false }];
    // The longest first: "@Ann Lee" is not "@Ann".
    const names = mentions.map(({ name }) => name).sort((a, b) => b.length - a.length);
    // The names are in a group, so they are the odd parts.
    return (
        text
            // Not in a longer word: "@Anna" is not "@Ann".
            .split(new RegExp(`(${BEFORE}(?:${names.map((name) => `@${escaped(name)}`).join('|')})(?!${WORD}))`, 'u'))
            .map((part, index) => ({ text: part, isMention: index % 2 === 1 }))
            .filter((part) => part.text)
    );
}

/** Those of `chosen` that the text still has. For people with the same name, the ones that were chosen last. */
export function mentionsIn(text: string, chosen: readonly PdfAnnotationMention[]): PdfAnnotationMention[] {
    const left = new Map<string, number>();
    for (const part of textParts(text, chosen)) {
        if (part.isMention) left.set(part.text, (left.get(part.text) ?? 0) + 1);
    }
    return chosen
        .toReversed()
        .filter(({ name }) => {
            const count = left.get(`@${name}`) ?? 0;
            left.set(`@${name}`, count - 1);
            return count > 0;
        })
        .reverse();
}

export interface MentionQuery {
    /** Where its `@` is. */
    start: number;
    text: string;
}

/** Whether an `@` in the text looks like the start of a mention, and not like an email address. */
export const hasMentionStart = (text: string) => new RegExp(`${BEFORE}@`, 'u').test(text);

/** The name that is being written at `caret`, if there is one: what follows an `@` at the start of a word. */
export function mentionQueryAt(
    text: string,
    caret: number,
    chosen: readonly PdfAnnotationMention[],
): MentionQuery | undefined {
    const start = text.lastIndexOf('@', caret - 1);
    if (caret === 0 || start < 0 || !new RegExp(`${BEFORE}$`, 'u').test(text.slice(0, start))) return undefined;
    const query = text.slice(start + 1, caret);
    // A name has spaces in it, but does not start with one, nor go on after one that was chosen.
    const isFinished = chosen.some(
        ({ name }) => query.startsWith(name) && new RegExp(`^(?!${WORD}).`, 'u').test(query.slice(name.length)),
    );
    if (/^\s|\n/.test(query) || isFinished) return undefined;
    return { start, text: query };
}
