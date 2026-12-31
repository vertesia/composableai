// Runtime schemas for the content API domain.

import { JSONObjectSchema } from '@llumiverse/common/schemas';
import { z } from 'zod';
import type { CollectionStatus } from '../store/collections.js';
import { ContentObjectStatus } from '../store/store.js';
import { ContentObjectTypeRefSchema } from './app-lifecycle.js';
import { StringArrayMapSchema } from './dashboard.js';
import { ComputedFacetResponseSchema, FacetSpecSchema, SortOptionSchema } from './interaction.js';
import {
    conditional,
    MONGO_FACETS_DESCRIPTION,
    MONGO_FIELD_PATH,
    mongoFacetsRule,
    mongoFilterDescription,
    mongoFilterKeysRule,
    nullableStringSchema,
    OPTIONAL_OBJECT_ID_PATTERN,
    PageCountSchema,
    SEARCH_FACETS_DESCRIPTION,
    searchFacetsRule,
} from './schema-primitives.js';
import { ColumnLayoutSchema, ContentObjectTypeSchema, EmbeddingTypeEnabledMapSchema } from './store.js';

/**
 * A MongoDB ObjectId: 24 hexadecimal characters. The server converts these identifiers with `new ObjectId()`, which
 * refuses every other spelling.
 */
const OBJECT_ID_PATTERN = /^[0-9a-fA-F]{24}$/;

export const scoreAggregationTypesSchema = z.enum(['rrf', 'rsf', 'smart']).meta({ id: 'scoreAggregationTypes' });

export const dynamicScalingTypesSchema = z.enum(['off', 'on']).meta({ id: 'dynamicScalingTypes' });

export const ContentObjectProcessingPrioritySchema = z
    .enum(['normal', 'low'])
    .meta({ id: 'ContentObjectProcessingPriority' });

export const CostExportCsvResponseSchema = z.string().meta({ id: 'CostExportCsvResponse' });

export const ExtractionNormalizationSchema = z
    .strictObject({
        path: z.string().meta({ description: 'Property path of the value, such as `parties[0].name`.' }),
        rule: z.string().meta({
            description:
                'What was rewritten: `enum` (case, separators or accents matched an allowed value), `type` (a number, boolean or string given in another JSON type), `format` (a date or date-time rewritten to its ISO form), `pattern` (the one substring matching the pattern was kept), `wrap` (a single value wrapped in an array) or `unknown_property` (a property the schema does not allow was dropped). New rules may be added.',
        }),
    })
    .meta({
        id: 'ExtractionNormalization',
        description: 'A deterministic rewrite applied to an extracted value so that it conforms to the schema.',
    });

export const ExtractionValidationErrorSchema = z
    .strictObject({
        path: z.string().meta({ description: 'Property path of the value, such as `parties[0].name`.' }),
        error: z.string().meta({ description: 'Why the value did not conform to the schema.' }),
    })
    .meta({
        id: 'ExtractionValidationError',
        description: 'An extracted value that did not conform to the schema and was not stored.',
    });

export const ExtractionRepairSchema = z
    .strictObject({
        fields: z.array(z.string()).meta({ description: 'Top-level properties the repair call was asked for.' }),
        filled: z.array(z.string()).meta({ description: 'Properties the repair call filled with a valid value.' }),
        failed: z
            .boolean()
            .meta({ description: 'True when the repair call itself failed; the first extraction was kept.' })
            .optional(),
    })
    .meta({
        id: 'ExtractionRepair',
        description:
            'The one extra extraction call made when the first result had invalid values, or left empty a property whose description says how to derive it from properties that were filled.',
    });

export const ExtractionReportSchema = z
    .strictObject({
        normalized: z.array(ExtractionNormalizationSchema).optional(),
        cleared: z
            .array(ExtractionValidationErrorSchema)
            .meta({ description: 'Values that still did not conform after the repair call, and were not stored.' })
            .optional(),
        repair: ExtractionRepairSchema.optional(),
    })
    .meta({
        id: 'ExtractionReport',
        description:
            'How property extraction checked the model output against the content type schema. Present only when something was rewritten, repaired or dropped.',
    });

export const GenerationRunMetadataSchema = z
    .strictObject({
        id: z.string(),
        date: z.string(),
        model: z.string(),
        target: z.string().optional(),
        extraction_fingerprint: z
            .string()
            .meta({
                description:
                    'Fingerprint of the inputs used by property extraction (content etag, type + its object schema, source, instructions, interaction). Lets a later run skip re-extraction when nothing changed.',
            })
            .optional(),
        extraction_report: ExtractionReportSchema.optional(),
    })
    .meta({ id: 'GenerationRunMetadata' });

export const ContentObjectUserPermissionsSchema = z
    .strictObject({
        can_write: z.boolean(),
        can_delete: z.boolean(),
    })
    .meta({
        id: 'ContentObjectUserPermissions',
        description:
            "Computed per-request permissions for the current user on a content object. Not stored in the database — computed on the fly by the API from the object's security field.",
    });

export const RevisionInfoSchema = z
    .strictObject({
        parent: z.string().meta({ description: 'Direct parent revision id (omit on the first revision)' }).optional(),
        root: z.string().meta({ description: 'The root revision id (omit on the first revision)' }),
        head: z.boolean().meta({ description: 'True if this revision is the head revision' }),
        label: z.string().meta({ description: 'Human‑friendly tag or state ("v1.2", "approved")' }).optional(),
    })
    .meta({ id: 'RevisionInfo' });

export const ContentSourceSchema = z
    .strictObject({
        source: z.string().optional(),
        type: z.string().optional(),
        name: z.string().optional(),
        etag: z.string().optional(),
        sha256: z
            .string()
            .regex(/^[0-9a-f]{64}$/)
            .meta({
                description:
                    'Lowercase hex SHA-256 of the content bytes, as computed by the uploader. Unlike `etag`, it does not depend on how the storage provider stores the file: an S3 object encrypted with a KMS key, or uploaded in parts, has an etag that is not a hash of its bytes. Omitted when the uploader did not compute it.',
            })
            .optional(),
    })
    .meta({ id: 'ContentSource' });

export const ContentObjectStatusSchema = z.enum(ContentObjectStatus).meta({ id: 'ContentObjectStatus' });

export const InheritedPropertyMetadataSchema = z
    .strictObject({
        name: z.string().min(1).meta({ description: 'The property name that was inherited' }),
        collection: z.string().min(1).meta({ description: 'The collection ID that provided this property' }),
    })
    .meta({ id: 'InheritedPropertyMetadata', description: 'Metadata about a single inherited property.' });

export const TranscriptSegmentSchema = z
    .strictObject({
        start: z.number(),
        text: z.string(),
        speaker: z.number().optional(),
        end: z.number().optional(),
        confidence: z.number().optional(),
        language: z.string().optional(),
    })
    .meta({ id: 'TranscriptSegment' });

export const EmbeddingSchema = z
    .strictObject({
        model: z.string(),
        values: z.array(z.number()),
        etag: z.string().optional(),
    })
    .meta({ id: 'Embedding' });

export const CollectionSecuritySettingsResponseSchema = z
    .strictObject({
        id: z.string(),
        security: StringArrayMapSchema,
    })
    .meta({ id: 'CollectionSecuritySettingsResponse' });

/**
 * A principal on a collection ACL: `project:*`, or a user, group, role or API key by ObjectId. The server matches the
 * kind without regard to case, which the pattern spells out letter by letter.
 */
const COLLECTION_ACL_PRINCIPAL_PATTERN =
    /^(?:project:\*|(?:[uU][sS][eE][rR]|[gG][rR][oO][uU][pP]|[rR][oO][lL][eE]|[aA][pP][iI][kK][eE][yY]):[0-9a-fA-F]{24})$/;

export const CollectionPermissionsPayloadSchema = z
    .partialRecord(
        z.enum(['content:read', 'content:write', 'content:delete']),
        z.array(z.string().regex(COLLECTION_ACL_PRINCIPAL_PATTERN)),
    )
    .meta({
        id: 'CollectionPermissionsPayload',
        description:
            'The collection ACL: for each of `content:read`, `content:write` and `content:delete`, the principals ' +
            'granted it, each `project:*`, `user:<id>`, `group:<id>`, `role:<id>` or `apikey:<id>`. An API key also ' +
            'stands for the agents that act for it, and not for a project token that was exchanged from it.',
    });

export const CollectionMembersUpdateResultSchema = z
    .strictObject({
        id: z.string(),
    })
    .meta({ id: 'CollectionMembersUpdateResult' });

export const CollectionMembersUpdatePayloadSchema = z
    .strictObject({
        action: z.enum(['add', 'delete']),
        members: z
            .array(z.string().regex(OBJECT_ID_PATTERN))
            .min(1)
            .meta({ description: 'IDs of the content objects to add or remove, as 24 hexadecimal characters.' }),
    })
    .meta({ id: 'CollectionMembersUpdatePayload' });

export const CollectionChildrenUpdateResultSchema = z
    .strictObject({
        count: z.number(),
    })
    .meta({ id: 'CollectionChildrenUpdateResult' });

export const CollectionChildrenUpdatePayloadSchema = z
    .strictObject({
        action: z.enum(['add', 'delete']),
        children: z
            .array(z.string().regex(OBJECT_ID_PATTERN))
            .min(1)
            .meta({ description: 'IDs of the child collections to add or remove, as 24 hexadecimal characters.' }),
    })
    .meta({ id: 'CollectionChildrenUpdatePayload' });

export const StartContentObjectExportResponseSchema = z
    .strictObject({
        workflow_id: z.string(),
        run_id: z.string(),
        export_id: z.string(),
    })
    .meta({ id: 'StartContentObjectExportResponse' });

export const ExportContentObjectsIncludeOptionsSchema = z
    .strictObject({
        embeddings: z
            .boolean()
            .meta({ description: 'Include stored embeddings. Disabled by default for generic object exports.' })
            .optional(),
        content: z.boolean().meta({ description: 'Include content source metadata. Enabled by default.' }).optional(),
        status: z.boolean().meta({ description: 'Include object lifecycle status. Enabled by default.' }).optional(),
        properties: z.boolean().meta({ description: 'Include object properties. Enabled by default.' }).optional(),
        metadata: z
            .boolean()
            .meta({
                description: 'Include technical object metadata. Disabled by default because metadata may be large.',
            })
            .optional(),
        revision: z.boolean().meta({ description: 'Include object revision details. Enabled by default.' }).optional(),
    })
    .meta({
        id: 'ExportContentObjectsIncludeOptions',
        description: 'Optional object context to include in content object export rows.',
    });

export const ExportContentObjectsFilterSchema = z
    .strictObject({
        types: z
            .array(
                // `Document`, a stored type's ObjectId, or an in-code type id, which always carries a namespace
                // prefix such as `sys:` or `app:`.
                z.string().regex(/^(?:Document|[0-9a-fA-F]{24})$|:/),
            )
            .meta({
                description:
                    'Content types to export: `Document` for untyped objects, a stored type ID (24 hexadecimal ' +
                    'characters), or an in-code type ID such as `sys:Document`.',
            })
            .optional(),
        created_from: z.string().optional(),
        created_to: z.string().optional(),
        updated_from: z.string().optional(),
        updated_to: z.string().optional(),
    })
    .meta({
        id: 'ExportContentObjectsFilter',
        description:
            'Bounded filters supported by the bulk content object export API. The date bounds are ISO date-times or ' +
            '`YYYY-MM-DD` dates.',
    });

export const SupportedEmbeddingTypesSchema = z
    .enum(['text', 'image', 'properties'])
    .meta({ id: 'SupportedEmbeddingTypes' });

export const SetObjectEmbeddingsResponseSchema = z
    .strictObject({
        type: EmbeddingSchema.optional(),
    })
    .meta({ id: 'SetObjectEmbeddingsResponse' });

export const ContentObjectApiRevisionSchema = z
    .strictObject({
        parent: z.string().optional(),
        root: z.string(),
        head: z.boolean(),
        label: z.string().optional(),
    })
    .meta({ id: 'ContentObjectApiRevision' });

export const Record_SearchTypes_numberSchema = z
    .object({})
    .catchall(z.number())
    .meta({ id: 'Record_SearchTypes_number' });

export const EmbeddingSearchConfigSchema = EmbeddingTypeEnabledMapSchema.meta({ id: 'EmbeddingSearchConfig' });

export const CollectionStatusSchema = z
    .enum(['active', 'archived'])
    .meta({ id: 'CollectionStatus' }) as z.ZodType<CollectionStatus>;

export const CollectionPropagationResponseSchema = z
    .strictObject({
        id: z.string(),
        message: z.string(),
        security: StringArrayMapSchema.optional(),
        shared_properties: z.array(z.string()).optional(),
    })
    .meta({ id: 'CollectionPropagationResponse' });

export const ContentObjectTypeArraySchema = z.array(ContentObjectTypeSchema).meta({ id: 'ContentObjectTypeArray' });

export const ContentObjectExportArtifactFileSchema = z
    .strictObject({
        role: z.enum(['data', 'manifest']),
        path: z.string(),
        filename: z.string(),
        content_type: z.string(),
        bytes: z.number(),
    })
    .meta({ id: 'ContentObjectExportArtifactFile' });

export const ContentObjectTextResponseSchema = z
    .strictObject({
        text: z.string().optional(),
    })
    .meta({ id: 'ContentObjectTextResponse' });

export const SetObjectTextPayloadSchema = z
    .strictObject({
        text: z.string().meta({ description: 'The extracted text to store for the object.' }),
        expected_content_etag: z
            .string()
            .optional()
            .meta({ description: 'Reject stale text when the current content etag differs.' }),
        etag: z
            .string()
            .meta({
                description:
                    'The etag of the content the text was extracted from. When provided, the server records it as the object text_etag so extraction can be skipped while the content is unchanged.',
            })
            .optional(),
    })
    .meta({
        id: 'SetObjectTextPayload',
        description: 'Payload for storing the extracted text of a content object as a text artifact.',
    });

export const GetRenditionResponseSchema = z
    .strictObject({
        status: z.enum(['found', 'generating', 'failed']),
        renditions: z.array(z.string()).optional(),
        workflow_run_id: z.string().optional(),
    })
    .meta({ id: 'GetRenditionResponse' });

export const ContentObjectExportResultSchema = z
    .strictObject({
        status: z.literal('completed'),
        path: z.string(),
        filename: z.string(),
        content_type: z.string(),
        manifest_path: z.string().optional(),
        manifest_filename: z.string().optional(),
        manifest_content_type: z.string().optional(),
        manifest_bytes: z.number().optional(),
        records: z.number(),
        bytes: z.number(),
        started_at: z.string(),
        completed_at: z.string(),
        duration_ms: z.number(),
    })
    .meta({ id: 'ContentObjectExportResult' });

export const ContentObjectExportProgressSchema = z
    .strictObject({
        status: z.enum(['queued', 'planning', 'exporting', 'composing', 'completed', 'failed']),
        records: z.number(),
        bytes: z.number(),
        path: z.string().optional(),
        filename: z.string().optional(),
        completed_shards: z.number().optional(),
        total_shards: z.number().optional(),
        started_at: z.string().optional(),
        completed_at: z.string().optional(),
        error: z.string().optional(),
    })
    .meta({ id: 'ContentObjectExportProgress' });

export const ExportPropertiesResponseSchema = z
    .strictObject({
        type: z.string(),
        name: z.string(),
        data: z.string(),
    })
    .meta({ id: 'ExportPropertiesResponse' });

export const DeleteContentObjectResultSchema = z
    .strictObject({
        id: z.string(),
        count: z.number(),
    })
    .meta({ id: 'DeleteContentObjectResult' });

export const DeleteContentObjectExportResponseSchema = z
    .strictObject({
        success: z.boolean(),
        export_id: z.string(),
        path: z.string(),
    })
    .meta({ id: 'DeleteContentObjectExportResponse' });

export const EmbeddingMapSchema = z.object({}).catchall(EmbeddingSchema).meta({ id: 'EmbeddingMap' });

/**
 * Everything a collection write accepts beyond its identity. Shared so the update payload below is
 * the create payload with `name` and `dynamic` relaxed, and cannot drift from it.
 *
 * Spread rather than `.partial()`: Zod clones a schema's registry metadata, so a derived component
 * keeps emitting under the base's `id` and collides with it in the published document.
 */
const collectionPayloadFields = {
    description: z.string().meta({ description: 'Description of the collection and its purpose' }).optional(),
    skip_head_sync: z
        .boolean()
        .meta({
            description: 'When true the collection does not track and sync member HEAD revisions. Defaults to false.',
        })
        .optional(),
    tags: z.array(z.string()).meta({ description: 'Categorization tags for the collection' }).optional(),
    type: nullableStringSchema
        .meta({ description: 'Default content type ID for documents in the collection' })
        .optional(),
    query: z
        .looseObject({})
        .meta({ description: 'MongoDB query that determines membership of a dynamic collection' })
        .optional(),
    properties: z.looseObject({}).meta({ description: 'Metadata properties attached to the collection' }).optional(),
    parent: nullableStringSchema.meta({ description: 'Parent collection ID when the collection is nested' }).optional(),
    table_layout: z
        .array(ColumnLayoutSchema)
        .nullable()
        .meta({
            anyOf: undefined,
            type: ['array', 'null'],
            items: { $ref: 'ColumnLayout' },
            description: 'Column layout used when listing collection members',
        })
        .optional(),
    allowed_types: z
        .array(z.string())
        .meta({ description: 'Content type IDs allowed to be added to the collection' })
        .optional(),
    updated_by: z.string().meta({ description: 'Identity recorded as the updater of the collection' }).optional(),
    shared_properties: z
        .array(z.string())
        .meta({ description: 'Names of collection properties whose values are propagated to member documents' })
        .optional(),
    sensitivity: z.number().meta({ description: 'BLP sensitivity level for member documents' }).optional(),
    compartments: z.array(z.string()).meta({ description: 'Compartments for member documents' }).optional(),
    shared_root: z
        .boolean()
        .meta({
            description:
                'Explicitly share this collection as a root of the project shared space (listable/readable by non-members via matching shared-content ABAC rules). This is the explicit API share flag — the sync never sets it.',
        })
        .optional(),
};

export const CreateCollectionPayloadSchema = z
    .strictObject({
        ...collectionPayloadFields,
        name: z.string().min(1).meta({ description: 'Name of the collection' }),
        dynamic: z.boolean().meta({
            description: 'When true, membership is determined by `query`; when false, members are added explicitly',
        }),
    })
    .meta({
        id: 'CreateCollectionPayload',
        description: mongoFilterDescription('query'),
        ...mongoFilterKeysRule('query'),
    });

/**
 * `PUT /collections/:id` applies whatever fields the body carries. It is not the create payload:
 * naming that one demanded `name` and `dynamic` on every edit, so changing a single property — which
 * is what the UI and the ABAC tests do — was rejected.
 */
export const UpdateCollectionPayloadSchema = z
    .strictObject({
        ...collectionPayloadFields,
        name: z.string().min(1).meta({ description: 'Name of the collection' }).optional(),
        dynamic: z
            .boolean()
            .meta({
                description: 'When true, membership is determined by `query`; when false, members are added explicitly',
            })
            .optional(),
    })
    .meta({
        id: 'UpdateCollectionPayload',
        description: `Fields to change on a collection. All optional. ${mongoFilterDescription('query')}`,
        ...mongoFilterKeysRule('query'),
    });

export const FindPayloadSchema = z
    .strictObject({
        query: z.looseObject({}),
        offset: z.number().optional(),
        limit: z.number().optional(),
        select: z.string().optional(),
        all_revisions: z.boolean().optional(),
        from_root: z.string().optional(),
    })
    .meta({ id: 'FindPayload', description: mongoFilterDescription('query'), ...mongoFilterKeysRule('query') });

export const TranscriptSchema = z
    .strictObject({
        text: z.string().optional(),
        segments: z.array(TranscriptSegmentSchema).optional(),
        etag: z.string().optional(),
    })
    .meta({ id: 'Transcript' });

export const ContentEmbeddingMapSchema = z
    .strictObject({
        text: EmbeddingSchema.optional(),
        image: EmbeddingSchema.optional(),
        properties: EmbeddingSchema.optional(),
    })
    .meta({ id: 'ContentEmbeddingMap' });

export const StartContentObjectExportRequestSchema = z
    .strictObject({
        embedding_types: z
            .array(SupportedEmbeddingTypesSchema)
            .meta({
                description:
                    'Embedding types to export when include.embeddings is true. Defaults to all supported embedding types.',
            })
            .optional(),
        filter: ExportContentObjectsFilterSchema.meta({
            description:
                "Explicit export filters. This intentionally does not accept the search API's full Mongo/search DSL.",
        }).optional(),
        all_revisions: z
            .boolean()
            .meta({ description: 'Include all revisions. Defaults to false, exporting only head revisions.' })
            .optional(),
        include: ExportContentObjectsIncludeOptionsSchema.meta({
            description: 'Optional object context selectors.',
        }).optional(),
        compression: z.boolean().meta({ description: 'Compress the export with gzip. Defaults to true.' }).optional(),
    })
    .meta({ id: 'StartContentObjectExportRequest' });

export const VectorSearchQuerySchema = z
    .strictObject({
        objectId: z.string().optional(),
        values: z.array(z.number()).optional(),
        text: z.string().optional(),
        image: z.string().optional(),
        config: EmbeddingSearchConfigSchema.optional(),
    })
    .meta({ id: 'VectorSearchQuery' });

export const ComplexCollectionSearchQuerySchema = z
    .strictObject({
        // The server ignores an empty or null parent and converts any other value with `new ObjectId()`.
        parent: z
            .string()
            .regex(OPTIONAL_OBJECT_ID_PATTERN)
            .nullable()
            .meta({
                anyOf: undefined,
                type: ['string', 'null'],
                pattern: OPTIONAL_OBJECT_ID_PATTERN.source,
                description:
                    'Restrict the search to the children of this collection ID (24 hexadecimal characters). Empty ' +
                    'or null searches every collection; a child search takes the parent from its path instead.',
            })
            .optional(),
        dynamic: z.boolean().optional(),
        status: CollectionStatusSchema.optional(),
        limit: PageCountSchema.optional(),
        offset: PageCountSchema.optional(),
        name: z.string().optional(),
        type: z.string().optional(),
        types: z.array(z.string()).optional(),
        match: z.looseObject({}).optional(),
    })
    .meta({
        id: 'ComplexCollectionSearchQuery',
        description: mongoFilterDescription('match'),
        ...mongoFilterKeysRule('match'),
    });

export const CollectionSchema = z
    .strictObject({
        id: z.string().meta({ description: 'Unique identifier for the object' }),
        name: z.string().meta({ description: 'Human-readable name or title' }),
        description: z.string().meta({ description: 'Optional detailed description of the object' }).optional(),
        tags: z.array(z.string()).meta({ description: 'Optional array of categorization tags' }).optional(),
        updated_by: z.string().meta({ description: 'Identifier of the user who last modified the object' }),
        created_by: z.string().meta({ description: 'Identifier of the user who created the object' }),
        created_at: z.string().meta({ description: 'ISO timestamp of when the object was created' }),
        updated_at: z.string().meta({ description: 'ISO timestamp of when the object was last updated' }),
        dynamic: z.boolean().meta({
            description:
                'A flag to indicate if the collection is dynamic or static. If the collection is dynamic, the members are determined by a query using the query field. If the collection is static, the members are explicitly defined using the members array.',
        }),
        status: CollectionStatusSchema,
        type: ContentObjectTypeRefSchema.optional(),
        skip_head_sync: z.boolean().meta({
            description:
                'A flag to indicate whether to track and sync member HEAD revisions. The default is to sync HEAD revisions for collection members (skip_head_sync: false)',
        }),
        parents: z
            .array(z.string())
            .nullable()
            .meta({
                anyOf: undefined,
                type: ['array', 'null'],
                items: { type: 'string' },
                description: 'The parent collections if any. A collection can have multiple parents.',
            })
            .optional(),
        table_layout: z
            .array(ColumnLayoutSchema)
            .meta({
                description:
                    'The table layout to use for the collection. The layout defined in the type could serve as a fallback if not defined here.',
            })
            .optional(),
        allowed_types: z.array(z.string()).meta({ description: 'The allowed types for the collection.' }).optional(),
        properties: z.looseObject({}).optional(),
        query: z.looseObject({}).optional(),
        security: StringArrayMapSchema.optional(),
        sensitivity: z
            .number()
            .meta({ description: 'BLP sensitivity level — propagated to member documents (max across collections)' })
            .optional(),
        compartments: z
            .array(z.string())
            .meta({ description: 'Compartments — propagated to member documents (union across collections)' })
            .optional(),
        shared: z
            .boolean()
            .meta({
                description:
                    'Effective shared state: true iff the collection is a member of an effectively-shared parent collection (inherited; sync-managed). Combine with shared_root for full readability.',
            })
            .optional(),
        shared_root: z
            .boolean()
            .meta({
                description:
                    'True iff the collection was explicitly shared via the API (a root of the project shared space). Never set by the sync.',
            })
            .optional(),
        shared_properties: z
            .array(z.string())
            .meta({
                description:
                    "List of property names from the collection's properties that should be shared with (injected into) member objects. These properties will be propagated to all members of this collection and merged as arrays.",
            })
            .optional(),
        user_permissions: ContentObjectUserPermissionsSchema.meta({
            description:
                "Computed per-request permissions for the current user on this collection. Not stored — computed on the fly from the collection's security field (same semantics as a content object's user_permissions).",
        }).optional(),
    })
    .meta({ id: 'Collection' });

export const ContentObjectExportArtifactSchema = z
    .strictObject({
        export_id: z.string(),
        path: z.string(),
        filename: z.string(),
        content_type: z.string(),
        bytes: z.number(),
        created_at: z.string().optional(),
        files: z.array(ContentObjectExportArtifactFileSchema).optional(),
    })
    .meta({ id: 'ContentObjectExportArtifact' });

export const ContentObjectExportStatusResponseSchema = z
    .strictObject({
        workflow_id: z.string(),
        run_id: z.string(),
        status: z.enum(['queued', 'running', 'completed', 'failed', 'canceled', 'terminated', 'timed_out', 'unknown']),
        done: z.boolean(),
        progress: ContentObjectExportProgressSchema.optional(),
        result: ContentObjectExportResultSchema.optional(),
        error: z.string().optional(),
    })
    .meta({ id: 'ContentObjectExportStatusResponse' });

export const ContentObjectIdempotencyKeySchema = z
    .string()
    .min(1)
    .max(256)
    .meta({
        description:
            'Client-chosen key, unique per intended object, that makes this request safe to retry. A repeat of ' +
            'the request with the same key, body, collection and processing priority returns the object the ' +
            'first request created instead of creating another. Reusing a key with different input is rejected ' +
            'with 409. Keys are scoped to the project and stay bound to their object for as long as it exists.',
    });

/**
 * A content source the server reads from a cloud blob store (`gs://`, `s3://` or `az://`, then a bucket and a
 * non-empty object path) or from a registered content source (`sharepoint://`, `box://`, `google-drive://`,
 * `s3-source://`, `gcp-source://` or `az-source://`, then `<source_id>/<item_id>`). The server opens the file before storing the object, and refuses any other scheme, a relative path, or a bucket with no
 * object (`gs://bucket/`).
 */
const CONTENT_SOURCE_URI_PATTERN =
    '^(?:gs|s3|az|sharepoint|box|google-drive|s3-source|gcp-source|az-source)://[^/]+/.+';

/**
 * The server opens a non-empty `content.source` as a blob URI and stores the file with its MIME type, so the source
 * must match {@link CONTENT_SOURCE_URI_PATTERN} and `content.type` is required, and not empty, alongside it. An empty
 * source is ignored. Spread into both branches of the name rule on {@link CreateContentObjectPayloadSchema} so the
 * payload keeps a single `if`/`then`/`else`.
 */
const CONTENT_TYPE_WITH_SOURCE_RULE = conditional(
    {
        required: ['content'],
        properties: { content: { required: ['source'], properties: { source: { minLength: 1 } } } },
    },
    {
        properties: {
            content: {
                required: ['type'],
                properties: {
                    type: { minLength: 1 },
                    source: { pattern: CONTENT_SOURCE_URI_PATTERN },
                },
            },
        },
    },
);

const CONTENT_SOURCE_DESCRIPTION =
    'Content source information. A non-empty `source` is a `gs://`, `s3://` or `az://` URI of the file (a bucket ' +
    'then a non-empty object path), or the `<scheme>://<source_id>/<item_id>` URI of a file in a registered content ' +
    'source (`sharepoint`, `box`, `google-drive`, `s3-source`, `gcp-source` or `az-source`), and ' +
    '`type`, its MIME type, is then required.';

const PARENT_OBJECT_ID_DESCRIPTION = 'ID of the parent object (container or folder), as 24 hexadecimal characters.';

export const CreateContentObjectPayloadSchema = z
    .strictObject({
        text: z.string().optional(),
        text_etag: z.string().optional(),
        embeddings: ContentEmbeddingMapSchema.optional(),
        parts: z.array(z.string()).optional(),
        parts_etag: z.string().optional(),
        transcript: TranscriptSchema.optional(),
        security: StringArrayMapSchema.optional(),
        sensitivity: z
            .number()
            .meta({
                description:
                    'BLP sensitivity level — set directly or inherited from collections (max across collections).',
            })
            .optional(),
        compartments: z
            .array(z.string())
            .meta({
                description: 'Compartments — set directly or inherited from collections (union across collections).',
            })
            .optional(),
        shared_root: z
            .boolean()
            .meta({
                description:
                    'Explicitly share this document as a root of the project shared space (readable by non-members via matching shared-content ABAC rules). This is the explicit API share flag — the sync never sets it.',
            })
            .optional(),
        inherited_properties: z
            .array(InheritedPropertyMetadataSchema)
            .meta({
                description:
                    'Inherited properties metadata - tracks which properties were inherited from parent collections. Used to display readonly inherited properties in the UI and enable incremental sync optimization.',
            })
            .optional(),
        parent: z.string().regex(OBJECT_ID_PATTERN).meta({ description: PARENT_OBJECT_ID_DESCRIPTION }).optional(),
        location: z.string().meta({ description: 'An optional path based location for the object' }).optional(),
        status: ContentObjectStatusSchema.meta({
            description:
                'Object status.\n- created: the object was created and is being processed\n- processing: the object is being processed\n- completed: the object was processed and is ready to use\n- failed: the object processing failed\n- archived: the object was archived and is no longer available',
        }).optional(),
        content: ContentSourceSchema.meta({
            description: CONTENT_SOURCE_DESCRIPTION,
        }).optional(),
        external_id: z
            .string()
            .meta({ description: 'External identifier for integration with other systems' })
            .optional(),
        properties: z
            .looseObject({})
            .meta({
                description:
                    'The object properties. This is a JSON object that describes the object, matching the object type schema',
            })
            .optional(),
        metadata: z.looseObject({}).meta({ description: 'Technical metadata of the object' }).optional(),
        tokens: z
            .strictObject({
                count: z.number().optional(),
                encoding: z.string().optional(),
                etag: z.string().optional(),
            })
            .meta({ description: 'Token information' })
            .optional(),
        revision: RevisionInfoSchema.meta({
            description: 'Revision information. This is used to track the history of the object.',
        }).optional(),
        is_deleted: z
            .boolean()
            .meta({
                description:
                    'Soft delete flag. When true, the object should be considered deleted but is still retained in the database for historical purposes.',
            })
            .optional(),
        is_locked: z
            .boolean()
            .meta({
                description:
                    'Soft lock flag. When true, the object should be considered read-only and modification attempts should be rejected.',
            })
            .optional(),
        score: z.number().meta({ description: 'The document score, used for ranking and sorting.' }).optional(),
        user_permissions: ContentObjectUserPermissionsSchema.meta({
            description: "Computed per-request: the current user's effective permissions on this object.",
        }).optional(),
        name: z.string().meta({ description: 'Human-readable name or title' }).optional(),
        description: z.string().meta({ description: 'Optional detailed description of the object' }).optional(),
        tags: z.array(z.string()).meta({ description: 'Optional array of categorization tags' }).optional(),
        updated_by: z.string().meta({ description: 'Identifier of the user who last modified the object' }).optional(),
        created_by: z.string().meta({ description: 'Identifier of the user who created the object' }).optional(),
        id: z.string().optional(),
        type: z.string().optional(),
        generation_run_info: GenerationRunMetadataSchema.optional(),
        idempotency_key: ContentObjectIdempotencyKeySchema.optional(),
    })
    .meta({
        id: 'CreateContentObjectPayload',
        description:
            'When creating from an uploaded file the content should be an URL to the uploaded file. `name` is ' +
            'required unless `content.name` or `content.source` is given; it then defaults to the content file name. ' +
            '`content.type`, the MIME type of the file, is required with `content.source`.',
        // The object needs a name: its own, or one derived from the content's name or source.
        ...conditional(
            {
                not: {
                    anyOf: [
                        { required: ['name'], properties: { name: { minLength: 1 } } },
                        {
                            required: ['content'],
                            properties: { content: { required: ['name'], properties: { name: { minLength: 1 } } } },
                        },
                    ],
                },
            },
            {
                required: ['content'],
                properties: { content: { required: ['source'], properties: { source: { minLength: 1 } } } },
                ...CONTENT_TYPE_WITH_SOURCE_RULE,
            },
            CONTENT_TYPE_WITH_SOURCE_RULE,
        ),
    });

export const ComputeCollectionFacetPayloadSchema = z
    .strictObject({
        facets: z.array(FacetSpecSchema),
        query: ComplexCollectionSearchQuerySchema.optional(),
    })
    .meta({ id: 'ComputeCollectionFacetPayload', description: MONGO_FACETS_DESCRIPTION, ...mongoFacetsRule });

export const UpdateContentObjectPayloadSchema = z
    .strictObject({
        text: z.string().optional(),
        text_etag: z.string().optional(),
        embeddings: ContentEmbeddingMapSchema.optional(),
        parts: z.array(z.string()).optional(),
        parts_etag: z.string().optional(),
        transcript: TranscriptSchema.optional(),
        security: StringArrayMapSchema.optional(),
        sensitivity: z
            .number()
            .meta({
                description:
                    'BLP sensitivity level — set directly or inherited from collections (max across collections).',
            })
            .optional(),
        compartments: z
            .array(z.string())
            .meta({
                description: 'Compartments — set directly or inherited from collections (union across collections).',
            })
            .optional(),
        shared_root: z
            .boolean()
            .meta({
                description:
                    'Explicitly share this document as a root of the project shared space (readable by non-members via matching shared-content ABAC rules). This is the explicit API share flag — the sync never sets it.',
            })
            .optional(),
        inherited_properties: z
            .array(InheritedPropertyMetadataSchema)
            .meta({
                description:
                    'Inherited properties metadata - tracks which properties were inherited from parent collections. Used to display readonly inherited properties in the UI and enable incremental sync optimization.',
            })
            .optional(),
        parent: z.string().regex(OBJECT_ID_PATTERN).meta({ description: PARENT_OBJECT_ID_DESCRIPTION }).optional(),
        location: z.string().meta({ description: 'An optional path based location for the object' }).optional(),
        status: ContentObjectStatusSchema.meta({
            description:
                'Object status.\n- created: the object was created and is being processed\n- processing: the object is being processed\n- completed: the object was processed and is ready to use\n- failed: the object processing failed\n- archived: the object was archived and is no longer available',
        }).optional(),
        content: ContentSourceSchema.meta({
            description: CONTENT_SOURCE_DESCRIPTION,
        }).optional(),
        external_id: z
            .string()
            .meta({ description: 'External identifier for integration with other systems' })
            .optional(),
        properties: z
            .looseObject({})
            .meta({
                description:
                    'The object properties. This is a JSON object that describes the object, matching the object type schema',
            })
            .optional(),
        metadata: z.looseObject({}).meta({ description: 'Technical metadata of the object' }).optional(),
        tokens: z
            .strictObject({
                count: z.number().optional(),
                encoding: z.string().optional(),
                etag: z.string().optional(),
            })
            .meta({ description: 'Token information' })
            .optional(),
        revision: RevisionInfoSchema.meta({
            description: 'Revision information. This is used to track the history of the object.',
        }).optional(),
        is_deleted: z
            .boolean()
            .meta({
                description:
                    'Soft delete flag. When true, the object should be considered deleted but is still retained in the database for historical purposes.',
            })
            .optional(),
        is_locked: z
            .boolean()
            .meta({
                description:
                    'Soft lock flag. When true, the object should be considered read-only and modification attempts should be rejected.',
            })
            .optional(),
        score: z.number().meta({ description: 'The document score, used for ranking and sorting.' }).optional(),
        user_permissions: ContentObjectUserPermissionsSchema.meta({
            description: "Computed per-request: the current user's effective permissions on this object.",
        }).optional(),
        name: z.string().meta({ description: 'Human-readable name or title' }).optional(),
        description: z.string().meta({ description: 'Optional detailed description of the object' }).optional(),
        tags: z.array(z.string()).meta({ description: 'Optional array of categorization tags' }).optional(),
        updated_by: z.string().meta({ description: 'Identifier of the user who last modified the object' }).optional(),
        created_by: z.string().meta({ description: 'Identifier of the user who created the object' }).optional(),
        id: z.string().optional(),
        type: z.string().optional(),
        generation_run_info: GenerationRunMetadataSchema.optional(),
    })
    .meta({
        id: 'UpdateContentObjectPayload',
        description:
            'When creating from an uploaded file the content should be an URL to the uploaded file. ' +
            '`content.type`, the MIME type of the file, is required with a non-empty `content.source`.',
        ...CONTENT_TYPE_WITH_SOURCE_RULE,
    });

export const ContentObjectApiTypeRefSchema = ContentObjectTypeRefSchema.meta({ id: 'ContentObjectApiTypeRef' });

export const SearchDiversitySchema = z
    .strictObject({
        type: z
            .literal('mmr')
            .meta({ description: 'Diversity method. Only `mmr` (maximal marginal relevance) exists.' }),
        lambda: z
            .number()
            .min(0)
            .max(1)
            .meta({
                description:
                    'Balance between relevance and diversity, from 0 to 1. 1 keeps the relevance order; ' +
                    'lower values push results that look like ones already chosen further down. Default 0.6.',
            })
            .optional(),
        rank_window_size: z
            .int()
            .min(1)
            .max(500)
            .meta({
                description:
                    'How many of the most relevant results the reranker chooses from. Never less than `limit`. ' +
                    'Default: three times `limit`, at least 50. At most 500, and fewer for large embeddings ' +
                    'and large pages, to bound the reranking cost: at most 400,000 divided by the embedding ' +
                    'dimensions (130 for 3,072 dimensions), and about 110 for a `limit` of 100 at 3,072 dimensions.',
            })
            .optional(),
    })
    .meta({
        id: 'SearchDiversity',
        description:
            'Rerank vector search results so that near-duplicates do not fill the page. ' +
            'Similarity between results uses their stored embeddings. ' +
            'A page with a `limit` above the largest reranking window (see `rank_window_size`) keeps the ' +
            'relevance order.',
    });

export const ComplexSearchQuerySchema = z
    .strictObject({
        name: z.string().optional(),
        status: z.array(z.string()).optional(),
        limit: z.number().optional(),
        offset: z.number().optional(),
        id: z.string().optional(),
        ids: z.array(z.string()).optional(),
        createdFrom: z.string().optional(),
        createdTo: z.string().optional(),
        updatedFrom: z.string().optional(),
        updatedTo: z.string().optional(),
        location: z.string().optional(),
        parent: z.string().optional(),
        type: z.string().optional(),
        types: z.array(z.string()).optional(),
        all_revisions: z.boolean().optional(),
        from_root: z.string().optional(),
        vector: VectorSearchQuerySchema.optional(),
        full_text: z
            .string()
            .meta({ description: 'If present, do a full text search (snake_case version).' })
            .optional(),
        weights: Record_SearchTypes_numberSchema.optional(),
        dynamic_scaling: dynamicScalingTypesSchema
            .meta({
                description:
                    "dynamicScaling rescales the weights when a particular search type is not present in the results, per object. e.g. Weights of 5,3,2 will be treated as 0,3,2 if the first search type is not present in the results. Ignored when scoreAggregation is 'smart' Default is 'on'",
            })
            .optional(),
        score_aggregation: scoreAggregationTypesSchema
            .meta({
                description:
                    'rrf: Reciprocal Rank Fusion rsf: Reciprocal Score Fusion smart: Our own algorithm (default and recommended)',
            })
            .optional(),
        match: z.looseObject({}).optional(),
        diversity: SearchDiversitySchema.meta({
            description: 'Diversify the results. Applies only with `vector`; ignored otherwise.',
        }).optional(),
    })
    .meta({
        id: 'ComplexSearchQuery',
        description: 'ComplexSearchQuery is used for full-text search and vector embedding search.',
    });

export const CollectionArraySchema = z.array(CollectionSchema).meta({ id: 'CollectionArray' });

export const ListContentObjectExportsResponseSchema = z
    .strictObject({
        items: z.array(ContentObjectExportArtifactSchema),
        limit: z.number(),
    })
    .meta({ id: 'ListContentObjectExportsResponse' });

export const ExportPropertiesPayloadSchema = z
    .strictObject({
        // The export casts each ID to an ObjectId; an empty list exports every readable object.
        objectIds: z
            .array(z.string().regex(OBJECT_ID_PATTERN))
            .meta({ description: 'Content object IDs, as 24 hexadecimal characters. Empty exports all objects.' }),
        // A pattern rather than an enum keeps the published type a string for existing SDK callers.
        type: z
            .string()
            .regex(/^(?:JSON|CSV)$/)
            .meta({ description: 'The export format: `JSON` or `CSV`.' }),
        query: ComplexSearchQuerySchema.optional(),
        table_layout: z.array(ColumnLayoutSchema).optional(),
    })
    .meta({
        id: 'ExportPropertiesPayload',
        description:
            'Each `table_layout` column reads its `field` as a dotted path of non-empty field names, none starting ' +
            'with `$`, except an `objectLink` column, which exports the object title.',
        // The export projects each column's `field` as a Mongo path. `ColumnLayout` is also the stored layout of a
        // content type, so the rule is stated on this request rather than on the shared component.
        ...conditional(
            { required: ['table_layout'] },
            {
                properties: {
                    table_layout: {
                        items: conditional(
                            { required: ['type'], properties: { type: { const: 'objectLink' } } },
                            {},
                            { properties: { field: { pattern: `^${MONGO_FIELD_PATH}$` } } },
                        ),
                    },
                },
            },
        ),
    });

export const SearchMatchLocationTypeSchema = z.enum(['page', 'section', 'sheet', 'timecode']).meta({
    id: 'SearchMatchLocationType',
    description: 'Kind of structural unit where a semantic sequence match occurred.',
});

export const SearchMatchLocationSchema = z
    .strictObject({
        type: SearchMatchLocationTypeSchema,
        number: z.number().int().positive().meta({
            description: '1-based sequence number within the document (page, section, sheet, or timecode window).',
        }),
        label: z
            .string()
            .max(160)
            .meta({
                description:
                    'Optional structural label such as a section heading or worksheet name (never body text snippets).',
            })
            .optional(),
        line_start: z
            .number()
            .int()
            .positive()
            .meta({ description: 'Optional 1-based inclusive start line in extracted text (for section matches).' })
            .optional(),
        line_end: z
            .number()
            .int()
            .positive()
            .meta({ description: 'Optional 1-based inclusive end line in extracted text (for section matches).' })
            .optional(),
        start_sec: z
            .number()
            .nonnegative()
            .meta({ description: 'Optional start timestamp in seconds (for audio/video timecode matches).' })
            .optional(),
        end_sec: z
            .number()
            .nonnegative()
            .meta({ description: 'Optional end timestamp in seconds (for audio/video timecode matches).' })
            .optional(),
    })
    .meta({ id: 'SearchMatchLocation' });

export const ContentObjectApiResponseSchema = z
    .strictObject({
        id: z.string().meta({ description: 'Unique identifier for the object' }),
        name: z.string().meta({ description: 'Human-readable name or title' }),
        description: z.string().meta({ description: 'Optional detailed description of the object' }).optional(),
        tags: z.array(z.string()).meta({ description: 'Optional array of categorization tags' }).optional(),
        updated_by: z.string().meta({ description: 'Identifier of the user who last modified the object' }),
        created_by: z.string().meta({ description: 'Identifier of the user who created the object' }),
        created_at: z.string().meta({ description: 'ISO timestamp of when the object was created' }),
        updated_at: z.string().meta({ description: 'ISO timestamp of when the object was last updated' }),
        parent: z.string().optional(),
        location: z.string(),
        status: ContentObjectStatusSchema,
        type: ContentObjectApiTypeRefSchema.optional(),
        content: ContentSourceSchema.optional(),
        external_id: z.string().optional(),
        properties: JSONObjectSchema,
        metadata: z.looseObject({}).optional(),
        tokens: z
            .strictObject({
                count: z.number().optional(),
                encoding: z.string().optional(),
                etag: z.string().optional(),
            })
            .optional(),
        revision: ContentObjectApiRevisionSchema,
        is_deleted: z.boolean().optional(),
        is_locked: z.boolean().optional(),
        score: z.number().optional(),
        matched_locations: z
            .array(SearchMatchLocationSchema)
            .meta({
                description:
                    'Optional location pointers (page, section, sheet, or timecode) where semantic sequence search matched, ordered by relevance. Never contains text snippets.',
            })
            .optional(),
        user_permissions: ContentObjectUserPermissionsSchema.optional(),
        searchTypeResult: z
            .array(
                z.strictObject({
                    type: z.string(),
                    score: z.number(),
                    rank: z.number(),
                }),
            )
            .optional(),
        text: z.string().optional(),
        text_etag: z.string().optional(),
        embeddings: EmbeddingMapSchema.optional(),
        parts: z.array(z.string()).optional(),
        parts_etag: z.string().optional(),
        transcript: z.looseObject({}).optional(),
        security: StringArrayMapSchema.optional(),
        sensitivity: z
            .number()
            .meta({
                description:
                    'BLP sensitivity level — set directly or inherited from collections (max across collections).',
            })
            .nullable()
            .optional(),
        compartments: z
            .array(z.string())
            .meta({
                description: 'Compartments — set directly or inherited from collections (union across collections).',
            })
            .optional(),
        shared: z
            .boolean()
            .meta({
                description:
                    'Effective shared state: true iff the document is a member of an effectively-shared collection (inherited; sync-managed). Combine with shared_root for full readability.',
            })
            .optional(),
        shared_root: z
            .boolean()
            .meta({
                description:
                    'True iff the document was explicitly shared via the API (a root of the project shared space). Never set by the sync.',
            })
            .optional(),
        inherited_properties: z.array(InheritedPropertyMetadataSchema).optional(),
    })
    .meta({ id: 'ContentObjectApiResponse' });

/**
 * Read shape for field-projected objects. Projection intentionally changes requiredness without
 * weakening the full object or any create/update payload.
 */
export const ProjectedContentObjectApiResponseSchema = ContentObjectApiResponseSchema.partial().meta({
    id: 'ProjectedContentObjectApiResponse',
});

export const ProjectedContentObjectApiResponseArraySchema = z
    .array(ProjectedContentObjectApiResponseSchema)
    .meta({ id: 'ProjectedContentObjectApiResponseArray' });

export const ComputeObjectFacetPayloadSchema = z
    .strictObject({
        facets: z.array(FacetSpecSchema),
        query: ComplexSearchQuerySchema.optional(),
    })
    .meta({ id: 'ComputeObjectFacetPayload', description: SEARCH_FACETS_DESCRIPTION, ...searchFacetsRule });

export const ContentObjectItemApiResponseSchema = z
    .strictObject({
        id: z.string().meta({ description: 'Unique identifier for the object' }),
        name: z.string().meta({ description: 'Human-readable name or title' }),
        description: z.string().meta({ description: 'Optional detailed description of the object' }).optional(),
        tags: z.array(z.string()).meta({ description: 'Optional array of categorization tags' }).optional(),
        updated_by: z.string().meta({ description: 'Identifier of the user who last modified the object' }),
        created_by: z.string().meta({ description: 'Identifier of the user who created the object' }),
        created_at: z.string().meta({ description: 'ISO timestamp of when the object was created' }),
        updated_at: z.string().meta({ description: 'ISO timestamp of when the object was last updated' }),
        parent: z.string().optional(),
        location: z.string(),
        status: ContentObjectStatusSchema,
        type: ContentObjectApiTypeRefSchema.optional(),
        content: ContentSourceSchema.optional(),
        external_id: z.string().optional(),
        properties: JSONObjectSchema,
        metadata: z.looseObject({}).optional(),
        tokens: z
            .strictObject({
                count: z.number().optional(),
                encoding: z.string().optional(),
                etag: z.string().optional(),
            })
            .optional(),
        revision: ContentObjectApiRevisionSchema,
        is_deleted: z.boolean().optional(),
        is_locked: z.boolean().optional(),
        score: z.number().optional(),
        matched_locations: z
            .array(SearchMatchLocationSchema)
            .meta({
                description:
                    'Optional location pointers (page, section, sheet, or timecode) where semantic sequence search matched, ordered by relevance. Never contains text snippets.',
            })
            .optional(),
        user_permissions: ContentObjectUserPermissionsSchema.optional(),
        searchTypeResult: z
            .array(
                z.strictObject({
                    type: z.string(),
                    score: z.number(),
                    rank: z.number(),
                }),
            )
            .optional(),
        text: z.string().optional(),
        text_etag: z.string().optional(),
        embeddings: EmbeddingMapSchema.optional(),
        parts: z.array(z.string()).optional(),
        parts_etag: z.string().optional(),
        transcript: z.looseObject({}).optional(),
        security: StringArrayMapSchema.optional(),
        sensitivity: z.number().nullable().optional(),
        compartments: z.array(z.string()).optional(),
        shared: z.boolean().optional(),
        shared_root: z.boolean().optional(),
        inherited_properties: z.array(InheritedPropertyMetadataSchema).optional(),
    })
    .meta({ id: 'ContentObjectItemApiResponse' });

export const ComplexSearchPayloadSchema = z
    .strictObject({
        facets: z.array(FacetSpecSchema).optional(),
        limit_facets: z
            .boolean()
            .meta({
                description:
                    'If the facets should be limited to the current page of results. Defaults to false. When false, the facets are independent of the search results page.',
            })
            .optional(),
        limit: z.number().min(0).optional(),
        offset: z.number().min(0).optional(),
        select: z.string().optional(),
        all_revisions: z.boolean().optional(),
        from_root: z.string().optional(),
        sort: z
            .array(SortOptionSchema)
            .meta({
                description: 'Sort criteria. Multiple entries enable multi-field sorting (first entry is primary).',
            })
            .optional(),
        aggs: z
            .looseObject({})
            .meta({
                description:
                    'Arbitrary Elasticsearch aggregation definitions. Ignored when search falls back to MongoDB.',
            })
            .optional(),
        query: ComplexSearchQuerySchema.optional(),
    })
    .meta({ id: 'ComplexSearchPayload', description: SEARCH_FACETS_DESCRIPTION, ...searchFacetsRule });

export const ContentObjectItemApiResponseArraySchema = z
    .array(ContentObjectItemApiResponseSchema)
    .meta({ id: 'ContentObjectItemApiResponseArray' });

export const ObjectSearchResponseSchema = z
    .strictObject({
        results: z.array(ProjectedContentObjectApiResponseSchema),
        facets: ComputedFacetResponseSchema,
        aggregations: z.looseObject({}).optional(),
    })
    .meta({ id: 'ObjectSearchResponse' });

export const CreateContentObjectHeadersSchema = z
    .object({
        'x-collection-id': z.string().optional(),
        'x-processing-priority': ContentObjectProcessingPrioritySchema.optional(),
    })
    .meta({ id: 'CreateContentObjectHeaders' });

export const CreateContentObjectQuerySchema = z
    .object({
        collection_id: z.string().optional(),
        processing_priority: ContentObjectProcessingPrioritySchema.optional(),
    })
    .meta({ id: 'CreateContentObjectQuery' });

export const GetObjectRenditionQuerySchema = z
    .object({
        block_on_generation: z.boolean().optional(),
        generate_if_missing: z.boolean().optional(),
        max_hw: z.number().optional(),
        sign_url: z.boolean().optional(),
        first_page_only: z
            .boolean()
            .optional()
            .meta({
                description:
                    'For a PDF rendered to an image format, generate and return the first page only, as a thumbnail ' +
                    'needs. Other content ignores it. Defaults to false: every page.',
            }),
    })
    .meta({ id: 'GetObjectRenditionQuery' });

export const CollectionMembersQuerySchema = z
    .object({
        status: z.string().optional(),
        type: z
            .string()
            // Empty means no type filter.
            .regex(/^(?:[0-9a-fA-F]{24})?$/)
            .meta({
                description: 'Only list members of this stored content type, by its ID (24 hexadecimal characters).',
            })
            .optional(),
        limit: PageCountSchema.optional(),
        offset: PageCountSchema.optional(),
    })
    .meta({ id: 'CollectionMembersQuery' });

export const UpdateContentObjectHeadersSchema = z
    .object({
        'if-match': z.string().optional(),
        'x-create-revision': z.boolean().optional(),
        'x-revision-label': z.string().optional(),
        'x-processing-priority': ContentObjectProcessingPrioritySchema.optional(),
        'x-suppress-workflows': z
            .boolean()
            .meta({
                description:
                    'Deprecated: Events are now always emitted. This suppresses the Temporal-backed delivery targets (workflow, agent, and process) — webhook deliveries still fire.',
                deprecated: true,
                'x-deprecated-message':
                    'Events are now always emitted. This suppresses the Temporal-backed delivery targets (workflow, agent, and process) — webhook deliveries still fire.',
            })
            .optional(),
    })
    .meta({ id: 'UpdateContentObjectHeaders' });

export const UpdateContentObjectQuerySchema = z
    .object({
        create_revision: z.boolean().optional(),
        revision_label: z.string().optional(),
        processing_priority: ContentObjectProcessingPrioritySchema.optional(),
    })
    .meta({ id: 'UpdateContentObjectQuery' });

export const ContentObjectApiResponseArraySchema = z
    .array(ContentObjectApiResponseSchema)
    .meta({ id: 'ContentObjectApiResponseArray' });
