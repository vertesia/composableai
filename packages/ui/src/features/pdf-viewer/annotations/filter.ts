import type { PdfAnnotation } from './types.js';

/** What the user looks for in a list. */
export interface AnnotationFilter {
    text: string;
    /** As `authorOf` tells them, or {@link AI}. */
    people: string[];
    /** The ref of the one who is asked to deal with it. */
    assignee?: string;
}

export const NO_FILTER: AnnotationFilter = { text: '', people: [] };

/** Stands for a model among the people, for the marks that it found. */
export const AI = 'ai';

/** The text as it is compared: without its case and its accents. */
const fold = (text: string) => text.toLowerCase().toUpperCase().normalize('NFD').replace(/\p{M}/gu, '');

/**
 * What is the same for all that one author writes. The ref of an agent or of a service account also has the time of its
 * token: `agent:<account>:<project>:<time>:<who it acts for>` and `service_account:service_account:<account>:<project>:<time>`.
 */
export function authorOf(ref: string): string {
    const parts = ref.split(':');
    if (parts[0] === 'agent' && parts.length > 5) return `agent::::${authorOf(parts.slice(4).join(':'))}`;
    return parts[0] === 'service_account' && parts.length === 5 ? parts.slice(0, 4).join(':') : ref;
}

interface Comment {
    author?: string;
    texts: (string | undefined)[];
}

/** What people wrote in an annotation or a mark, each with its author. */
function commentsOf({ text, quote, reason, author, importedFrom, redaction, replies = [] }: PdfAnnotation): Comment[] {
    const { level, term } = redaction?.foundBy ?? {};
    return [
        { author: level ? AI : author && authorOf(author), texts: [text, quote, reason, term, importedFrom?.author] },
        ...replies.map((reply) => ({
            author: reply.author && authorOf(reply.author),
            texts: [reply.text, reply.importedFrom?.author],
        })),
    ];
}

/** Who wrote something in these, in the order of their first comment. */
export const peopleIn = (items: PdfAnnotation[]) => [
    ...new Set(items.flatMap((item) => commentsOf(item).flatMap(({ author }) => author ?? []))),
];

export const isFiltering = ({ text, people, assignee }: AnnotationFilter) =>
    text.trim() !== '' || people.length > 0 || assignee !== undefined;

/** Tells which ones have what the user looks for: one comment has both the person and the text. */
export function matcherOf({ text, people, assignee }: AnnotationFilter): (item: PdfAnnotation) => boolean {
    const part = fold(text.trim());
    return (item) =>
        (assignee === undefined || item.assignee === assignee) &&
        commentsOf(item).some(
            ({ author, texts }) =>
                (people.length === 0 || (author !== undefined && people.includes(author))) &&
                (!part || texts.some((value) => value && fold(value).includes(part))),
        );
}
