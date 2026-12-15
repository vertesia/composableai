import type { AnswerCitation } from '@vertesia/common';

/** Citations of an answer shown on a document: the document opens on its cited pages instead of its text. */
export interface DocumentCitations {
    /** The located citations of this document, from one answer. */
    citations: AnswerCitation[];
    /** The citation that was clicked. */
    focused: AnswerCitation;
}

export interface OpenDocument {
    id: string;
    title: string;
    /** Revision chain key used to dedupe multiple revisions of the same document. */
    revisionRootId?: string;
    /** Set when the document was opened from an answer citation. */
    citations?: DocumentCitations;
}
