import { ApiTopic, type ClientBase } from '@vertesia/api-fetch-client';
import type {
    OptonDocumentInput,
    OptonExtractInput,
    OptonExtractOptions,
    OptonExtractResult,
    OptonJobRequestOptions,
    OptonJsonSchemaSpec,
    OptonModel,
    OptonOptions,
    OptonParseResult,
    OptonRawResponse,
    OptonRequestOptions,
    OptonSchemaInput,
} from '@vertesia/common';

export type {
    OptonAutoTierCounts,
    OptonDocumentInput,
    OptonExtractInput,
    OptonExtractOptions,
    OptonExtractPageMarkdown,
    OptonExtractResult,
    OptonFunctionCallOutputItem,
    OptonJobRequestOptions,
    OptonJsonSchemaSpec,
    OptonMessageOutputItem,
    OptonModel,
    OptonOptions,
    OptonOutputItem,
    OptonOutputTextPart,
    OptonParseResult,
    OptonRawResponse,
    OptonRefusalPart,
    OptonRequestOptions,
    OptonResponseError,
    OptonResponseMetadata,
    OptonResponseStatus,
    OptonRoutingAttribution,
    OptonRoutingPageModel,
    OptonSchemaInput,
    OptonSchemaValidationIssue,
    OptonServiceTier,
    OptonTaskMode,
    OptonTier,
    OptonUnaddressedItem,
    OptonUsage,
    OptonVerifyMode,
} from '@vertesia/common';

const DEFAULT_OPTON_MODEL: OptonModel = 'opton-auto';
const DEFAULT_SCHEMA_NAME = 'extraction_result';
const VALID_SCHEMA_NAME_RE = /^[a-zA-Z0-9_-]{1,64}$/;

/**
 * Resolve the `/openai/v1` base URL from the Studio server's base URL,
 * stripping a trailing `/api/v1` segment when present while preserving any
 * custom host or environment path prefix.
 */
export function resolveOpenAIBaseUrl(serverBaseUrl: string): string {
    const trimmed = serverBaseUrl.replace(/\/+$/, '');
    const root = trimmed.replace(/\/api\/v1$/i, '');
    return `${root}/openai/v1`;
}

class OpenAIResponsesTopic extends ApiTopic {
    constructor(parent: ClientBase) {
        super(parent, '/openai/v1');
        this.baseUrl = resolveOpenAIBaseUrl(parent.baseUrl);
    }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function formatDocumentFileId(documentId: string): string {
    const trimmed = documentId.trim();
    return trimmed.startsWith('file-') || trimmed.startsWith('file_') ? trimmed : `file-${trimmed}`;
}

function buildInputFilePart(input: OptonDocumentInput): Record<string, unknown> {
    const filename = input.filename?.trim() ? input.filename.trim() : undefined;
    const sources = [
        'fileUrl' in input && input.fileUrl !== undefined ? 'fileUrl' : null,
        'fileId' in input && input.fileId !== undefined ? 'fileId' : null,
        'documentId' in input && input.documentId !== undefined ? 'documentId' : null,
        'fileData' in input && input.fileData !== undefined ? 'fileData' : null,
    ].filter((s): s is string => s !== null);

    if (sources.length === 0) {
        throw new Error('Opton document input requires one of `fileUrl`, `fileId`, `documentId`, or `fileData`.');
    }
    if (sources.length > 1) {
        throw new Error(`Opton document input must specify only one file source (received: ${sources.join(', ')}).`);
    }

    if ('fileUrl' in input && input.fileUrl !== undefined) {
        if (!input.fileUrl.trim()) {
            throw new Error('Opton `fileUrl` must be a non-empty URL string.');
        }
        return {
            type: 'input_file',
            file_url: input.fileUrl.trim(),
            ...(filename ? { filename } : {}),
        };
    }

    if ('fileId' in input && input.fileId !== undefined) {
        if (!input.fileId.trim()) {
            throw new Error('Opton `fileId` must be a non-empty file ID string.');
        }
        return {
            type: 'input_file',
            file_id: input.fileId.trim(),
            ...(filename ? { filename } : {}),
        };
    }

    if ('documentId' in input && input.documentId !== undefined) {
        if (!input.documentId.trim()) {
            throw new Error('Opton `documentId` must be a non-empty Content Store object ID.');
        }
        return {
            type: 'input_file',
            file_id: formatDocumentFileId(input.documentId),
            ...(filename ? { filename } : {}),
        };
    }

    const fileData = 'fileData' in input ? input.fileData : '';
    if (!fileData.trim()) {
        throw new Error('Opton `fileData` must be a non-empty base64 or data URL string.');
    }
    return {
        type: 'input_file',
        file_data: fileData.trim(),
        ...(filename ? { filename } : {}),
    };
}

function hasDocumentSource(input: OptonExtractInput): input is OptonDocumentInput & { text?: string } {
    return (
        ('fileUrl' in input && input.fileUrl !== undefined) ||
        ('fileId' in input && input.fileId !== undefined) ||
        ('documentId' in input && input.documentId !== undefined) ||
        ('fileData' in input && input.fileData !== undefined)
    );
}

function sanitizeSchemaName(raw: string | undefined): string {
    if (!raw) return DEFAULT_SCHEMA_NAME;
    const trimmed = raw.trim();
    if (VALID_SCHEMA_NAME_RE.test(trimmed)) {
        return trimmed;
    }
    const sanitized = trimmed
        .replace(/[^a-zA-Z0-9_-]+/g, '_')
        .replace(/^_+|_+$/g, '')
        .slice(0, 64);
    return sanitized && VALID_SCHEMA_NAME_RE.test(sanitized) ? sanitized : DEFAULT_SCHEMA_NAME;
}

function isJsonSchemaSpec(input: OptonSchemaInput): input is OptonJsonSchemaSpec {
    return (
        isPlainObject(input) &&
        typeof input.name === 'string' &&
        isPlainObject(input.schema) &&
        !('properties' in input && input.type === 'object')
    );
}

function resolveJsonSchemaFormat(
    schemaInput: OptonSchemaInput,
    options?: OptonExtractOptions,
): {
    type: 'json_schema';
    name: string;
    schema: Record<string, unknown>;
    strict?: boolean;
    description?: string;
} {
    if (isJsonSchemaSpec(schemaInput)) {
        const name = sanitizeSchemaName(options?.schemaName ?? schemaInput.name);
        const strict = schemaInput.strict ?? options?.strict;
        const description = schemaInput.description ?? options?.schemaDescription;
        return {
            type: 'json_schema',
            name,
            schema: schemaInput.schema,
            ...(strict !== undefined ? { strict } : {}),
            ...(description !== undefined ? { description } : {}),
        };
    }

    if (!isPlainObject(schemaInput)) {
        throw new Error('Opton extract schema must be a JSON Schema object or `{ name, schema }` specification.');
    }

    const title = typeof schemaInput.title === 'string' ? schemaInput.title : undefined;
    const name = sanitizeSchemaName(options?.schemaName ?? title);
    return {
        type: 'json_schema',
        name,
        schema: schemaInput,
        ...(options?.strict !== undefined ? { strict: options.strict } : {}),
        ...(options?.schemaDescription !== undefined ? { description: options.schemaDescription } : {}),
    };
}

function buildOptonWireOptions(options?: OptonExtractOptions): OptonRequestOptions {
    if (!options) return {};
    const opton: OptonRequestOptions = {};
    if (options.pages !== undefined) opton.pages = options.pages;
    if (options.pageMarkers !== undefined) opton.page_markers = options.pageMarkers;
    if (options.verifyMode !== undefined) opton.verify_mode = options.verifyMode;
    if (options.sovereign !== undefined) opton.sovereign = options.sovereign;
    if (options.digitalAudit !== undefined) opton.digital_audit = options.digitalAudit;
    if (options.includeMarkdown !== undefined) opton.include_markdown = options.includeMarkdown;
    if (options.includeGrounding !== undefined) opton.include_grounding = options.includeGrounding;
    if (options.includeConfidence !== undefined) opton.include_confidence = options.includeConfidence;
    if (options.mode !== undefined) opton.mode = options.mode;
    if (options.schemas !== undefined) opton.schemas = options.schemas;
    if (options.dpi !== undefined) opton.dpi = options.dpi;
    return opton;
}

function extractOutputText(raw: OptonRawResponse): string {
    if (typeof raw.output_text === 'string' && raw.output_text.length > 0) {
        return raw.output_text;
    }
    if (!Array.isArray(raw.output)) return '';
    const chunks: string[] = [];
    for (const item of raw.output) {
        if (item.type !== 'message' || !Array.isArray(item.content)) continue;
        for (const part of item.content) {
            if (part.type === 'output_text' && typeof part.text === 'string') {
                chunks.push(part.text);
            }
        }
    }
    return chunks.join('');
}

function extractRefusal(raw: OptonRawResponse): string | undefined {
    if (!Array.isArray(raw.output)) return undefined;
    for (const item of raw.output) {
        if (item.type !== 'message' || !Array.isArray(item.content)) continue;
        for (const part of item.content) {
            if (part.type === 'refusal' && typeof part.refusal === 'string' && part.refusal.length > 0) {
                return part.refusal;
            }
        }
    }
    return undefined;
}

function buildRequestParams(options?: OptonOptions) {
    return {
        ...(options?.idempotencyKey ? { headers: { 'Idempotency-Key': options.idempotencyKey } } : {}),
        ...(options?.signal ? { signal: options.signal } : {}),
        ...(options?.timeoutMs !== undefined ? { timeoutMs: options.timeoutMs } : {}),
    };
}

/**
 * Typed client surface for Vertesia Opton document parsing and structured extraction
 * backed by `POST /openai/v1/responses`, `GET /openai/v1/responses/:id`, and
 * `POST /openai/v1/responses/:id/cancel`.
 */
export class OptonApi {
    private readonly topic: OpenAIResponsesTopic;

    constructor(parent: ClientBase) {
        this.topic = new OpenAIResponsesTopic(parent);
    }

    /**
     * Parse a document (PDF or image) to Markdown using Opton.
     */
    async parse(input: OptonDocumentInput, options?: OptonOptions): Promise<OptonParseResult> {
        const filePart = buildInputFilePart(input);
        const opton = buildOptonWireOptions(options);
        const payload: Record<string, unknown> = {
            model: options?.model ?? DEFAULT_OPTON_MODEL,
            input: [{ role: 'user', content: [filePart] }],
            ...(options?.background !== undefined ? { background: options.background } : {}),
            ...(options?.notifyEndpoints !== undefined ? { notify_endpoints: options.notifyEndpoints } : {}),
            ...(options?.serviceTier !== undefined ? { service_tier: options.serviceTier } : {}),
            ...(options?.metadata !== undefined ? { metadata: options.metadata } : {}),
            ...(Object.keys(opton).length > 0 ? { opton } : {}),
        };

        const raw = await this.topic.post<OptonRawResponse>('/responses', {
            payload,
            ...buildRequestParams(options),
        });

        return {
            markdown: extractOutputText(raw),
            responseId: raw.id,
            status: raw.status,
            model: raw.model,
            ...(raw.usage ? { usage: raw.usage } : {}),
            ...(raw.opton ? { opton: raw.opton } : {}),
            ...(raw.error !== undefined ? { error: raw.error } : {}),
            raw,
        };
    }

    /**
     * Extract structured JSON matching a JSON Schema from a document or raw text using Opton.
     */
    async extract<T = Record<string, unknown>>(
        input: OptonExtractInput,
        schema: OptonSchemaInput,
        options?: OptonExtractOptions,
    ): Promise<OptonExtractResult<T>> {
        let requestInput: string | Array<Record<string, unknown>>;
        if (hasDocumentSource(input)) {
            const content: Array<Record<string, unknown>> = [buildInputFilePart(input)];
            if (typeof input.text === 'string' && input.text.trim().length > 0) {
                content.push({ type: 'input_text', text: input.text });
            }
            requestInput = [{ role: 'user', content }];
        } else if (typeof input.text === 'string' && input.text.trim().length > 0) {
            requestInput = input.text;
        } else {
            throw new Error(
                'Opton extract input requires a document (`fileUrl`, `fileId`, `documentId`, or `fileData`) or non-empty `text`.',
            );
        }

        const format = resolveJsonSchemaFormat(schema, options);
        const opton = buildOptonWireOptions(options);
        const payload: Record<string, unknown> = {
            model: options?.model ?? DEFAULT_OPTON_MODEL,
            input: requestInput,
            text: { format },
            ...(options?.instructions !== undefined ? { instructions: options.instructions } : {}),
            ...(options?.maxOutputTokens !== undefined ? { max_output_tokens: options.maxOutputTokens } : {}),
            ...(options?.background !== undefined ? { background: options.background } : {}),
            ...(options?.notifyEndpoints !== undefined ? { notify_endpoints: options.notifyEndpoints } : {}),
            ...(options?.serviceTier !== undefined ? { service_tier: options.serviceTier } : {}),
            ...(options?.metadata !== undefined ? { metadata: options.metadata } : {}),
            ...(Object.keys(opton).length > 0 ? { opton } : {}),
        };

        const raw = await this.topic.post<OptonRawResponse>('/responses', {
            payload,
            ...buildRequestParams(options),
        });

        const refusal = extractRefusal(raw);
        const outputText = extractOutputText(raw);
        let data: T = undefined as unknown as T;
        if (!refusal && outputText.trim().length > 0) {
            try {
                data = JSON.parse(outputText) as T;
            } catch (err: unknown) {
                throw new Error(`Opton extract response "${raw.id}" returned invalid JSON output.`, {
                    cause: err instanceof Error ? err : undefined,
                });
            }
        }

        return {
            data,
            ...(refusal ? { refusal } : {}),
            responseId: raw.id,
            status: raw.status,
            model: raw.model,
            ...(raw.usage ? { usage: raw.usage } : {}),
            ...(raw.opton ? { opton: raw.opton } : {}),
            ...(raw.error !== undefined ? { error: raw.error } : {}),
            raw,
        };
    }

    /**
     * Poll a background Opton response by ID (`GET /openai/v1/responses/:id`).
     */
    retrieve(responseId: string, options?: OptonJobRequestOptions): Promise<OptonRawResponse> {
        const trimmed = responseId.trim();
        if (!trimmed) {
            throw new Error('Opton `responseId` must be a non-empty string.');
        }
        return this.topic.get<OptonRawResponse>(`/responses/${encodeURIComponent(trimmed)}`, {
            ...(options?.signal ? { signal: options.signal } : {}),
            ...(options?.timeoutMs !== undefined ? { timeoutMs: options.timeoutMs } : {}),
        });
    }

    /**
     * Cancel an in-progress background Opton response (`POST /openai/v1/responses/:id/cancel`).
     */
    cancel(responseId: string, options?: OptonJobRequestOptions): Promise<OptonRawResponse> {
        const trimmed = responseId.trim();
        if (!trimmed) {
            throw new Error('Opton `responseId` must be a non-empty string.');
        }
        return this.topic.post<OptonRawResponse>(`/responses/${encodeURIComponent(trimmed)}/cancel`, {
            ...(options?.signal ? { signal: options.signal } : {}),
            ...(options?.timeoutMs !== undefined ? { timeoutMs: options.timeoutMs } : {}),
        });
    }
}

export default OptonApi;
