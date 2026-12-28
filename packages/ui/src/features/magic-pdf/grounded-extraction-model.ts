/**
 * Pure view-model and edit logic for `GroundedExtractionView`: the Opton v2 `grounded-extraction.json`, whose `fields`
 * are keyed by RFC 6901 pointer, and the v1 files of documents extracted before Opton, which have `citations` only.
 *
 * Every field is addressed by its RFC 6901 pointer (`/line_items/2/price`). A dotted path is for display: it cannot
 * tell a key that contains a dot, or a numeric key, from two segments or an array index.
 *
 * Pure module (no React, no I/O).
 */

export type GroundedFieldProvenance =
    'exact_text' | 'ocr' | 'image_read' | 'page_only' | 'verifier_patched' | 'inferred' | 'human_edited' | 'snapped';

export type NormalizedBox = [number, number, number, number];

export interface GroundedBox {
    x: number;
    y: number;
    w: number;
    h: number;
}

export interface GroundedCitation {
    path: string;
    pointer?: string;
    page: number;
    block_ids: number[];
    cells?: { start: string; end: string };
    verified: boolean;
    source_text?: string;
    value?: string;
    boxes: GroundedBox[];
    bb_norm?: NormalizedBox | null;
    misaligned?: boolean;
    snapped?: boolean;
    reviewed?: boolean;
    confidence?: number;
    provenance?: GroundedFieldProvenance;
    disputed?: boolean;
}

export interface GroundedFieldEvidenceV2 {
    page: number | null;
    bb_norm: NormalizedBox | null;
    excerpt?: string;
    source?: 'exact_text' | 'ocr' | 'page_only' | 'layout';
}

export interface GroundedFieldRecordV2 {
    pointer: string;
    path: string;
    confidence: number;
    provenance: GroundedFieldProvenance;
    /** The model that checked the page confirmed the value. */
    reviewed?: boolean;
    disputed?: boolean;
    needs_review?: boolean;
    evidence: GroundedFieldEvidenceV2[];
}

export interface GroundedPageDims {
    width: number;
    height: number;
    rotation?: number;
    anchor_mode?: string;
}

export interface GroundedExtractionFile {
    version: number;
    engine?: 'opton';
    tier?: string;
    object_id: string;
    run_id: string;
    model?: string;
    generated_at: string;
    pages: Record<string, GroundedPageDims>;
    data: Record<string, unknown>;
    citations: GroundedCitation[];
    /** v2: every leaf of `data`, keyed by RFC 6901 pointer. */
    fields?: Record<string, GroundedFieldRecordV2>;
    /** v2: pointers a person must look at. One can name a container, or a required field that `data` does not have. */
    review_fields?: string[];
    confidence_threshold?: number;
    layout_path?: string;
    pages_path?: string;
    /** v2: pages the extraction could not read. Checking the fields does not make up for them. */
    pages_failed?: number;
    /** v2: the extraction stopped before the end of the document. */
    truncated?: boolean;
    /** Mean confidence of the fields in [0,1]. */
    confidence?: number;
    /** Content hardness: 0 = clean digital text, 1 = unreadable */
    hardness?: { score: number; escalated?: boolean };
    conflicts?: { path: string; kept: unknown; dropped: unknown }[];
    /** Doc-level trust verdict: whether the content can be used without a human check */
    verdict?: 'good_to_go' | 'needs_review';
    /** One-sentence rationale for `verdict` */
    verdict_reason?: string;
    /** v1: post-extraction review result, when a review ran */
    review?: {
        assessment: 'complete' | 'issues_found';
        summary?: string;
        corrections_applied?: number;
        verdict?: 'good_to_go' | 'needs_review';
        verdict_reason?: string;
    };
}

/** One place in the document that supports a field. */
export interface NormalizedFieldEvidence {
    pointer: string;
    /** Position in the evidence of its field. */
    index: number;
    /** Dotted path of the field, for display. */
    path: string;
    page: number | null;
    /** Normalized `[x, y, w, h]` boxes in `[0, 1]`, from the top left of the page. */
    boxes: NormalizedBox[];
    excerpt?: string;
    cells?: { start: string; end: string };
    misaligned?: boolean;
    verified: boolean;
    reviewed: boolean;
}

export type ConfidenceTier = 'high' | 'check' | 'low' | 'unknown';

export interface NormalizedFieldInfo {
    pointer: string;
    /** Dotted path, for display. */
    path: string;
    confidence?: number;
    confidenceTier: ConfidenceTier;
    provenance: GroundedFieldProvenance;
    needsReview: boolean;
    disputed: boolean;
    evidence: NormalizedFieldEvidence[];
}

export interface GroundedBreakdown {
    /** Fields that hold a value, by how it was checked. */
    groups: {
        exactText: number;
        ocr: number;
        snapped: number;
        verifierConfirmed: number;
        humanEdited: number;
        imageRead: number;
        pageOnly: number;
        inferred: number;
    };
    reviewFields: NormalizedFieldInfo[];
    digitallyVerified: number;
    modelVerified: number;
    totalVerified: number;
    totalTracked: number;
}

export interface GroundedViewModel {
    fields: Map<string, NormalizedFieldInfo>;
    evidenceByPage: Map<number, NormalizedFieldEvidence[]>;
    breakdown: GroundedBreakdown;
    /** Confidence floor in `[0, 1]` below which a field asks for review. */
    confidenceThreshold: number;
    /** The extracted data, with an empty value at each field to review that the document did not give. */
    displayData: Record<string, unknown>;
    /** Pointers that lead to a field to review: the fields themselves and their containers. */
    reviewPointers: Set<string>;
}

type JsonContainer = Record<string, unknown> | unknown[];

function isContainer(value: unknown): value is JsonContainer {
    return value !== null && typeof value === 'object';
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return isContainer(value) && !Array.isArray(value);
}

export function isBlank(value: unknown): boolean {
    return value === null || value === undefined || (typeof value === 'string' && value.trim() === '');
}

/** The keys of an RFC 6901 pointer, unescaped. The whole document has none. */
export function pointerSegments(pointer: string): string[] {
    if (pointer === '' || pointer === '/') return [];
    return pointer
        .replace(/^\//, '')
        .split('/')
        .map((segment) => segment.replace(/~1/g, '/').replace(/~0/g, '~'));
}

/** The pointer to `key` inside the value at `pointer`. */
export function childPointer(pointer: string, key: string | number): string {
    return `${pointer}/${String(key).replace(/~/g, '~0').replace(/\//g, '~1')}`;
}

/** Whether `pointer` is `ancestor` or is inside it. */
function isSameOrInside(pointer: string, ancestor: string): boolean {
    return pointer === ancestor || pointer.startsWith(`${ancestor}/`);
}

function childOf(value: unknown, key: string): unknown {
    if (Array.isArray(value)) return /^\d+$/.test(key) ? value[Number(key)] : undefined;
    return isRecord(value) && Object.hasOwn(value, key) ? value[key] : undefined;
}

export function getValueAtPointer(root: unknown, pointer: string): unknown {
    return pointerSegments(pointer).reduce(childOf, root);
}

/**
 * A copy of `root` with `value` at `pointer`. Missing containers on the way are created. Returns undefined when the
 * pointer goes through a value that cannot hold it, such as a string.
 */
export function setValueAtPointer(
    root: Record<string, unknown>,
    pointer: string,
    value: unknown,
): Record<string, unknown> | undefined {
    const segments = pointerSegments(pointer);
    if (segments.length === 0) return undefined;
    const copy = structuredClone(root);
    let cursor: JsonContainer = copy;
    for (const [i, segment] of segments.entries()) {
        const isLast = i === segments.length - 1;
        const next = childOf(cursor, segment);
        const created = !isLast && isBlank(next) ? (/^\d+$/.test(segments[i + 1]) ? [] : {}) : next;
        const written = isLast ? value : created;
        if (Array.isArray(cursor)) {
            // An index past the end would leave holes.
            if (!/^\d+$/.test(segment) || Number(segment) > cursor.length) return undefined;
            cursor[Number(segment)] = written;
        } else {
            // Defined, not assigned, so a key such as `__proto__` stays data.
            Object.defineProperty(cursor, segment, {
                value: written,
                writable: true,
                enumerable: true,
                configurable: true,
            });
        }
        if (!isLast) {
            if (!isContainer(written)) return undefined;
            cursor = written;
        }
    }
    return copy;
}

/** The dotted path a person reads (`line_items[2].price`). A number is an index only inside an array of `data`. */
export function pointerToDisplayPath(pointer: string, data: unknown): string {
    let path = '';
    let parent = data;
    for (const segment of pointerSegments(pointer)) {
        if (Array.isArray(parent)) path += `[${segment}]`;
        else path = path ? `${path}.${segment}` : segment;
        parent = childOf(parent, segment);
    }
    return path;
}

/** The pointer of a v1 citation path, such as `$.data.line_items[2].price`. */
export function citationPathToPointer(path: string): string {
    const normalized = path.replace(/^\$\.?/, '').replace(/^data\./, '');
    if (normalized.startsWith('/')) return normalized;
    let pointer = '';
    for (const match of normalized.matchAll(/([^.[\]]+)|\[(\d+)\]/g)) {
        pointer = childPointer(pointer, match[1] ?? match[2]);
    }
    return pointer;
}

/** v2 files say which fields a person must check. v1 files do not. */
function hasReviewQueue(extraction: GroundedExtractionFile): boolean {
    return extraction.version >= 2 && !!extraction.fields;
}

export function getConfidenceTier(confidence: number | undefined, threshold = 0.8): ConfidenceTier {
    if (typeof confidence !== 'number' || !Number.isFinite(confidence)) return 'unknown';
    const displayedPercent = Math.round(confidence * 100);
    const highFloorPercent = Math.round(Math.max(0.9, threshold) * 100);
    const thresholdPercent = Math.round(threshold * 100);
    if (displayedPercent >= highFloorPercent) return 'high';
    if (displayedPercent >= thresholdPercent) return 'check';
    return 'low';
}

export function formatConfidencePercent(confidence: number): string {
    return `${Math.round(confidence * 100)}%`;
}

function legacyCitationProvenance(c: GroundedCitation): GroundedFieldProvenance {
    if (c.provenance) return c.provenance;
    if (c.verified) {
        if (c.snapped) return 'snapped';
        return (c.confidence ?? 0) >= 1 ? 'exact_text' : 'ocr';
    }
    if (c.reviewed) return 'verifier_patched';
    return c.boxes.length === 0 && !c.source_text ? 'page_only' : 'image_read';
}

const clampUnit = (n: number): number => Math.max(0, Math.min(1, n));

function citationBoxes(citation: GroundedCitation, dims: GroundedPageDims | undefined): NormalizedBox[] {
    if (citation.bb_norm?.length === 4) return [citation.bb_norm];
    if (!dims || dims.width <= 0 || dims.height <= 0) return [];
    return citation.boxes
        .filter((b) => b.w > 0 && b.h > 0)
        .map((b) => [
            clampUnit(b.x / dims.width),
            clampUnit(b.y / dims.height),
            clampUnit(b.w / dims.width),
            clampUnit(b.h / dims.height),
        ]);
}

const DIGITAL_PROVENANCE: readonly GroundedFieldProvenance[] = ['exact_text', 'ocr', 'snapped', 'human_edited'];

function fieldsOfV2(
    extraction: GroundedExtractionFile,
    records: Record<string, GroundedFieldRecordV2>,
    threshold: number,
): Map<string, NormalizedFieldInfo> {
    const review = new Set(extraction.review_fields ?? []);
    const fields = new Map<string, NormalizedFieldInfo>();
    for (const [pointer, record] of Object.entries(records)) {
        const path = record.path || pointerToDisplayPath(pointer, extraction.data);
        fields.set(pointer, {
            pointer,
            path,
            confidence: record.confidence,
            confidenceTier: getConfidenceTier(record.confidence, threshold),
            provenance: record.provenance,
            needsReview: record.needs_review === true || review.has(pointer),
            disputed: record.disputed === true,
            evidence: record.evidence.map((ev, index) => ({
                pointer,
                index,
                path,
                page: ev.page,
                boxes: ev.bb_norm ? [ev.bb_norm] : [],
                excerpt: ev.excerpt,
                verified: DIGITAL_PROVENANCE.includes(record.provenance),
                reviewed: record.reviewed === true || record.provenance === 'verifier_patched',
            })),
        });
    }
    // A container, or a required field the document did not give.
    for (const pointer of review) {
        if (fields.has(pointer)) continue;
        fields.set(pointer, {
            pointer,
            path: pointerToDisplayPath(pointer, extraction.data),
            confidenceTier: 'unknown',
            provenance: 'inferred',
            needsReview: true,
            disputed: false,
            evidence: [],
        });
    }
    return fields;
}

function fieldsOfV1(extraction: GroundedExtractionFile, threshold: number): Map<string, NormalizedFieldInfo> {
    const fields = new Map<string, NormalizedFieldInfo>();
    for (const citation of extraction.citations ?? []) {
        const pointer = citation.pointer || citationPathToPointer(citation.path);
        let info = fields.get(pointer);
        if (!info) {
            info = {
                pointer,
                path: pointerToDisplayPath(pointer, extraction.data),
                confidence: citation.confidence,
                confidenceTier: getConfidenceTier(citation.confidence, threshold),
                provenance: legacyCitationProvenance(citation),
                needsReview: !citation.verified && !citation.reviewed,
                disputed: citation.disputed === true,
                evidence: [],
            };
            fields.set(pointer, info);
        }
        info.evidence.push({
            pointer,
            index: info.evidence.length,
            path: info.path,
            page: citation.page ?? null,
            boxes: citationBoxes(citation, extraction.pages?.[String(citation.page)]),
            excerpt: citation.source_text,
            cells: citation.cells,
            misaligned: citation.misaligned,
            verified: citation.verified,
            reviewed: citation.reviewed === true,
        });
    }
    return fields;
}

function buildBreakdown(
    extraction: GroundedExtractionFile,
    fields: Map<string, NormalizedFieldInfo>,
): GroundedBreakdown {
    const groups = {
        exactText: 0,
        ocr: 0,
        snapped: 0,
        verifierConfirmed: 0,
        humanEdited: 0,
        imageRead: 0,
        pageOnly: 0,
        inferred: 0,
    };
    const groupOf: Record<GroundedFieldProvenance, keyof typeof groups> = {
        exact_text: 'exactText',
        ocr: 'ocr',
        snapped: 'snapped',
        verifier_patched: 'verifierConfirmed',
        human_edited: 'humanEdited',
        image_read: 'imageRead',
        page_only: 'pageOnly',
        inferred: 'inferred',
    };
    const reviewFields: NormalizedFieldInfo[] = [];
    for (const info of fields.values()) {
        if (info.needsReview) reviewFields.push(info);
        // Only values count: there is nothing to verify in an empty field. The server counts the same way.
        const value = getValueAtPointer(extraction.data, info.pointer);
        if (isBlank(value) || isContainer(value)) continue;
        const reviewed = extraction.fields?.[info.pointer]?.reviewed === true;
        const digital = DIGITAL_PROVENANCE.includes(info.provenance);
        groups[reviewed && !digital ? 'verifierConfirmed' : groupOf[info.provenance]] += 1;
    }
    const digitallyVerified = groups.exactText + groups.ocr + groups.snapped + groups.humanEdited;
    const modelVerified = groups.verifierConfirmed;
    const totalVerified = digitallyVerified + modelVerified;
    return {
        groups,
        reviewFields,
        digitallyVerified,
        modelVerified,
        totalVerified,
        totalTracked: totalVerified + groups.imageRead + groups.pageOnly + groups.inferred,
    };
}

/** What the review screen shows, for a v2 or a v1 file. */
export function buildGroundedViewModel(extraction: GroundedExtractionFile): GroundedViewModel {
    const threshold = extraction.confidence_threshold ?? 0.8;
    const fields = extraction.fields
        ? fieldsOfV2(extraction, extraction.fields, threshold)
        : fieldsOfV1(extraction, threshold);

    const evidenceByPage = new Map<number, NormalizedFieldEvidence[]>();
    const reviewPointers = new Set<string>();
    let displayData = extraction.data;
    for (const info of fields.values()) {
        for (const evidence of info.evidence) {
            if (evidence.page === null || evidence.page < 1) continue;
            const onPage = evidenceByPage.get(evidence.page);
            if (onPage) onPage.push(evidence);
            else evidenceByPage.set(evidence.page, [evidence]);
        }
        if (!info.needsReview) continue;
        if (getValueAtPointer(displayData, info.pointer) === undefined) {
            displayData = setValueAtPointer(displayData, info.pointer, null) ?? displayData;
        }
        let ancestor = '';
        for (const segment of pointerSegments(info.pointer)) {
            ancestor = childPointer(ancestor, segment);
            reviewPointers.add(ancestor);
        }
    }

    return {
        fields,
        evidenceByPage,
        breakdown: buildBreakdown(extraction, fields),
        confidenceThreshold: threshold,
        displayData,
        reviewPointers,
    };
}

export type FieldValueKind = 'string' | 'number' | 'integer' | 'boolean';

export interface FieldValueType {
    kind: FieldValueKind;
    /** The values the schema allows, when it lists them. */
    options?: string[];
}

type JsonSchemaNode = Record<string, unknown>;

function asSchemaNode(value: unknown): JsonSchemaNode | undefined {
    return isRecord(value) ? value : undefined;
}

/** Follow local `$ref`s, and take the non-null branch of a nullable union. */
function resolveSchemaNode(root: JsonSchemaNode, node: JsonSchemaNode | undefined): JsonSchemaNode | undefined {
    let current = node;
    // A schema can refer to itself: 10 steps are more than a real one takes.
    for (let step = 0; step < 10 && current; step++) {
        if (typeof current.$ref === 'string' && current.$ref.startsWith('#/')) {
            current = asSchemaNode(getValueAtPointer(root, current.$ref.slice(1)));
            continue;
        }
        const union = current.anyOf ?? current.oneOf ?? current.allOf;
        if (!Array.isArray(union) || current.type || current.properties) return current;
        current = union.map(asSchemaNode).find((branch) => branch && branch.type !== 'null');
    }
    return current;
}

function schemaValueType(schema: JsonSchemaNode | undefined, pointer: string): FieldValueType | undefined {
    if (!schema) return undefined;
    let node = resolveSchemaNode(schema, schema);
    for (const segment of pointerSegments(pointer)) {
        if (!node) return undefined;
        const properties = asSchemaNode(node.properties);
        const child =
            properties && Object.hasOwn(properties, segment)
                ? properties[segment]
                : /^\d+$/.test(segment) && node.items
                  ? node.items
                  : node.additionalProperties;
        node = resolveSchemaNode(schema, asSchemaNode(child));
    }
    if (!node) return undefined;
    const types = Array.isArray(node.type) ? node.type : [node.type];
    const kind = types.find(
        (type): type is FieldValueKind =>
            type === 'string' || type === 'number' || type === 'integer' || type === 'boolean',
    );
    const options = Array.isArray(node.enum) ? node.enum.filter((option) => typeof option === 'string') : [];
    if (options.length > 0) return { kind: 'string', options };
    return kind ? { kind } : undefined;
}

function typeOfValue(value: unknown): FieldValueType | undefined {
    return typeof value === 'number' || typeof value === 'boolean' || typeof value === 'string'
        ? { kind: typeof value as FieldValueKind }
        : undefined;
}

/**
 * The type an edited field must keep: what the schema of the content type says, else the type of the current value,
 * else the type the same column has in another row of the table.
 */
export function resolveFieldValueType(
    data: Record<string, unknown>,
    pointer: string,
    schema?: Record<string, unknown>,
): FieldValueType {
    const known = schemaValueType(schema, pointer) ?? typeOfValue(getValueAtPointer(data, pointer));
    if (known) return known;
    const segments = pointerSegments(pointer);
    for (let i = segments.length - 1; i >= 0; i--) {
        const rows = segments.slice(0, i).reduce<unknown>(childOf, data);
        if (!Array.isArray(rows)) continue;
        for (const row of rows) {
            const type = typeOfValue(segments.slice(i + 1).reduce(childOf, row));
            if (type) return type;
        }
    }
    return { kind: 'string' };
}

/** The value for the text a person typed, or `ok: false` when it is not a value of this type. */
export function parseEditedValue(
    input: string,
    type: FieldValueType,
    previousValue: unknown,
): { ok: true; value: unknown } | { ok: false } {
    const trimmed = input.trim();
    if (trimmed === '') {
        // An emptied text stays a text; there is no empty number or boolean.
        return { ok: true, value: type.kind === 'string' && typeof previousValue === 'string' ? '' : null };
    }
    if (type.kind === 'number' || type.kind === 'integer') {
        // `Number` also reads `0x1F` and `Infinity`, which nobody means by it in a document.
        if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(trimmed)) return { ok: false };
        const value = Number(trimmed);
        const valid = Number.isFinite(value) && (type.kind === 'number' || Number.isInteger(value));
        return valid ? { ok: true, value } : { ok: false };
    }
    if (type.kind === 'boolean') {
        const lower = trimmed.toLowerCase();
        return lower === 'true' || lower === 'false' ? { ok: true, value: lower === 'true' } : { ok: false };
    }
    return { ok: true, value: input };
}

/** What a person decided about a field: a new value, or that what is there is right. */
export type FieldDecision = { pointer: string; value: unknown } | { pointer: string; accept: true };

function meanConfidence(fields: Record<string, GroundedFieldRecordV2>): number | undefined {
    const values = Object.values(fields)
        .map((field) => field.confidence)
        .filter(Number.isFinite);
    if (values.length === 0) return undefined;
    return Math.round((values.reduce((sum, value) => sum + value, 0) / values.length) * 1000) / 1000;
}

/** The verdict of a v2 file after a decision. Checking fields cannot make up for pages that were never read. */
function verdictAfterDecision(
    extraction: GroundedExtractionFile,
    reviewFields: string[],
): Pick<GroundedExtractionFile, 'verdict' | 'verdict_reason'> {
    const reasons: string[] = [];
    if (extraction.truncated) reasons.push('Extraction truncated before completing all pages');
    if (extraction.pages_failed) reasons.push(`${extraction.pages_failed} page(s) failed to read`);
    if (reviewFields.length > 0) reasons.push(`${reviewFields.length} field(s) still need a review`);
    return reasons.length > 0
        ? { verdict: 'needs_review', verdict_reason: `${reasons.join('; ')}.` }
        : { verdict: 'good_to_go', verdict_reason: 'A person checked every field that needed a review.' };
}

/**
 * A copy of the file with a person's decision in it: the field, and what is inside it when it is a container, no
 * longer needs a review. Returns undefined when the file has no place for the value.
 */
export function applyFieldDecision(
    extraction: GroundedExtractionFile,
    decision: FieldDecision,
): GroundedExtractionFile | undefined {
    const { pointer } = decision;
    const data = 'accept' in decision ? extraction.data : setValueAtPointer(extraction.data, pointer, decision.value);
    if (!data) return undefined;

    // Accepting a container accepts what still needs a review in it. The other fields keep how they were verified.
    const decidedPointers = new Set([pointer]);
    if ('accept' in decision) {
        const inReview = Object.values(extraction.fields ?? {})
            .filter((record) => record.needs_review)
            .map((record) => record.pointer);
        for (const field of [...(extraction.review_fields ?? []), ...inReview]) {
            if (isSameOrInside(field, pointer)) decidedPointers.add(field);
        }
    }
    const decided = {
        confidence: 1,
        provenance: 'human_edited' as const,
        disputed: false,
    };
    const citations = (extraction.citations ?? []).map((citation) => {
        const citationPointer = citation.pointer || citationPathToPointer(citation.path);
        if (!decidedPointers.has(citationPointer)) return citation;
        const value = getValueAtPointer(data, citationPointer);
        return { ...citation, ...decided, verified: true, value: isBlank(value) ? '' : String(value) };
    });
    // A v1 file has no list of what its verdict rests on, so its verdict stays as the reviewer model gave it.
    if (!hasReviewQueue(extraction)) return { ...extraction, data, citations };

    const fields = { ...extraction.fields };
    for (const [key, record] of Object.entries(fields)) {
        if (decidedPointers.has(key)) fields[key] = { ...record, ...decided, needs_review: false };
    }
    if (!fields[pointer] && !isContainer(getValueAtPointer(data, pointer)) && !('accept' in decision)) {
        fields[pointer] = {
            ...decided,
            pointer,
            path: pointerToDisplayPath(pointer, data),
            needs_review: false,
            evidence: [],
        };
    }
    const reviewFields = (extraction.review_fields ?? []).filter((field) => !decidedPointers.has(field));
    const confidence = meanConfidence(fields);
    return {
        ...extraction,
        data,
        fields,
        citations,
        review_fields: reviewFields,
        ...(confidence !== undefined ? { confidence } : {}),
        ...verdictAfterDecision(extraction, reviewFields),
    };
}

/** JSON equality, whatever the order of the keys. */
function sameJson(a: unknown, b: unknown): boolean {
    if (a === b) return true;
    if (!isContainer(a) || !isContainer(b) || Array.isArray(a) !== Array.isArray(b)) return false;
    const keys = Object.keys(a);
    return keys.length === Object.keys(b).length && keys.every((key) => sameJson(childOf(a, key), childOf(b, key)));
}

/**
 * The top-level property to write for an edit, or undefined when the document's own properties no longer match the
 * extraction and the edit could land in the wrong place.
 *
 * Only the edited value changes: the rest of the property keeps what the document has now, which may be newer than the
 * extraction. In a list, the position of a row says nothing once the rows changed, so the current value there must be
 * the one the reviewer saw.
 */
export function propertyPatchForEdit(
    properties: Record<string, unknown>,
    extractedData: Record<string, unknown>,
    pointer: string,
    value: unknown,
): Record<string, unknown> | undefined {
    const segments = pointerSegments(pointer);
    const topKey = segments[0];
    if (topKey === undefined) return undefined;
    // The extraction did not write this property: write all of it, so the row or the object around the value exists.
    const base = childOf(properties, topKey) === undefined ? extractedData : properties;
    const throughList = segments.some((_, i) =>
        Array.isArray(segments.slice(0, i).reduce<unknown>(childOf, extractedData)),
    );
    if (base === properties && throughList) {
        const current = getValueAtPointer(properties, pointer);
        const seen = getValueAtPointer(extractedData, pointer);
        if (!sameJson(current ?? null, seen ?? null) && !sameJson(current ?? null, value ?? null)) return undefined;
    }
    const next = setValueAtPointer(base, pointer, value);
    return next ? { [topKey]: next[topKey] } : undefined;
}

export interface GroundedSummary {
    verdict: 'good_to_go' | 'needs_review';
    verdictReason?: string;
    /** Fields a person must look at. Absent for a v1 extraction, which does not list them. */
    reviewCount?: number;
}

/** The verdict of the last grounded extraction of a document, from its own `metadata.grounded`. */
export function groundedSummaryOf(metadata: unknown): GroundedSummary | undefined {
    const grounded = childOf(metadata, 'grounded');
    const verdict = childOf(grounded, 'verdict');
    if (verdict !== 'good_to_go' && verdict !== 'needs_review') return undefined;
    const reason = childOf(grounded, 'verdict_reason');
    const reviewCount = childOf(grounded, 'review_field_count');
    return {
        verdict,
        ...(typeof reason === 'string' ? { verdictReason: reason } : {}),
        ...(typeof reviewCount === 'number' ? { reviewCount } : {}),
    };
}
