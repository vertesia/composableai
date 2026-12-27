import type { WebHookSpec } from './store/workflow.js';

/**
 * Built-in Opton document intelligence model IDs exposed by `/openai/v1/responses`.
 * Accepts future versioned Opton model strings while preserving IDE autocomplete for current models.
 */
export type OptonModel =
    | 'opton-auto'
    | 'opton-auto-1.1'
    | 'opton-eco'
    | 'opton-eco-1.1'
    | 'opton-standard'
    | 'opton-standard-1.1'
    | 'opton-plus'
    | 'opton-plus-1.1'
    | (string & {});

export type OptonTier = 'mini' | 'eco' | 'standard' | 'plus' | 'small' | 'auto';
export type OptonTaskMode = 'parse' | 'extract' | 'classify';
export type OptonVerifyMode = 'smart' | 'full';
export type OptonServiceTier = 'cloud' | 'sovereign';

/**
 * Wire-level Opton request options for `/openai/v1/responses` and `/openai/v1/chat/completions`
 * (`extra_body: { opton: ... }` when calling through the OpenAI SDK).
 */
export interface OptonRequestOptions {
    /** 1-based page numbers or range string (e.g. `[1, 2, 3]` or `"1-3,5"`). */
    pages?: number[] | string;
    /** Emit page separator markers in Markdown output (Parse only). */
    page_markers?: boolean;
    /** Verification depth (`"smart"` routed verification or `"full"` page-level verification). */
    verify_mode?: OptonVerifyMode;
    /** Enforce strict sovereign execution. */
    sovereign?: boolean;
    /** Execution tier (`"cloud"` or `"sovereign"`). */
    service_tier?: OptonServiceTier;
    /** Enable digital PDF layer audit (Parse only). */
    digital_audit?: boolean;
    /** Include document Markdown in Extract/Classify `opton.markdown` and `opton.pages`. */
    include_markdown?: boolean;
    /** Include visual grounding sidecar (`opton.layout` / `opton.grounding`). */
    include_grounding?: boolean;
    /** Include per-field calibrated confidence scores (`opton.confidence`, Extract/Classify only). */
    include_confidence?: boolean;
    /** Explicit task mode (`"parse"`, `"extract"`, or `"classify"`). */
    mode?: OptonTaskMode;
    /** Additional schemas for multi-schema workflows. */
    schemas?: unknown[];
    /** Rasterization DPI (integer between 150 and 300; default 250). */
    dpi?: number;
}

export type OptonResponseStatus = 'queued' | 'in_progress' | 'completed' | 'incomplete' | 'failed' | 'cancelled';

export interface OptonUnaddressedItem {
    page: number;
    category: string;
    detail: string;
}

export interface OptonExtractPageMarkdown {
    page: number;
    width?: number;
    height?: number;
    markdown: string;
}

export interface OptonRoutingPageModel {
    page: number;
    model: string;
}

/** Public model routing attribution returned on Opton responses. */
export interface OptonRoutingAttribution {
    requested_model: string;
    /** Concrete executed model for single-model runs, or `null` when `opton-auto` splits pages across tiers. */
    resolved_model: string | null;
    /** Per-page executed models when `resolved_model === null`. */
    page_models?: OptonRoutingPageModel[];
    reasons: string[];
}

export interface OptonSchemaValidationIssue {
    path: string;
    code: string;
    message: string;
}

export interface OptonAutoTierCounts {
    mini: number;
    small: number;
    plus: number;
    mini_escalated_to_small: number;
    direct_small: number;
}

/**
 * Opton-specific execution metadata returned in the `opton` field of `/openai/v1/responses` responses.
 */
export interface OptonResponseMetadata {
    mode?: OptonTaskMode;
    tier: OptonTier;
    pages_total: number;
    pages_verified: number;
    pages_failed: number;
    unaddressed_count: number;
    unaddressed: OptonUnaddressedItem[];
    /** Per-executed-tier page breakdown when `tier === 'auto'`. */
    auto_tier_counts?: OptonAutoTierCounts;
    /** Model routing attribution (`resolved_model` is `null` paired with `page_models` on mixed-tier `opton-auto`). */
    routing?: OptonRoutingAttribution;
    /** Document Markdown returned on Extract/Classify when `include_markdown: true`. */
    markdown?: string;
    /** Per-page Markdown returned on Extract/Classify when `include_markdown: true`. */
    pages?: OptonExtractPageMarkdown[];
    /** Visual grounding layout sidecar, present when `include_grounding: true`. */
    layout?: Record<string, unknown>;
    /** Field-level RFC 6901 grounding citations, present when `include_grounding: true`. */
    grounding?: Record<string, unknown>;
    /** Per-field RFC 6901 calibrated confidence scores, present when `include_confidence: true`. */
    confidence?: Record<string, number>;
    /** RFC 6901 schema validation violations returned on Extract/Classify when `strict: false`. */
    validation_errors?: OptonSchemaValidationIssue[];
    workflow_id: string;
}

export interface OptonUsage {
    input_tokens: number;
    input_tokens_details?: {
        cached_tokens: number;
    };
    output_tokens: number;
    total_tokens: number;
}

export interface OptonResponseError {
    code: string;
    message: string;
}

export interface OptonOutputTextPart {
    type: 'output_text';
    text: string;
    annotations: unknown[];
}

export interface OptonRefusalPart {
    type: 'refusal';
    refusal: string;
}

export interface OptonMessageOutputItem {
    id: string;
    type: 'message';
    status: 'in_progress' | 'completed';
    role: 'assistant';
    content: Array<OptonOutputTextPart | OptonRefusalPart>;
}

export interface OptonFunctionCallOutputItem {
    id: string;
    type: 'function_call';
    status: 'completed';
    call_id: string;
    name: string;
    arguments: string;
}

export type OptonOutputItem = OptonMessageOutputItem | OptonFunctionCallOutputItem;

/** Raw OpenAI Responses API envelope returned by `/openai/v1/responses`. */
export interface OptonRawResponse {
    id: string;
    object: 'response';
    created_at: number;
    status: OptonResponseStatus;
    incomplete_details?: { reason?: string } | null;
    error?: OptonResponseError | null;
    model: string;
    output: OptonOutputItem[];
    output_text: string;
    previous_response_id: string | null;
    usage?: OptonUsage;
    opton?: OptonResponseMetadata;
    metadata?: Record<string, string>;
}

/**
 * Document attachment input for `client.opton.parse()` and `client.opton.extract()`.
 *
 * When using inline `fileData`, payloads are capped at 15 MiB decoded (20 MB JSON body limit) and
 * must either use a `data:<mime>;base64,...` URI or include `filename` so the server can infer the
 * MIME type. For larger documents, upload to Content Store and pass `documentId` / `fileId`, or pass `fileUrl`.
 */
export type OptonDocumentInput =
    | { fileUrl: string; filename?: string }
    | { fileId: string; filename?: string }
    | { documentId: string; filename?: string }
    | {
          /** Inline `data:<mime>;base64,...` URI or raw base64 paired with `filename` (max 15 MiB inline). */
          fileData: string;
          filename?: string;
      };

/** Document and/or text input for `client.opton.extract()`. */
export type OptonExtractInput = (OptonDocumentInput & { text?: string }) | { text: string };

/**
 * Named JSON Schema specification accepted by `client.opton.extract()`.
 * Fields on this specification (`name`, `strict`, `description`) take precedence over `options`
 * unless overridden explicitly via `options.schemaName`.
 */
export interface OptonJsonSchemaSpec {
    /** Schema identifier matching `^[a-zA-Z0-9_-]{1,64}$`. */
    name: string;
    /** Draft-2020-12 or Draft-07 JSON Schema describing the structured output. */
    schema: Record<string, unknown>;
    /** Enforce strict schema validation (server default: `true`). */
    strict?: boolean;
    description?: string;
}

/** Either a named `OptonJsonSchemaSpec` or a raw JSON Schema object. */
export type OptonSchemaInput = OptonJsonSchemaSpec | Record<string, unknown>;

/** Shared options for `client.opton.parse()` and `client.opton.extract()`. */
export interface OptonCommonOptions {
    /** Opton model ID (defaults to `'opton-auto'`). */
    model?: OptonModel;
    /** 1-based page numbers or range string (e.g. `[1, 2, 3]` or `"1-3,5"`). */
    pages?: number[] | string;
    /** Verification depth (`'smart'` or `'full'`). */
    verifyMode?: OptonVerifyMode;
    /** Enforce strict sovereign execution. */
    sovereign?: boolean;
    /** Execution tier (`'cloud'` or `'sovereign'`). */
    serviceTier?: OptonServiceTier;
    /** Include visual grounding (`layout` / `grounding` metadata). */
    includeGrounding?: boolean;
    /** Rasterization DPI (integer between 150 and 300; default 250). */
    dpi?: number;
    /**
     * Run asynchronously and return a pollable response handle (`status: 'queued' | 'in_progress'`).
     * Recommended for large or multi-page PDFs, since synchronous calls can hit HTTP or Node fetch
     * timeouts (~5 minutes). Poll with `retrieveParse()` or `retrieveExtract()`.
     */
    background?: boolean;
    /** Per-call webhook endpoints notified on terminal state (requires `background: true`). */
    notifyEndpoints?: Array<string | WebHookSpec>;
    /**
     * Caller metadata (max 16 string key-value pairs). Persisted and returned on `background: true`
     * responses; not guaranteed to be echoed on synchronous responses.
     */
    metadata?: Record<string, string>;
    /**
     * Optional `Idempotency-Key` header for safe retries. Requests without an idempotency key (or a
     * client `retryPolicy.idempotencyKeys: true` configuration) never auto-retry on POST to avoid
     * double-billing.
     */
    idempotencyKey?: string;
    /** AbortSignal to cancel the HTTP request. */
    signal?: AbortSignal;
    /** Request timeout in ms (or `false` to disable client timeout). */
    timeoutMs?: number | false;
}

/** Options for `client.opton.parse()`. */
export interface OptonParseOptions extends OptonCommonOptions {
    /** Emit page separator markers in Markdown output. */
    pageMarkers?: boolean;
    /** Enable digital PDF layer audit. */
    digitalAudit?: boolean;
}

/** Backwards-compatible alias for `OptonParseOptions`. */
export type OptonOptions = OptonParseOptions;

/** Options for `client.opton.extract()`. */
export interface OptonExtractOptions extends OptonCommonOptions {
    /** Task mode override (`'extract'` default, or `'classify'`). */
    mode?: 'extract' | 'classify';
    /** Also return document Markdown in `opton.markdown` and `opton.pages`. */
    includeMarkdown?: boolean;
    /** Include per-field calibrated confidence scores in `opton.confidence`. */
    includeConfidence?: boolean;
    /** System/developer instructions guiding extraction. */
    instructions?: string;
    /** Maximum output tokens for extraction. */
    maxOutputTokens?: number;
    /**
     * Explicit schema name matching `^[a-zA-Z0-9_-]{1,64}$`. Overrides `spec.name` (when passing an
     * `OptonJsonSchemaSpec`) or fallback `schema.title` (when passing a raw JSON Schema).
     */
    schemaName?: string;
    /** Schema description used when passing a raw JSON Schema (or when `spec.description` is omitted). */
    schemaDescription?: string;
    /** Enforce strict schema validation when passing a raw JSON Schema or when `spec.strict` is omitted (server default: `true`). */
    strict?: boolean;
    /** Additional schemas for multi-schema workflows. */
    schemas?: unknown[];
}

/** Request controls for `client.opton.retrieve()`, `retrieveParse()`, `retrieveExtract()`, and `cancel()`. */
export interface OptonJobRequestOptions {
    signal?: AbortSignal;
    timeoutMs?: number | false;
}

/** Result returned by `client.opton.parse()` and `client.opton.retrieveParse()`. */
export interface OptonParseResult {
    markdown: string;
    responseId: string;
    status: OptonResponseStatus;
    model: string;
    incompleteDetails?: { reason?: string } | null;
    usage?: OptonUsage;
    opton?: OptonResponseMetadata;
    error?: OptonResponseError | null;
    raw: OptonRawResponse;
}

/** Result returned by `client.opton.extract()` and `client.opton.retrieveExtract()`. */
export interface OptonExtractResult<T = Record<string, unknown>> {
    /**
     * Parsed structured output when `status === 'completed'`, no refusal occurred, and the server did
     * not report `invalid_json` in `opton.validation_errors`. `undefined` for `queued`, `in_progress`,
     * `incomplete`, `failed`, `cancelled`, refusals, or reported `invalid_json` responses.
     */
    data?: T;
    /** Raw assistant output text (preserved on `incomplete` or `strict: false` `invalid_json` results). */
    outputText?: string;
    /** Model refusal text when the model declined extraction. */
    refusal?: string;
    incompleteDetails?: { reason?: string } | null;
    responseId: string;
    status: OptonResponseStatus;
    model: string;
    usage?: OptonUsage;
    opton?: OptonResponseMetadata;
    error?: OptonResponseError | null;
    raw: OptonRawResponse;
}
