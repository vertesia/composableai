import type { PdfPageRotation, PdfPoint, PdfRect } from '@vertesia/common';

/** How far a text is turned clockwise on the page itself, before the rotation of the page. 0 when absent. */
type PdfTextRotation = PdfPageRotation;

/** What can be drawn on a page. Every place is in PDF space: see `PdfPageGeometry` in `@vertesia/common`. */
export type PdfAnnotationShape =
    | {
          type: 'highlight';
          /** For each line of text, its corners `[x0, y0, …, x3, y3]`, clockwise from the top left of the text. */
          quads: number[][];
      }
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
    | { type: 'line'; points: [PdfPoint, PdfPoint]; arrow?: boolean };

export type PdfAnnotationTool = PdfAnnotationShape['type'] | 'arrow';

/** What a person draws or writes. */
export interface PdfAnnotationDrawing {
    /** Starts at 1. */
    page: number;
    shape: PdfAnnotationShape;
    /** As `#rrggbb`. */
    color?: string;
    text?: string;
}

export interface PdfAnnotation extends Omit<PdfAnnotationDrawing, 'shape'> {
    id: string;
    /** `other` is a shape that this version does not draw: the annotation is only listed. */
    shape: PdfAnnotationShape | { type: 'other' };
    /** The ref of its author, as `user:<id>`. */
    author?: string;
    updatedAt?: string;
    /** It was made on a file that the document no longer has: it is listed and not drawn, as its place may be wrong. */
    isOnEarlierFile?: boolean;
    canEdit?: boolean;
    canDelete?: boolean;
}

/**
 * The annotations of a PDF and what the user can do with them. The host stores them. Each callback resolves once `items`
 * has the change, and rejects when it was not made: the viewer then shows the message of the error.
 */
export interface PdfAnnotations {
    items: PdfAnnotation[];
    /** Whether the user can add one. */
    canAdd: boolean;
    /** The longest text that the host stores, in characters. */
    maxTextLength?: number;
    /** Shown with the annotations, such as why they cannot be drawn. */
    notice?: string;
    /** Returns the id of the new annotation. */
    onCreate: (drawing: PdfAnnotationDrawing) => Promise<string>;
    /** Only what changes is given. */
    onChange: (annotation: PdfAnnotation, changes: Partial<PdfAnnotationDrawing>) => Promise<unknown>;
    onDelete: (annotation: PdfAnnotation) => Promise<unknown>;
    /** Called when the user starts and stops drawing or writing, so that the host can hold back a reload. */
    onEditingChange?: (isEditing: boolean) => void;
}
