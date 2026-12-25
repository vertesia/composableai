import { type AgentMessage, AgentMessageType, type AnswerCitation } from '@vertesia/common';

/** The fragment prefix of the links citation markers become: `#cite-<index in details.citations>`. */
export const CITATION_HREF_PREFIX = '#cite-';

/** `[cite:<object id>:p3-4+5 "quote"]` (blocks) or `[cite:<object id>:p3 "quote"]` (a page), as an answer cites. */
const MARKER = /\[cite:\s*[A-Za-z0-9]{8,64}:p\d+(?:-\d+(?:\+\d+)*)?(?:\s+["“][^"”\]]{1,2000}["”])?\s*\]/g;
const FENCE = /^(```|~~~)/;
/** A marker with the spaces before it, which a dropped marker takes along. */
const DROPPABLE_MARKER = new RegExp(`[ \\t]*(${MARKER.source})`, 'g');

/**
 * The text without its citation markers, spaces collapsed: the answer as a reader compares it. The citation finaliser
 * rewrites the markers of an answer (drops, adds or merges them), so the agent's raw text, repeated by the completion
 * message or shown while it streamed, differs from the posted answer by its markers alone.
 */
export function withoutCitationMarkers(text: string): string {
    if (!text.includes('[cite:')) return text;
    return text
        .replace(MARKER, '')
        .replace(/[ \t]+([.,;:!?)])/g, '$1')
        .replace(/[ \t]{2,}/g, ' ');
}

/**
 * Turn the citation markers of an answer into numbered links (`[1](#cite-0)`) that the markdown anchor renders as
 * citation chips. A marker is matched to the located citation the server attached for it (`details.citations`, by
 * its exact text, in order); the same cited passage keeps its number. A marker with no located citation is dropped:
 * its raw ID means nothing to a reader. Fenced code blocks are left as they are.
 */
export function linkCitationMarkers(text: string, citations: AnswerCitation[] | undefined): string {
    if (!text.includes('[cite:')) return text;
    const byMarker = new Map<string, number[]>();
    for (const [i, c] of (citations ?? []).entries()) {
        if (c.precision === 'none') continue;
        byMarker.set(c.marker, [...(byMarker.get(c.marker) ?? []), i]);
    }
    const numbers = new Map<string, number>();
    let inFence = false;
    return text
        .split('\n')
        .map((line) => {
            if (FENCE.test(line.trim())) {
                inFence = !inFence;
                return line;
            }
            if (inFence) return line;
            return line.replace(DROPPABLE_MARKER, (spaced: string, marker: string) => {
                const queue = byMarker.get(marker);
                const index = queue && queue.length > 1 ? queue.shift() : queue?.[0];
                // A dropped marker takes the space before it along, so no space is left before the punctuation.
                if (index === undefined) return '';
                const space = spaced.slice(0, spaced.length - marker.length);
                const key = citationKey(citations?.[index]);
                let n = numbers.get(key);
                if (n === undefined) {
                    n = numbers.size + 1;
                    numbers.set(key, n);
                }
                return `${space}[${n}](${CITATION_HREF_PREFIX}${index})`;
            });
        })
        .join('\n');
}

function citationKey(c: AnswerCitation | undefined): string {
    return c ? `${c.object_id}|${c.page ?? ''}|${JSON.stringify(c.regions)}` : '';
}

/** The citation a chip link points to, or undefined for any other link. */
export function citationOfHref(href: string | undefined, citations: AnswerCitation[] | undefined) {
    if (!href?.startsWith(CITATION_HREF_PREFIX)) return undefined;
    const index = Number(href.slice(CITATION_HREF_PREFIX.length));
    return Number.isInteger(index) ? citations?.[index] : undefined;
}

const EMPTY_CITATIONS: AnswerCitation[] = [];

/**
 * The located citations the server attached to an answer or a completion (`details.citations`). A completion that
 * repeats the answer carries the same finalised text and citations. An answer with none (the citations could not be
 * located in time) gets an empty list, so its markers are taken out rather than shown as raw IDs.
 */
export function answerCitationsOf(message: AgentMessage): AnswerCitation[] | undefined {
    if (message.type !== AgentMessageType.ANSWER && message.type !== AgentMessageType.COMPLETE) return undefined;
    const citations = (message.details as { citations?: unknown } | undefined)?.citations;
    return Array.isArray(citations) ? (citations as AnswerCitation[]) : EMPTY_CITATIONS;
}
