import { ApiTopic } from '@vertesia/api-fetch-client';
import {
    type BulkObjectCreateOptions,
    type BulkObjectCreateResult,
    type BulkObjectDeleteResult,
    type BulkObjectUpdateOptions,
    type BulkObjectUpdateResult,
    type BulkOperationPayload,
    type Collection,
    type ComplexSearchPayload,
    type ComputedFacetResponse,
    type ComputeObjectFacetPayload,
    type ContentObject,
    ContentObjectApiHeaders,
    type ContentObjectExportArtifactFile,
    type ContentObjectExportResult,
    type ContentObjectExportStatusResponse,
    type ContentObjectItem,
    type ContentObjectProcessingPriority,
    type ContentObjectTextResponse,
    type ContentSource,
    type CreateContentObjectPayload,
    canGenerateRendition,
    type DeleteContentObjectExportResponse,
    type DeleteContentObjectResult,
    type Embedding,
    type ExportPropertiesPayload,
    type ExportPropertiesResponse,
    type FindPayload,
    type FullObjectSearchResponse,
    type GetFileUrlPayload,
    type GetFileUrlResponse,
    type GetRenditionParams,
    type GetRenditionResponse,
    type GetUploadUrlPayload,
    type ListContentObjectExportsResponse,
    type ListWorkflowRunsResponse,
    type ObjectIntakeCostQuery,
    type ObjectIntakeCostResponse,
    type ObjectSearchPayload,
    type ObjectSearchQuery,
    type ObjectSearchResponse,
    type ProjectedContentObjectApiResponse,
    type ResolveCitationsPayload,
    type ResolveCitationsResponse,
    type SearchEvidencePayload,
    type SearchEvidenceResponse,
    type SetObjectEmbeddingsResponse,
    type SetObjectTextPayload,
    type StartContentObjectExportRequest,
    type StartContentObjectExportResponse,
    type SupportedEmbeddingTypes,
    type UpdateContentObjectPayload,
    type ZenoBulkContentObjectExportComposeRequest,
    type ZenoBulkContentObjectExportPlanRequest,
    type ZenoBulkContentObjectExportPlanResponse,
    type ZenoBulkContentObjectExportRequest,
    type ZenoBulkContentObjectExportShardRequest,
    type ZenoBulkContentObjectExportShardResult,
    type ZenoBulkContentObjectExportSplitShardRequest,
    type ZenoBulkContentObjectExportSplitShardResponse,
} from '@vertesia/common';

export { getSupportedRenditionFormats, supportsVisualRendition } from '@vertesia/common';
// Re-export rendition utilities for consumers
export { canGenerateRendition };

import { withIdempotencyKey } from '../idempotency-key.js';
import { StreamSource } from '../StreamSource.js';
import { AnalyzeDocApi } from './AnalyzeDocApi.js';
import type { ZenoClient } from './client.js';
import { fetchSignedUrl } from './signed-url.js';
import { uploadContent } from './upload-content.js';
import { getUploadMimeTypeHint } from './uploadMimeType.js';
import { zenoBulkBaseUrl } from './zeno-bulk.js';

/**
 * The two write payloads, each widened at `content` so callers can hand us a browser `File` or a
 * `StreamSource` and let the method upload it before sending the wire shape.
 *
 * They are separate on purpose: `POST /objects` and `PUT /objects/:id` publish distinct components,
 * so deriving the update signature from the create payload would silently drift the day the two
 * schemas diverge.
 */
type ContentObjectWritePayload = Omit<CreateContentObjectPayload, 'content'> & {
    content?: ContentSource | File | StreamSource;
};

type ContentObjectUpdateWritePayload = Omit<UpdateContentObjectPayload, 'content'> & {
    content?: ContentSource | File | StreamSource;
};

function indexingStatusReader(onIndexingStatus?: (status: 'degraded' | 'failed') => void) {
    if (!onIndexingStatus) return undefined;
    return async (response: Response) => {
        const header = response.headers.get('x-indexing-status');
        if (header === 'degraded' || header === 'failed') {
            onIndexingStatus(header);
        }
        return response.json();
    };
}

export class ObjectsApi extends ApiTopic {
    declare client: ZenoClient;

    constructor(parent: ZenoClient) {
        super(parent, '/api/v1/objects');
    }

    analyze(objectId: string) {
        return new AnalyzeDocApi(this, objectId);
    }

    getUploadUrl(payload: GetUploadUrlPayload): Promise<GetFileUrlResponse> {
        return this.post('/upload-url', {
            payload,
        });
    }

    getDownloadUrl(fileUri: string, name?: string, disposition?: 'inline' | 'attachment'): Promise<{ url: string }> {
        return this.post('/download-url', {
            payload: { file: fileUri, name, disposition } satisfies GetFileUrlPayload,
        });
    }

    getDownloadUrlWithOptions(payload: GetFileUrlPayload): Promise<{ url: string }> {
        return this.post('/download-url', { payload });
    }

    getContentSource(objectId: string): Promise<ContentSource> {
        return this.get(`/${objectId}/content-source`);
    }

    /**
     * List objects with revision filtering options
     *
     * @param payload Search/filter parameters
     * @returns Matching content objects
     */
    list<T = unknown>(payload: ObjectSearchPayload = {}): Promise<ContentObjectItem<T>[]> {
        const limit = payload.limit || 100;
        const offset = payload.offset || 0;
        const query = payload.query || ({} as ObjectSearchQuery);

        return this.get('/', {
            query: {
                limit,
                offset,
                select: payload.select,
                ...query,
                all_revisions: payload.all_revisions,
                from_root: payload.from_root || undefined,
            },
        });
    }

    computeFacets(query: ComputeObjectFacetPayload): Promise<ComputedFacetResponse> {
        return this.post('/facets', {
            payload: query,
        });
    }

    startExport(payload: StartContentObjectExportRequest = {}): Promise<StartContentObjectExportResponse> {
        return this.post('/export/bulk', { payload });
    }

    listExports(): Promise<ListContentObjectExportsResponse> {
        return this.get('/export/bulk/artifacts');
    }

    deleteExport(exportId: string): Promise<DeleteContentObjectExportResponse> {
        return this.del(`/export/bulk/artifacts/${encodeURIComponent(exportId)}`);
    }

    getExportStatus(workflowId: string, runId: string): Promise<ContentObjectExportStatusResponse> {
        return this.get(`/export/bulk/${encodeURIComponent(workflowId)}/${encodeURIComponent(runId)}`);
    }

    getExportDownloadUrl(exportId: string, role: ContentObjectExportArtifactFile['role']): Promise<GetFileUrlResponse> {
        return this.get(`/export/bulk/artifacts/${encodeURIComponent(exportId)}/${role}/download-url`);
    }

    async downloadExportFile(
        exportId: string,
        role: ContentObjectExportArtifactFile['role'],
    ): Promise<ReadableStream<Uint8Array<ArrayBuffer>>> {
        const { url } = await this.getExportDownloadUrl(exportId, role);
        const res = await fetchSignedUrl(url, {
            method: 'GET',
        }).then((res: Response) => {
            if (!res.ok) {
                throw new Error(`Failed to download export file: ${res.status} ${res.statusText}`);
            }
            return res;
        });

        if (!res.body) {
            throw new Error('No response body received when downloading export file');
        }
        return res.body as ReadableStream<Uint8Array<ArrayBuffer>>;
    }

    exportToBucketViaBulk(
        payload: ZenoBulkContentObjectExportRequest,
        timeoutMs: number | false | null = false,
    ): Promise<ContentObjectExportResult> {
        return this.zenoBulkPost('/export', payload, timeoutMs);
    }

    planContentObjectExportViaBulk(
        payload: ZenoBulkContentObjectExportPlanRequest,
        timeoutMs: number | false | null = false,
    ): Promise<ZenoBulkContentObjectExportPlanResponse> {
        return this.zenoBulkPost('/export/plan', payload, timeoutMs);
    }

    exportContentObjectShardViaBulk(
        payload: ZenoBulkContentObjectExportShardRequest,
        timeoutMs: number | false | null = false,
    ): Promise<ZenoBulkContentObjectExportShardResult> {
        return this.zenoBulkPost('/export/shard', payload, timeoutMs);
    }

    splitContentObjectExportShardViaBulk(
        payload: ZenoBulkContentObjectExportSplitShardRequest,
        timeoutMs: number | false | null = false,
    ): Promise<ZenoBulkContentObjectExportSplitShardResponse> {
        return this.zenoBulkPost('/export/shard/split', payload, timeoutMs);
    }

    composeContentObjectExportViaBulk(
        payload: ZenoBulkContentObjectExportComposeRequest,
        timeoutMs: number | false | null = false,
    ): Promise<ContentObjectExportResult> {
        return this.zenoBulkPost('/export/compose', payload, timeoutMs);
    }

    private zenoBulkPost<T>(path: string, body: object, timeoutMs?: number | false | null): Promise<T> {
        return this.client.post(zenoBulkBaseUrl(this.client.baseUrl) + path, { payload: body, timeoutMs });
    }

    listFolders(_path: string = '/') {
        throw new Error('Not implemented yet');
    }

    /** Find object based on query */
    find(payload: FindPayload & { select?: undefined }): Promise<ContentObject[]>;
    find(payload: FindPayload & { select: `+${string}` }): Promise<ContentObject[]>;
    find(payload: FindPayload & { select: string }): Promise<ProjectedContentObjectApiResponse[]>;
    find(payload: FindPayload): Promise<ContentObject[] | ProjectedContentObjectApiResponse[]>;
    find(payload: FindPayload): Promise<ContentObject[] | ProjectedContentObjectApiResponse[]> {
        return this.post('/find', {
            payload,
        });
    }

    /** Count number of objects matching this query */
    count(payload: FindPayload): Promise<{ count: number }> {
        return this.post('/count', {
            payload,
        });
    }

    /** Search object — different from find because allow full text search */
    search(payload: ComplexSearchPayload & { select?: undefined }): Promise<FullObjectSearchResponse>;
    search(payload: ComplexSearchPayload): Promise<ObjectSearchResponse>;
    search(payload: ComplexSearchPayload): Promise<ObjectSearchResponse> {
        return this.post('/search', {
            payload,
        });
    }

    retrieve(id: string): Promise<ContentObject>;
    retrieve(id: string, select: `+${string}` | undefined): Promise<ContentObject>;
    retrieve(id: string, select: string): Promise<ProjectedContentObjectApiResponse>;
    retrieve(id: string, select?: string): Promise<ContentObject | ProjectedContentObjectApiResponse> {
        return this.get(`/${id}`, {
            query: {
                select,
            },
        });
    }

    getObjectText(id: string): Promise<ContentObjectTextResponse> {
        return this.get(`/${id}/text`);
    }

    /**
     * Store the extracted text of an object as a text artifact.
     *
     * Pass the content etag the text was extracted from so the server records it as the
     * object `text_etag`, allowing extraction to be skipped while the content is unchanged.
     */
    setObjectText(id: string, payload: SetObjectTextPayload): Promise<ContentObjectTextResponse> {
        return this.put(`/${id}/text`, {
            payload,
        });
    }

    /**
     * Rank the blocks of text of the given documents for a query. Blocks name their page and are cited by
     * `object_id` and `block_id`; see {@link resolveCitations}. Documents with no text layout are listed in
     * `unavailable`.
     */
    searchEvidence(payload: SearchEvidencePayload): Promise<SearchEvidenceResponse> {
        return this.post('/evidence/search', { payload });
    }

    /**
     * Resolve citations of one document (block IDs, quotes or both) to pages and regions on the PDF the viewer
     * shows. Access is checked on every call.
     */
    resolveCitations(id: string, payload: ResolveCitationsPayload): Promise<ResolveCitationsResponse> {
        return this.post(`/${encodeURIComponent(id)}/citations/resolve`, { payload });
    }

    importDriveText(id: string): Promise<ContentObjectTextResponse> {
        return this.post(`/${encodeURIComponent(id)}/import-drive-text`);
    }

    async upload(source: StreamSource | File) {
        const request = {
            id: source instanceof StreamSource ? source.id : undefined,
            name: source.name,
            mime_type: getUploadMimeTypeHint(source.type),
        };
        // A signed URL for the object's content file, or an upload session for a long stream.
        const { id, mime_type, etag } = await uploadContent(this.client.files, source, request, () =>
            this.getUploadUrl(request),
        );
        return {
            source: id,
            name: source.name,
            type: mime_type,
            etag,
        };
    }

    async create(
        payload: ContentObjectWritePayload,
        options?: {
            collection_id?: string;
            processing_priority?: ContentObjectProcessingPriority;
            onIndexingStatus?: (status: 'degraded' | 'failed') => void;
        },
    ): Promise<ContentObject> {
        const { content, ...payloadWithoutContent } = payload;
        // One key per call, reused by every retry of the POST below.
        const createPayload: CreateContentObjectPayload = withIdempotencyKey(this.client, {
            ...payloadWithoutContent,
        });
        if (content instanceof StreamSource || content instanceof File) {
            createPayload.content = await this.upload(content);
        } else {
            createPayload.content = content;
        }

        const headers: Record<string, string> = {};
        if (options?.processing_priority) {
            headers[ContentObjectApiHeaders.PROCESSING_PRIORITY] = options.processing_priority;
        }
        if (options?.collection_id) {
            headers[ContentObjectApiHeaders.COLLECTION_ID] = options.collection_id;
        }

        return await this.post('/', {
            payload: createPayload,
            headers: headers,
            reader: indexingStatusReader(options?.onIndexingStatus),
        });
    }

    /**
     * Create an object which holds a reference to an external blob (i.e. not in the project bucket)
     * The uri should starts either with gs:// or s3://. Not other protocols are supported yet.
     * For the s3 blobs you must use a hash with the blob #region. Ex: s3://bucket/path/to/file#us-east-1
     * @param uri
     * @param payload
     * @param options
     * @returns
     */
    async createFromExternalSource(
        uri: string,
        payload: CreateContentObjectPayload = {},
        options?: {
            collection_id?: string;
            processing_priority?: ContentObjectProcessingPriority;
        },
    ): Promise<ContentObject> {
        const metadata = await this.client.files.getMetadata(uri);
        const createPayload: CreateContentObjectPayload = withIdempotencyKey(this.client, {
            ...payload,
            content: {
                source: uri,
                name: metadata.name,
                type: metadata.contentType,
                etag: metadata.etag,
            },
        });

        const headers: Record<string, string> = {};
        if (options?.processing_priority) {
            headers[ContentObjectApiHeaders.PROCESSING_PRIORITY] = options.processing_priority;
        }
        if (options?.collection_id) {
            headers[ContentObjectApiHeaders.COLLECTION_ID] = options.collection_id;
        }

        return await this.post('/', {
            payload: createPayload,
            headers: headers,
        });
    }

    /**
     * Updates an existing object or creates a new revision
     * Handles file uploads similar to the create method
     *
     * @param id The ID of the object to update
     * @param payload The changes to apply
     * @param options Additional options
     * @param options.createRevision Whether to create a new revision instead of updating in place
     * @param options.revisionLabel Optional label for the revision (e.g., "v1.2")
     * @param options.suppressWorkflows Deprecated. Events are always emitted; this suppresses the Temporal-backed delivery targets (workflow, agent, and process) — webhook deliveries still fire.
     * @returns The updated object or newly created revision
     */
    async update(
        id: string,
        payload: ContentObjectUpdateWritePayload,
        options?: {
            createRevision?: boolean;
            revisionLabel?: string;
            processing_priority?: ContentObjectProcessingPriority;
            /** @deprecated Events are now always emitted. This suppresses the Temporal-backed delivery targets (workflow, agent, and process) — webhook deliveries still fire. */
            suppressWorkflows?: boolean;
            /** If provided, the server will reject the update with 412 if the document's content etag no longer matches. */
            ifMatch?: string;
            onIndexingStatus?: (status: 'degraded' | 'failed') => void;
        },
    ): Promise<ContentObject> {
        const { content, ...payloadWithoutContent } = payload;
        const updatePayload: UpdateContentObjectPayload = {
            ...payloadWithoutContent,
        };

        // Handle file upload if content is provided as File or StreamSource
        if (content instanceof StreamSource || content instanceof File) {
            updatePayload.content = await this.upload(content);
        } else {
            updatePayload.content = content;
        }

        const headers: Record<string, string> = {};
        if (options?.ifMatch) {
            headers['if-match'] = options.ifMatch;
        }
        if (options?.processing_priority) {
            headers[ContentObjectApiHeaders.PROCESSING_PRIORITY] = options.processing_priority;
        }
        if (options?.createRevision) {
            headers[ContentObjectApiHeaders.CREATE_REVISION] = 'true';
        }
        if (options?.suppressWorkflows) {
            headers[ContentObjectApiHeaders.SUPPRESS_WORKFLOWS] = 'true';
        }

        return this.put(`/${id}`, {
            payload: updatePayload,
            // The existing query contract preserves Unicode labels; HTTP headers only accept ByteString values.
            query:
                options?.createRevision && options.revisionLabel
                    ? { revision_label: options.revisionLabel }
                    : undefined,
            headers,
            reader: indexingStatusReader(options?.onIndexingStatus),
        });
    }

    /**
     * Retrieves all revisions of a content object
     *
     * @param id The ID of any revision in the object's history
     * @returns Array of all revisions sharing the same root
     */
    getRevisions(id: string): Promise<ContentObjectItem[]> {
        return this.get(`/${id}/revisions`);
    }

    /**
     * Retrieves all collections that contain a specific object
     *
     * @param id The ID of the object
     * @returns Array of collections containing this object (both static and dynamic)
     */
    getCollections(id: string): Promise<Collection[]> {
        return this.get(`/${id}/collections`);
    }

    delete(id: string): Promise<DeleteContentObjectResult>;
    delete(ids: string[]): Promise<BulkObjectDeleteResult>;
    delete(idOrIds: string | string[]): Promise<DeleteContentObjectResult | BulkObjectDeleteResult> {
        if (Array.isArray(idOrIds)) {
            return this.client.runOperation({
                name: 'delete',
                ids: idOrIds,
                params: {},
            }) as Promise<BulkObjectDeleteResult>;
        }
        return this.del(`/${idOrIds}`);
    }

    bulkUpdate(
        updates: Record<string, Record<string, unknown>>,
        options?: BulkObjectUpdateOptions,
    ): Promise<BulkObjectUpdateResult> {
        const ids = Object.keys(updates);
        return this.client.runOperation({
            name: 'update',
            ids,
            params: options ? { updates, ...options } : updates,
        }) as Promise<BulkObjectUpdateResult>;
    }

    bulkCreate(
        objects: CreateContentObjectPayload[],
        options?: BulkObjectCreateOptions,
    ): Promise<BulkObjectCreateResult> {
        return this.client.runOperation({
            name: 'create',
            ids: [],
            // `CreateContentObjectPayload` keeps the known metadata interfaces assignable, so it is wider than the
            // wire type the bulk payload names; the server checks each object against the single-create contract.
            params: { objects, ...options } as BulkOperationPayload['params'],
        }) as Promise<BulkObjectCreateResult>;
    }

    listWorkflowRuns(documentId: string): Promise<ListWorkflowRunsResponse> {
        return this.get(`/${documentId}/workflow-runs`);
    }

    /**
     * The LLM and embedding cost of the intake workflows that processed a content object, per run and in total.
     * Requires read access to the object and a billing read permission.
     */
    getIntakeCost(documentId: string, query?: ObjectIntakeCostQuery): Promise<ObjectIntakeCostResponse> {
        return this.get(`/${documentId}/intake-cost`, { query });
    }

    listRenditions(documentId: string): Promise<ContentObjectItem[]> {
        return this.get(`/${documentId}/renditions`);
    }

    getRendition(documentId: string, options: GetRenditionParams): Promise<GetRenditionResponse> {
        const query = {
            max_hw: options.max_hw,
            generate_if_missing: options.generate_if_missing,
            sign_url: options.sign_url,
            block_on_generation: options.block_on_generation,
            first_page_only: options.first_page_only,
        };

        return this.get(`/${documentId}/renditions/${options.format}`, {
            query,
        });
    }

    /**
     * Get rendition with pre-validation of content type compatibility.
     * Returns null instead of throwing if the format is not supported for the content type.
     *
     * @param documentId - The document ID
     * @param contentType - The content type of the document (e.g., 'image/png', 'text/markdown')
     * @param options - Rendition options including format
     * @returns The rendition response, or null if format is not supported for the content type
     *
     * @example
     * const rendition = await client.objects.getRenditionSafe(docId, doc.content?.type, {
     *     format: ImageRenditionFormat.jpeg,
     *     generate_if_missing: true
     * });
     * if (!rendition) {
     *     console.log('Document does not support JPEG renditions');
     * }
     */
    getRenditionSafe(
        documentId: string,
        contentType: string | undefined,
        options: GetRenditionParams,
    ): Promise<GetRenditionResponse | null> {
        if (!canGenerateRendition(contentType, options.format)) {
            return Promise.resolve(null);
        }
        return this.getRendition(documentId, options);
    }

    exportProperties(payload: ExportPropertiesPayload): Promise<ExportPropertiesResponse> {
        return this.post('/export', {
            payload,
        });
    }

    setEmbedding(id: string, type: SupportedEmbeddingTypes, payload: Embedding): Promise<SetObjectEmbeddingsResponse> {
        return this.put(`/${id}/embeddings/${type}`, {
            payload,
        });
    }
}
