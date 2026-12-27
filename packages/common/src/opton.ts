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
    /** Emit page separator markers in Markdown output. */
    page_markers?: boolean;
    /** Verification depth (`"smart"` routed verification or `"full"` page-level verification). */
    verify_mode?: OptonVerifyMode;
    /** Enforce strict sovereign execution. */
    sovereign?: boolean;
    /** Execution tier (`"cloud"` or `"sovereign"`). */
    service_tier?: OptonServiceTier;
    /** Enable digital PDF layer audit. */
    digital_audit?: boolean;
    /** Include document Markdown in Extract/Classify `opton.markdown` and `opton.pages`. */
    include_markdown?: boolean;
    /** Include visual grounding sidecar (`opton.layout` / `opton.grounding`). */
    include_grounding?: boolean;
    /** Include per-field calibrated confidence scores (`opton.confidence`). */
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

export interface OptonRoutingAttribution {
    requested_model: string;
    /** Concrete executed model for single-model runs, or `null` when `opton-auto` splits pages across tiers. */
    resolved_model: string | null;
    /** Per-page executed models when `resolved_model === null`. */
    page_models?: OptonRoutingPageModel[];
    reasons: string[];
    plan_mode?: string;
    extract_app?: string;
    extract_model?: string | null;
    verifier_app?: string | null;
    verifier_provider?: string | null;
    verifier_model?: string | null;
    parse_app?: string | null;
    backends_used?: string[];
    dual_draft_outcome?: 'unanimous' | 'disputed' | 'not_run';
    dual_draft_dispute_count?: number;
    doc_lp_min20?: number | null;
    verifier_patches_applied?: number;
    verifier_turns?: number;
    verifier_tool_calls?: number;
    truncation_recovered_chunks?: number;
    repair_attempted?: boolean;
    repair_succeeded?: boolean;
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
    incomplete_details?: { reason: string } | null;
    error?: OptonResponseError | null;
    model: string;
    output: OptonOutputItem[];
    output_text: string;
    previous_response_id: string | null;
    usage?: OptonUsage;
    opton?: OptonResponseMetadata;
    metadata?: Record<string, string>;
}

/** Document attachment input for `client.opton.parse()` and `client.opton.extract()`. */
export type OptonDocumentInput =
    | { fileUrl: string; filename?: string }
    | { fileId: string; filename?: string }
    | { documentId: string; filename?: string }
    | { fileData: string; filename?: string };

/** Document and/or text input for `client.opton.extract()`. */
export type OptonExtractInput = (OptonDocumentInput & { text?: string }) | { text: string };

/** Named JSON Schema specification accepted by `client.opton.extract()`. */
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

/** Client-level options for `client.opton.parse()` and `client.opton.extract()`. */
export interface OptonOptions {
    /** Opton model ID (defaults to `'opton-auto'`). */
    model?: OptonModel;
    /** 1-based page numbers or range string (e.g. `[1, 2, 3]` or `"1-3,5"`). */
    pages?: number[] | string;
    /** Emit page separator markers in Markdown output. */
    pageMarkers?: boolean;
    /** Verification depth (`'smart'` or `'full'`). */
    verifyMode?: OptonVerifyMode;
    /** Enforce strict sovereign execution. */
    sovereign?: boolean;
    /** Execution tier (`'cloud'` or `'sovereign'`). */
    serviceTier?: OptonServiceTier;
    /** Enable digital PDF layer audit. */
    digitalAudit?: boolean;
    /** Include visual grounding (`layout` / `grounding` metadata). */
    includeGrounding?: boolean;
    /** Include per-field calibrated confidence scores. */
    includeConfidence?: boolean;
    /** Rasterization DPI (integer between 150 and 300; default 250). */
    dpi?: number;
    /** Run asynchronously and return a pollable response handle. */
    background?: boolean;
    /** Per-call webhook endpoints notified on terminal state (requires `background: true`). */
    notifyEndpoints?: Array<string | WebHookSpec>;
    /** Caller metadata attached to the response (max 16 string pairs). */
    metadata?: Record<string, string>;
    /** Optional `Idempotency-Key` header for safe retries. */
    idempotencyKey?: string;
    /** AbortSignal to cancel the HTTP request. */
    signal?: AbortSignal;
    /** Request timeout in ms (or `false` to disable client timeout). */
    timeoutMs?: number | false;
}

/** Additional options for `client.opton.extract()`. */
export interface OptonExtractOptions extends OptonOptions {
    /** Task mode override (`'extract'` default, or `'classify'`). */
    mode?: 'extract' | 'classify';
    /** Also return document Markdown in `opton.markdown` and `opton.pages`. */
    includeMarkdown?: boolean;
    /** System/developer instructions guiding extraction. */
    instructions?: string;
    /** Maximum output tokens for extraction. */
    maxOutputTokens?: number;
    /** Schema name override when passing a raw JSON Schema (must match `^[a-zA-Z0-9_-]{1,64}$`). */
    schemaName?: string;
    /** Schema description override when passing a raw JSON Schema. */
    schemaDescription?: string;
    /** Enforce strict schema validation (server default: `true`). */
    strict?: boolean;
    /** Additional schemas for multi-schema workflows. */
    schemas?: unknown[];
}

/** Request controls for `client.opton.retrieve()` and `client.opton.cancel()`. */
export interface OptonJobRequestOptions {
    signal?: AbortSignal;
    timeoutMs?: number | false;
}

/** Result returned by `client.opton.parse()`. */
export interface OptonParseResult {
    markdown: string;
    responseId: string;
    status: OptonResponseStatus;
    model: string;
    usage?: OptonUsage;
    opton?: OptonResponseMetadata;
    error?: OptonResponseError | null;
    raw: OptonRawResponse;
}

/** Result returned by `client.opton.extract()`. */
export interface OptonExtractResult<T = Record<string, unknown>> {
    data: T;
    refusal?: string;
    responseId: string;
    status: OptonResponseStatus;
    model: string;
    usage?: OptonUsage;
    opton?: OptonResponseMetadata;
    error?: OptonResponseError | null;
    raw: OptonRawResponse;
}
