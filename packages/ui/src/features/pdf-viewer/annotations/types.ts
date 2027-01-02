import type { PdfPageRotation, PdfPoint, PdfRect } from '@vertesia/common';
import type { ReactNode } from 'react';

/** How far a text is turned clockwise on the page itself, before the rotation of the page. 0 when absent. */
type PdfTextRotation = PdfPageRotation;

/** What can be drawn on a page. Every place is in PDF space: see `PdfPageGeometry` in `@vertesia/common`. */
export type PdfAnnotationShape =
    /** For each line of text, its corners `[x0, y0, …, x3, y3]`, clockwise from the top left of the text. */
    | { type: 'highlight'; quads: number[][] }
    | { type: 'underline'; quads: number[][] }
    | { type: 'strikeout'; quads: number[][] }
    | { type: 'square'; rect: PdfRect }
    /** Any ellipse. */
    | { type: 'circle'; rect: PdfRect }
    /** A note, shown as an icon. */
    | { type: 'text'; rect: PdfRect }
    /** A text box, which shows the text of the annotation. */
    | { type: 'freetext'; rect: PdfRect; rotation?: PdfTextRotation }
    /** It shows the text of the annotation on one line. */
    | { type: 'stamp'; rect: PdfRect; rotation?: PdfTextRotation }
    /** An arrow points at the second point. */
    | { type: 'line'; points: [PdfPoint, PdfPoint]; arrow?: boolean }
    /** Its last point is joined to the first one. */
    | { type: 'polygon'; points: PdfPoint[] }
    /** Lines that follow each other. */
    | { type: 'polyline'; points: PdfPoint[] }
    /** Drawn freehand. A stroke of one point is a dot. */
    | { type: 'ink'; strokes: PdfPoint[][] }
    /** Text to redact, as in a highlight. Like the next one, it is only a mark: it hides and removes nothing. */
    | { type: 'redact-text'; quads: number[][] }
    /** A part of a page to redact, or all of it. */
    | { type: 'redact-area'; rect: PdfRect };

/** Nothing drawn: a comment on a moment or a part of a video or a sound. */
export type PdfAnnotationMoment = { type: 'moment' };

/** In seconds from the start of a video or a sound as it is played. */
export interface PdfAnnotationTime {
    start: number;
    /** Of a part: the first moment after it. */
    end?: number;
}

export type PdfAnnotationTool = PdfAnnotationShape['type'] | 'arrow';

/** What a person draws or writes. */
export interface PdfAnnotationDrawing {
    /** Starts at 1. */
    page: number;
    shape: PdfAnnotationShape | PdfAnnotationMoment;
    /** Of a video or a sound. */
    time?: PdfAnnotationTime;
    /** As `#rrggbb`. */
    color?: string;
    text?: string;
    /** The words of the document that it is about, at most 1000 characters. */
    quote?: string;
    /** The people that the text mentions. */
    mentions?: PdfAnnotationMention[];
    /** Only its author sees it, until they publish it. */
    isDraft?: boolean;
    /** Of a redaction mark: a short code for why. Its `text` is the justification. */
    reason?: string;
}

/** `withdrawn`: an agent took its proposal back. It is still listed, so that a person can propose it again. */
export type PdfRedactionStatus = 'proposed' | 'accepted' | 'rejected' | 'withdrawn';

/** Someone that a text mentions. */
export interface PdfAnnotationMention {
    /** The id of the user. */
    user: string;
    /** As the text has it, after an `@`. */
    name: string;
}

/** Someone who can be mentioned or asked. */
export interface PdfAnnotationPerson extends PdfAnnotationMention {
    email?: string;
    picture?: string;
}

/** Where an imported annotation or reply comes from, as its file says: nobody checked it. */
export interface PdfAnnotationOrigin {
    /** A name. */
    author?: string;
    createdAt?: string;
}

/** What came of the annotations of a file. */
export interface PdfAnnotationImport {
    added: number;
    /** Those that the document had already. */
    existing: number;
    /** Those that could not be read, or that this document cannot have. */
    refused: number;
    /** What stopped it before the end: the rest is in `refused`. */
    failure?: unknown;
}

/** A reply to an annotation. */
export interface PdfAnnotationReply {
    id: string;
    text: string;
    mentions?: PdfAnnotationMention[];
    /** The ref of its author, as `user:<id>`. */
    author?: string;
    createdAt?: string;
    updatedAt?: string;
    /** Whether its text was changed since it was added. */
    isEdited?: boolean;
    /** Only its author sees it, until they publish it: it is then the last reply. */
    isDraft?: boolean;
    /** Present when `author` brought it here from a file. */
    importedFrom?: PdfAnnotationOrigin;
    canEdit?: boolean;
    canDelete?: boolean;
}

export interface PdfAnnotation extends Omit<PdfAnnotationDrawing, 'shape'> {
    id: string;
    /** `other` is a shape that this version does not draw: the annotation is only listed. */
    shape: PdfAnnotationDrawing['shape'] | { type: 'other' };
    /** The background of a text box, as `#rrggbb` or `#rrggbbaa`. */
    fill?: string;
    /** The ref of its author, as `user:<id>`. */
    author?: string;
    updatedAt?: string;
    /** Whether someone else than `author` changed it, as a person does with what an agent wrote for them. */
    isEdited?: boolean;
    /** Present when `author` brought it here from a file. */
    importedFrom?: PdfAnnotationOrigin;
    /** It was made on a file that the document no longer has: it is listed and not drawn, as its place may be wrong. */
    isOnEarlierFile?: boolean;
    canEdit?: boolean;
    canDelete?: boolean;
    /** Oldest first. */
    replies?: PdfAnnotationReply[];
    /** Nothing is left to do about it: it is shown only when the user asks for those. */
    isResolved?: boolean;
    resolvedBy?: string;
    resolvedAt?: string;
    /** Who opened it again after it was resolved. */
    reopenedBy?: string;
    reopenedAt?: string;
    /** The ref of the user who is asked to deal with it, as `user:<id>`. */
    assignee?: string;
    assignedBy?: string;
    assignedAt?: string;
    /** Whether the user can reply to it, assign it, resolve it and reopen it, where the host has these callbacks. */
    canReply?: boolean;
    /** Of a redaction mark. */
    redaction?: {
        status: PdfRedactionStatus;
        decidedBy?: string;
        decidedAt?: string;
        /** Whether the user can accept or reject it, or take the decision back. */
        canDecide?: boolean;
        /** What the user had asked when an agent withdrew it. */
        withdrawnBecause?: string;
        /** Whether the user can propose a withdrawn one again. */
        canRestore?: boolean;
        /** What a search found there: a word or a name, or what a pattern stands for. */
        foundBy?: {
            term?: string;
            pattern?: PdfRedactionPattern;
            /** A model found it. `judgement`: someone has to weigh whether it goes. */
            level?: 'must' | 'judgement';
            /** The marks with the same one are about the same person or thing. Unique among the searches. */
            group?: string;
        };
    };
}

export type PdfRedactionPattern = 'email' | 'phone' | 'iban' | 'card' | 'us_ssn';

/** What to redact, saved by the host for more than one document. */
export interface PdfRedactionPolicy {
    /** Another one once the policy has changed: the user then has to choose it again. */
    id: string;
    name: string;
}

/** A search for what to redact, which adds marks while it runs. */
export interface PdfRedactionSearch {
    id: string;
    status: 'running' | 'done' | 'failed' | 'cancelled';
    /** The name of the policy that it uses. */
    policy?: string;
    /** Why it failed. */
    failure?: 'too_many' | 'file_changed' | 'unreadable' | 'model' | 'error';
    pagesRead: number;
    /** Known once the first page is read. */
    pageCount?: number;
    /** With an instruction, every page is read again at the end, for the names found on the others. */
    pagesRechecked?: number;
    /** The marks that it added. */
    added: number;
    /** The places that it found and that were marked before. */
    alreadyMarked: number;
    /** The pages that it could not read well, or that the model did not judge: someone has to look at them. */
    pagesToCheck: { page: number; why: 'no_text' | 'uncertain_text' | 'not_judged' }[];
    /** It read a file that the document no longer has. */
    isOnEarlierFile?: boolean;
    canStop?: boolean;
}

export interface PdfRedactionSearches {
    /** What can be found beside words and names. */
    patterns: PdfRedactionPattern[];
    maxTerms?: number;
    /** In characters. */
    maxTermLength?: number;
    /** In characters. With it, the user can tell a model in their own words what to find. */
    maxInstructionLength?: number;
    /** With it, the user can choose one of them. */
    policies?: PdfRedactionPolicy[];
    /** Opens what the user changes the policies with. */
    onManagePolicies?: () => void;
    latest?: PdfRedactionSearch;
    /** Without it, the user cannot start one. It resolves once `latest` has the new search. */
    onStart?: (search: {
        terms: string[];
        patterns: PdfRedactionPattern[];
        /** What to find, for a model. */
        instruction?: string;
        /** The ID of the policy to follow too. */
        policy?: string;
        /** For each mark that it adds. */
        reason?: string;
    }) => Promise<unknown>;
    onStop?: (search: PdfRedactionSearch) => Promise<unknown>;
}

/** What an agent can be told about the viewer. */
export interface PdfRedactionAssistantView {
    /** The page on the screen. */
    page: number;
    selected?: PdfAnnotation;
    /** What the user asked with a button of the list, to send as their message. Every new object is another message. */
    request?: { text: string };
    /** Beside the name of the conversation, for its buttons (with a portal). */
    titleBar?: HTMLElement | null;
    /** Whether the user sees it. It stays while they look at the marks, so that it can tell when the agent changed them. */
    isShown?: boolean;
}

/** What the user can do with redaction marks. They are among the annotations of the document. */
export interface PdfRedactions {
    canAdd: boolean;
    /** Shown with them, such as why they cannot be drawn. */
    notice?: string;
    /** The longest reason and justification that the host stores, in characters. */
    maxReasonLength?: number;
    maxTextLength?: number;
    /** Reasons to choose from. Any other one can be written. */
    reasons?: string[];
    /** With it, the user sees the latest search for what to redact. */
    searches?: PdfRedactionSearches;
    /**
     * Draws a conversation with an agent that works on the same marks. It fills the place that it gets, in a view of
     * its own beside the list of the marks.
     */
    renderAssistant?: (view: PdfRedactionAssistantView) => ReactNode;
    /** Accepts or rejects marks, takes the decisions back, or proposes withdrawn ones again. */
    onDecide?: (marks: PdfAnnotation[], status: Exclude<PdfRedactionStatus, 'withdrawn'>) => Promise<unknown>;
    /** The pages that the user opened. With them, the list of marks tells how many are left. */
    pagesSeen?: number[];
    /**
     * Called while the list of marks is open, with the pages that were in view for a moment and are not in `pagesSeen`.
     * It is called again with the same ones until they are.
     */
    onPagesSeen?: (pages: number[]) => void;
    /** Called once the user sees marks, and again when it is another function. Not while the annotations are hidden. */
    onMarksShown?: () => void;
    /** Gives the user the log of the marks and of their decisions, as a file. */
    onDownloadLog?: () => Promise<unknown>;
}

/**
 * The annotations of a PDF and what the user can do with them. The host stores them. Each callback resolves once `items`
 * has the change, and rejects when it was not made: the viewer then shows the message of the error.
 */
export interface PdfAnnotations {
    items: PdfAnnotation[];
    /**
     * For a document that is not a PDF itself, such as a Word file: the PDF made from it that they are on. The viewer shows
     * this one with them.
     */
    madePdf?: { source: string; etag?: string };
    /** Lets the user show and hide the annotations with their tools. Without it, they are always there. */
    visibility?: { isShown: boolean; onChange: (isShown: boolean) => void };
    /** The user gets no list of them next to the pages, such as when the host asks about a single one. */
    withoutList?: boolean;
    /** Whether the user can add one. */
    canAdd: boolean;
    /** With it, the user can mark what to redact. */
    redactions?: PdfRedactions;
    /** The longest text that the host stores, in characters. */
    maxTextLength?: number;
    /** Shown with the annotations, such as why they cannot be drawn. */
    notice?: string;
    /** Returns the id of the new annotation. */
    onCreate: (drawing: PdfAnnotationDrawing) => Promise<string>;
    /** Only what changes is given. */
    onChange: (annotation: PdfAnnotation, changes: Partial<PdfAnnotationDrawing>) => Promise<unknown>;
    onDelete: (annotation: PdfAnnotation) => Promise<unknown>;
    onReply?: (annotation: PdfAnnotation, text: string, mentions: PdfAnnotationMention[]) => Promise<unknown>;
    onChangeReply?: (
        annotation: PdfAnnotation,
        reply: PdfAnnotationReply,
        text: string,
        mentions: PdfAnnotationMention[],
    ) => Promise<unknown>;
    onDeleteReply?: (annotation: PdfAnnotation, reply: PdfAnnotationReply) => Promise<unknown>;
    /** Shows a draft reply to everyone who can open the document. Not called while the annotation is resolved. */
    onPublishReply?: (annotation: PdfAnnotation, reply: PdfAnnotationReply) => Promise<unknown>;
    /** Shows a draft to everyone who can open the document. Without it, there are no drafts. */
    onPublish?: (annotation: PdfAnnotation) => Promise<unknown>;
    /** Resolves an annotation, or reopens it. */
    onResolve?: (annotation: PdfAnnotation, isResolved: boolean) => Promise<unknown>;
    /** Asks a user, by their id, to deal with an annotation, or nobody any more. It needs `onFindPeople`. */
    onAssign?: (annotation: PdfAnnotation, user?: string) => Promise<unknown>;
    /** Finds who can be mentioned or asked by a part of their name, empty at first. Without it, nobody can. */
    onFindPeople?: (query: string, signal: AbortSignal) => Promise<PdfAnnotationPerson[]>;
    /** Gives the user all of them as a file, without the drafts. */
    onExport?: () => Promise<unknown>;
    /** Adds those of a file, for a document of `pageCount` pages. */
    onImport?: (file: File, pageCount: number) => Promise<PdfAnnotationImport>;
    /**
     * Called with the pages that were in view for a moment, again and again while they are. With it,
     * `redactions.onPagesSeen` is not called.
     */
    onPagesShown?: (pages: number[]) => void;
    /** An annotation to open, as from a link: every new object opens it again. */
    opened?: { id: string };
    /** Called when the user starts and stops drawing or writing, so that the host can hold back a reload. */
    onEditingChange?: (isEditing: boolean) => void;
}
