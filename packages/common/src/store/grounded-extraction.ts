import type * as Wire from '../wire-types.generated.js';

/**
 * Document-level trust verdict for a grounded extraction. `good_to_go` means the
 * extracted content can be used without a human check; `needs_review` means a human
 * should verify it. One uncertain field is enough: the verdict is not an average.
 */
export type GroundedExtractionVerdict = Wire.GroundedExtractionVerdict;

/** Where an extracted value comes from. */
export type GroundedFieldProvenance = Wire.GroundedFieldProvenance;

/** A place in the document that supports an extracted value. */
export type GroundedFieldEvidence = Wire.GroundedFieldEvidence;

/** What is known about one extracted value: its confidence, its origin and its places. */
export type GroundedExtractionField = Wire.GroundedExtractionField;

/**
 * Request body to start a grounded extraction on a content object. All fields are
 * optional: with none set, the object's own content-type schema drives the
 * extraction with default models and settings.
 */
export type GroundedExtractionRequest = Wire.GroundedExtractionRequest;

/**
 * How each extracted value was verified. Two kinds, both trustworthy:
 * digitally verified (matched the document's text — digital layer or OCR) and
 * AI verified (a second model confirmed it against the page image — the primary
 * signal for scanned or handwritten content, which has no text layer to match).
 */
export type GroundedVerificationBreakdown = Wire.GroundedVerificationBreakdown;

/**
 * Completed grounded extraction result: the extracted data with its trust verdict, the
 * confidence and places of each field, and a download URL for the full artifact.
 */
export type GroundedExtractionResultResponse = Wire.GroundedExtractionResultResponse;
