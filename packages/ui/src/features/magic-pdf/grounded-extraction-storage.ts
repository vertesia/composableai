import { StreamSource, type VertesiaClient } from '@vertesia/client';
import type { ContentObject, JSONObject } from '@vertesia/common';
import {
    applyFieldDecision,
    type FieldDecision,
    type GroundedExtractionFile,
    propertyPatchForEdit,
} from './grounded-extraction-model.js';

const ADVANCED_PROCESSING_PREFIX = 'magic-pdf';

/** Storage path of a processing artifact of a document. */
export function processingArtifactPath(objectId: string, name: string): string {
    return `${ADVANCED_PROCESSING_PREFIX}/${objectId}/${name}`;
}

function groundedExtractionPath(objectId: string): string {
    return processingArtifactPath(objectId, 'grounded-extraction.json');
}

/** Whether the document has a grounded extraction. */
export async function hasGroundedExtraction(client: VertesiaClient, objectId: string): Promise<boolean> {
    const download = await client.files.getDownloadUrl(groundedExtractionPath(objectId));
    if (!download.authentication_required) return (await fetch(download.url, { method: 'HEAD' })).ok;
    const response = await client.files.fetchDownloadUrl(download.url);
    await response.body?.cancel();
    return response.ok;
}

/** The grounded extraction of the document as it is stored now, or undefined when it has none. */
export async function loadGroundedExtraction(
    client: VertesiaClient,
    objectId: string,
): Promise<GroundedExtractionFile | undefined> {
    const download = await client.files.getDownloadUrl(groundedExtractionPath(objectId));
    const response = download.authentication_required
        ? await client.files.fetchDownloadUrl(download.url)
        : await fetch(download.url, { cache: 'no-store' });
    if (response.ok) return response.json();
    // S3 answers 403 for a missing file to a reader that may not list the bucket.
    if (response.status === 404 || response.status === 403) return undefined;
    throw new Error(`HTTP ${response.status}`);
}

export type SaveDecisionResult =
    | { status: 'saved'; extraction: GroundedExtractionFile }
    /** The document was extracted again since the screen was loaded: `extraction` is the new one. Nothing was saved. */
    | { status: 'replaced'; extraction: GroundedExtractionFile | undefined }
    /** The document's own properties no longer match the extraction at this field. Nothing was saved. */
    | { status: 'conflict' };

/** The verdict in `metadata.grounded`, which lists and filters read, brought up to date with the file. */
function groundedMetadata(object: ContentObject, extraction: GroundedExtractionFile): JSONObject | undefined {
    const metadata = (object.metadata ?? {}) as JSONObject;
    const { grounded } = metadata;
    if (!extraction.review_fields || !grounded || typeof grounded !== 'object' || Array.isArray(grounded)) {
        return undefined;
    }
    return {
        ...metadata,
        grounded: {
            ...grounded,
            ...(extraction.verdict ? { verdict: extraction.verdict } : {}),
            ...(extraction.verdict_reason ? { verdict_reason: extraction.verdict_reason } : {}),
            ...(extraction.confidence !== undefined ? { confidence: extraction.confidence } : {}),
            review_field_count: extraction.review_fields.length,
        },
    };
}

/**
 * Save what a person decided about a field, in the properties of the document and in its extraction file.
 *
 * Both are read again first, so the decision lands on their current state and not on what the screen loaded, maybe long
 * ago. The properties come first: they are what the rest of the platform reads. When the file then fails to save, doing
 * the same edit again completes it.
 */
export async function saveFieldDecision(
    client: VertesiaClient,
    objectId: string,
    shown: GroundedExtractionFile,
    decision: FieldDecision,
): Promise<SaveDecisionResult> {
    const [current, object] = await Promise.all([
        loadGroundedExtraction(client, objectId),
        client.objects.retrieve(objectId),
    ]);
    if (!current || current.run_id !== shown.run_id || current.generated_at !== shown.generated_at) {
        return { status: 'replaced', extraction: current };
    }
    const extraction = applyFieldDecision(current, decision);
    if (!extraction) return { status: 'conflict' };

    let properties: Record<string, unknown> | undefined;
    if (!('accept' in decision)) {
        properties = propertyPatchForEdit(object.properties ?? {}, current.data, decision.pointer, decision.value);
        if (!properties) return { status: 'conflict' };
    }
    const metadata = groundedMetadata(object, extraction);
    if (properties || metadata) {
        await client.objects.update(objectId, {
            ...(properties ? { properties: properties as JSONObject } : {}),
            ...(metadata ? { metadata } : {}),
        });
    }

    const file = new Blob([JSON.stringify(extraction)], { type: 'application/json' });
    await client.files.uploadFile(
        new StreamSource(
            file.stream(),
            'grounded-extraction.json',
            file.type,
            groundedExtractionPath(objectId),
            file.size,
        ),
    );
    return { status: 'saved', extraction };
}
