import { HttpTimeoutOptionsSchema, ModelOptionsSchema, PromptCacheModeSchema } from '@llumiverse/common/schemas';
import { z } from 'zod';
// From the values module, for the reason `./apikey.js` gives.
import { ConfigModes, RunDataStorageLevel } from '../interaction-values.js';
import { ContentEntityBindingSchema } from './graph.js';
import { InferenceProfileIdSchema } from './inference-profile.js';
import { EditRevisionSchema, ExpectedEditRevisionSchema, PageCountSchema } from './schema-primitives.js';

/**
 * Runtime API schemas for the content-intake policy tree.
 *
 * `ContentTypeIntakePolicy` was stated three times before this: the interface in `../store/store.ts`,
 * the component the scanner derived from it, and a 287-line hand-written
 * `JSONSchemaType<ContentTypeIntakePolicy>` beside the interface, compiled by zeno-server, by a
 * workflow tool and by the intake-policy editor. This module is now the only authored
 * statement; the JSON that AJV and Monaco need is generated from it through the same adapter that
 * produces the OpenAPI components — see `../store/intake-policy-schema.generated.ts`.
 *
 * The hand-written schema was also more permissive than the contract it was supposed to enforce: it
 * carried `nullable: true` on 112 subschemas, and AJV honours that keyword for OpenAPI
 * compatibility, so 101 of them accepted an explicit `null` that neither the TypeScript type nor the
 * published component allows. (The other 11 are enum-valued and rejected `null` regardless.) The
 * fields below are OPTIONAL and not nullable, which is what the type and the document have always
 * said — recorded as a runtime tightening in operation 25 of the 1.5 runbook.
 *
 * It was more permissive in three further ways, all of which this module also closes because the
 * PUBLISHED component already stated the stricter contract: it left the four
 * `InteractionExecutionConfiguration` slots (and `http_timeout` inside them) open to unknown keys,
 * left `model_options` an unconstrained object rather than the `ModelOptions` union, and left
 * `configMode`/`run_data` unconstrained strings rather than their enums.
 *
 * In ONE direction it was stricter, and that is a regression to guard against rather than a
 * tightening to record: it carried `type: 'integer'` on ten page/DPI counters and numeric bounds on
 * eighteen fields, none of which the published component ever stated. Those are restored below with
 * `z.int32()` and `.min()`/`.max()`, so the document finally publishes the constraints the server has
 * enforced all along. `packages/workflows/src/activities/intake-policy-schema.test.ts` is the parity
 * suite that caught their absence.
 *
 * `strictObject` throughout, including the inline nested objects: every one of them is published
 * `additionalProperties: false` today, and plain `z.object` would PARSE an unknown key by silently
 * dropping it.
 */

export const IntakeVisionDetailSchema = z.enum(['low', 'standard', 'high']).meta({
    id: 'IntakeVisionDetail',
    description:
        'Vision detail level names referenced by intake policies. The rendering profiles behind the names ' +
        '(dpi, max size, quality, color mode) are PLATFORM-defined and project-overridable — a type only ever ' +
        'references a detail name.',
});

export const IntakePageScopeSchema = z.enum(['all', 'located']).meta({
    id: 'IntakePageScope',
    description:
        'Named page scope for intake conversion/extraction: everything or the locate-pass result. Static page ' +
        'ranges live in the sibling `page_ranges` field (which wins when set) — kept as a SEPARATE field because ' +
        'scalar-or-collection unions generate unstable API clients.',
});

/**
 * Inclusive `[start, end]` pairs.
 *
 * `z.array(z.int32()).min(2).max(2)` rather than `z.tuple([...])`: the published component is `items`
 * with `minItems`/`maxItems`, which is how the scanner rendered the tuple, and a Zod tuple emits
 * `prefixItems` instead. Same accepted values, different spelling — and the spelling is what generated
 * Java and Go clients are built from, so it stays. The cost is that the inferred type widens from
 * `[number, number][]` to `number[][]`, which is recorded with the other SDK type corrections.
 */
export const IntakePageRangesSchema = z.array(z.array(z.int32()).min(2).max(2)).meta({
    id: 'IntakePageRanges',
    description:
        'Static page ranges: inclusive [start, end] pairs; negative indexes count from the end of the ' +
        'document ([[1, 2], [-1, -1]] = first two pages plus the last page).',
});

export const RunDataStorageLevelSchema = z.enum(RunDataStorageLevel).meta({ id: 'RunDataStorageLevel' });

export const ConfigModesSchema = z.enum(ConfigModes).meta({ id: 'ConfigModes' });

const interactionExecutionConfigurationSchema = z
    .strictObject({
        id: z.string().optional().meta({
            description: 'Optional configuration identifier. Normally omit this when overriding intake settings.',
        }),
        inference_profile: InferenceProfileIdSchema.nullable()
            .optional()
            .meta({ description: 'Select a project inference profile. Null bypasses profile defaults.' }),
        inherit_model_config: z
            .boolean()
            .optional()
            .meta({
                description:
                    "Treat the supplied environment, model and inference_profile as the caller's settings, inherited as " +
                    "a fallback: the interaction's bound or attached profile, or its own model, replaces them.",
            }),
        environment: z.string().optional().meta({
            description:
                'Execution environment ID for the selected model. Supply with model to replace inherited profile routing.',
        }),
        model: z.string().optional().meta({
            description:
                'Model name within the execution environment. Changing model or profile drops inherited model options.',
        }),
        do_validate: z.boolean().optional().meta({
            description:
                'Validate the interaction output against its result schema. Omit to inherit validation settings.',
        }),
        run_data: RunDataStorageLevelSchema.optional().meta({
            description:
                'Run-data storage level: controls which execution inputs and outputs are retained. Omit to inherit.',
        }),
        configMode: ConfigModesSchema.optional().meta({
            description:
                'How configuration combines with the interaction configuration. Normally omit to use the default merge behavior.',
        }),
        model_options: ModelOptionsSchema.optional(),
        prompt_cache_key: z
            .string()
            .optional()
            .meta({ description: 'Stable provider-side routing key for automatic prompt caching.' }),
        prompt_cache_mode: PromptCacheModeSchema.optional().meta({
            description:
                'Controls provider-side explicit caching: auto falls back safely, off disables it, and required ' +
                'surfaces cache preparation failures for diagnostics.',
        }),
        prompt_cache_ttl_seconds: z
            .number()
            .int()
            .min(60)
            .optional()
            .meta({
                description:
                    'Caller-selected explicit cache lifetime in seconds. Defaults remain provider-specific; ' +
                    'Vertex Gemini requires at least 60 seconds.',
            }),
        prompt_cache_schema_suffix: z
            .boolean()
            .optional()
            .meta({
                description:
                    'Put the result schema after the cached prefix; Vertesia still validates the returned JSON ' +
                    'against it.',
            }),
        http_timeout: HttpTimeoutOptionsSchema.optional().meta({
            description: 'Per-run HTTP timeouts for upstream LLM-provider calls.',
        }),
    })
    .meta({ id: 'InteractionExecutionConfiguration' });

// Declaration emit prints an inferred Zod type in full wherever it is used. This configuration is embedded
// several times in every intake policy and in event and view schemas, so it is exported through a named type
// that their declarations reference instead of repeating its fields.
export interface InteractionExecutionConfigurationSchemaType
    extends z.core.util.Identity<typeof interactionExecutionConfigurationSchema> {}
export const InteractionExecutionConfigurationSchema: InteractionExecutionConfigurationSchemaType =
    interactionExecutionConfigurationSchema;

export const ContentTypeExtractionGroundingReviewPolicySchema = z
    .strictObject({
        enabled: z
            .boolean()
            .optional()
            .meta({ description: 'Set false to disable an inherited grounding review pass for this type.' }),
        config: InteractionExecutionConfigurationSchema.optional().meta({
            description: 'Model execution configuration for the review interaction.',
        }),
        threshold: z
            .number()
            .min(0)
            .max(1)
            .optional()
            .meta({ description: 'Hardness score at or above which review runs. Defaults to hardness_threshold.' }),
        coverage_threshold: z
            .number()
            .min(0)
            .max(1)
            .optional()
            .meta({
                description:
                    "Review also runs when any page's citation coverage falls below this floor (evidence of " +
                    'missed content). Default 0.2.',
            }),
        force: z.boolean().optional().meta({ description: 'Run review regardless of hardness.' }),
    })
    .meta({ id: 'ContentTypeExtractionGroundingReviewPolicy' });

export const ContentTypeExtractionGroundingPolicySchema = z
    .strictObject({
        enabled: z
            .boolean()
            .optional()
            .meta({ description: 'Enable PDF block-level citation grounding for property extraction.' }),
        interaction: z
            .string()
            .optional()
            .meta({ description: 'Grounded extraction interaction. Defaults to the system grounded extractor.' }),
        max_pages: z.int32().min(1).optional().meta({ description: 'Maximum pages to process.' }),
        force_ocr: z.boolean().optional().meta({ description: 'Run OCR on every page even when a text layer exists.' }),
        use_vision: z
            .boolean()
            .optional()
            .meta({ description: 'Attach instrumented page images to the grounded extraction prompt.' }),
        raster_mode: z
            .enum(['vision', 'ocr'])
            .optional()
            .meta({
                description:
                    'How to read pages with no digital text layer (scans / image-only pages). ' +
                    "'vision' (default): read them off the page image and skip OCR. 'ocr': legacy path — OCR " +
                    'those pages and block-ground on the (lossy) OCR text.',
            }),
        grid_cell_pt: z
            .number()
            .min(1)
            .optional()
            .meta({
                description:
                    'A1 locate-grid cell size in PDF points for vision pages. Smaller = finer grid (more cells, ' +
                    'tighter boxes) but can trip weaker models into over-reading; tune per the model in `config`. ' +
                    'Default 15.',
            }),
        omit_block_boxes: z
            .boolean()
            .optional()
            .meta({
                description:
                    'Drop block bounding boxes from the extraction prompt. Only sound with use_vision (layout ' +
                    'comes from the image).',
            }),
        window_pages: z
            .int32()
            .min(1)
            .optional()
            .meta({ description: 'Maximum pages per grounded extraction call before windowing.' }),
        update_properties: z
            .boolean()
            .optional()
            .meta({ description: 'Update object properties with grounded extraction data. Default true.' }),
        config: InteractionExecutionConfigurationSchema.optional().meta({
            description: 'Model execution configuration for the main grounded extraction interaction.',
        }),
        hard_config: InteractionExecutionConfigurationSchema.optional().meta({
            description: 'Model execution configuration used for hard-to-read content.',
        }),
        hardness_threshold: z
            .number()
            .min(0)
            .max(1)
            .optional()
            .meta({ description: 'Hardness score at or above which hard_config is used. Default 0.5.' }),
        min_citation_density: z
            .number()
            .min(0)
            .max(1)
            .optional()
            .meta({
                description:
                    'Minimum citations-per-leaf-value ratio; completions below it retry with escalation. ' +
                    'Default 0.3.',
            }),
        refresh_ocr: z.boolean().optional().meta({
            description: 'Re-run OCR instead of restoring durable OCR artifacts (stale pipeline output).',
        }),
        review: ContentTypeExtractionGroundingReviewPolicySchema.optional().meta({
            description: 'Optional post-extraction review pass.',
        }),
    })
    .meta({ id: 'ContentTypeExtractionGroundingPolicy' });

/**
 * Per-type embedding switches.
 *
 * It has no standalone public TypeScript type, so it is registered without a public alias.
 */
export const EmbeddingTypeEnabledMapSchema = z
    .strictObject({
        text: z.boolean().optional().meta({
            description:
                'Generate embeddings from object text. False disables this step; true still requires text embeddings to be enabled in the project.',
        }),
        image: z.boolean().optional().meta({
            description:
                'Generate image embeddings when applicable. False disables this step; true still requires image embeddings to be enabled in the project.',
        }),
        properties: z.boolean().optional().meta({
            description:
                'Generate embeddings from extracted properties. False disables this step; true still requires property embeddings to be enabled in the project.',
        }),
    })
    .meta({ id: 'EmbeddingTypeEnabledMap' });

export const ContentTypeMemoryRerankPolicySchema = z
    .strictObject({
        enabled: z.boolean().optional().meta({
            description:
                'Use a fast model to post-filter and disambiguate candidate subjects before relationship extraction.',
        }),
        config: InteractionExecutionConfigurationSchema.optional().meta({
            description:
                'Fast model/environment configuration for candidate reranking. Defaults to the memory extraction config.',
        }),
        max_candidates: z.int32().min(5).max(100).optional().meta({
            description: 'Maximum verified subject candidates passed to relationship extraction. Defaults to 40.',
        }),
    })
    .meta({ id: 'ContentTypeMemoryRerankPolicy' });

export const ContentTypeMemoryPolicySchema = z
    .strictObject({
        enabled: z.boolean().optional().meta({
            description:
                'Discover additional relationships after content extraction. Legacy alias for discover_relationships.',
        }),
        link_entities: z.boolean().optional().meta({
            description: 'Link extracted entity fields without a model call. Enabled by default when mappings exist.',
        }),
        discover_relationships: z
            .boolean()
            .optional()
            .meta({ description: 'Discover additional relationships not already covered by content extraction.' }),
        entity_bindings: z.array(ContentEntityBindingSchema).max(50).optional().meta({
            description:
                'Field mappings from this content type to shared entities or existing entity documents. No duplicate extraction schema.',
        }),
        config: InteractionExecutionConfigurationSchema.optional().meta({
            description: 'Model/environment configuration for memory extraction. Defaults to the intake run config.',
        }),
        rerank: ContentTypeMemoryRerankPolicySchema.optional().meta({
            description: 'Fast-model candidate post-filtering and entity disambiguation settings.',
        }),
        scope: z.string().min(1).max(128).optional().meta({
            description: 'Stable contribution scope across model and schema changes. Defaults to intake-memory.',
        }),
        max_entities: z
            .int32()
            .min(1)
            .max(100)
            .optional()
            .meta({ description: 'Entity cap per extraction. Defaults to 50.' }),
        max_relationships: z.int32().min(1).max(100).optional().meta({
            description: 'Relationship cap per extraction. Defaults to 100.',
        }),
        max_text_chars: z.int32().min(1000).max(500000).optional().meta({
            description: 'Maximum document text characters sent to memory extraction. Defaults to 100000.',
        }),
    })
    .meta({ id: 'ContentTypeMemoryPolicy' });

/** Per-media settings for StandardIntake subscriptions and intake policies. */
export const IntakeMediaAnalysisOverrideSchema = z
    .strictObject({
        interaction: z.string().regex(/\S/).optional().meta({
            description:
                'Interaction ID or qualified name for this media analysis step. Omit to inherit the type/project setting or built-in interaction; image analysis also inherits extraction.interaction.',
        }),
        config: InteractionExecutionConfigurationSchema.optional().meta({
            description:
                'Execution configuration for this media analysis step only. Omitted fields inherit; inference_profile: null bypasses profile defaults.',
        }),
    })
    .meta({ id: 'IntakeMediaAnalysisOverride' });

export const IntakeMediaAnalysisOverridesSchema = z
    .strictObject({
        image: IntakeMediaAnalysisOverrideSchema.optional().meta({
            description:
                'Image property-analysis settings. Inherits extraction interaction/config defaults at each policy layer unless explicitly overridden here.',
        }),
        video: IntakeMediaAnalysisOverrideSchema.optional().meta({
            description:
                'Video analysis interaction and model settings. The built-in interaction is sys:AnalyzeVideo; these settings do not change transcription.',
        }),
        audio: IntakeMediaAnalysisOverrideSchema.optional().meta({
            description:
                'Audio analysis interaction and model settings. The built-in interaction is sys:AnalyzeAudio; these settings do not change transcription.',
        }),
    })
    .meta({
        id: 'IntakeMediaAnalysisOverrides',
        description: 'Per-media analysis settings shared by StandardIntake variables and intake policies.',
    });

const contentTypeIntakePolicySchema = z
    .strictObject({
        media_analysis: IntakeMediaAnalysisOverridesSchema.optional().meta({
            description:
                'Media analysis defaults. Subscription settings override the content type, which overrides project defaults.',
        }),
        mode: z.enum(['programmatic', 'agentic']).optional().meta({
            description:
                'Intake orchestration: programmatic runs the standard processing pipeline; agentic delegates processing to the intake agent. Omit to inherit; platform default programmatic.',
        }),
        identification: z
            .strictObject({
                guidance: z.string().optional().meta({
                    description:
                        'Describe when this content type should be selected. This is type-identification metadata, not a workflow parameter.',
                }),
                distinguish_from: z.string().optional().meta({
                    description: 'Explain how to distinguish this type from similar types to improve type selection.',
                }),
                examples: z.array(z.string()).optional().meta({
                    description:
                        'Representative examples or identifying characteristics that help the type selector recognize this type.',
                }),
            })
            .optional()
            .meta({ description: 'Guidance used when selecting or creating this content type.' }),
        locate: z
            .strictObject({
                instructions: z.string().meta({
                    description: 'What to look for ("commercial terms, payment schedule, signature pages").',
                }),
                detail: z.literal([8, 16]).optional().meta({
                    description: 'Pages per contact sheet: 8 = bigger tiles (headings readable). Default 16.',
                }),
                min_pages: z
                    .int32()
                    .min(0)
                    .optional()
                    .meta({ description: 'Only run when the page count is at least this. Default 8.' }),
            })
            .optional()
            .meta({
                description:
                    'Document-map ("locate") pass: page thumbnails tiled into labeled contact sheets, one vision ' +
                    'call returns which pages matter for THIS type. The result can scope conversion and ' +
                    'extraction, and doubles as the vision planner for visual extraction.',
            }),
        text_conversion: z
            .strictObject({
                enabled: z.boolean().optional().meta({
                    description:
                        'Run source-to-text conversion before extraction. False skips conversion; omission inherits the next policy layer.',
                }),
                method: z.enum(['auto', 'basic', 'llm', 'custom']).optional().meta({
                    description:
                        'Conversion strategy: basic uses mechanical extraction; llm uses visual conversion to Markdown; custom uses a supplied interaction. Standard Intake resolves auto to its platform semantic-conversion default.',
                }),
                custom: z
                    .strictObject({
                        interaction: z
                            .string()
                            .optional()
                            .meta({ description: 'Interaction ID or qualified name to use when method is custom.' }),
                        agent: z.string().optional().meta({
                            description:
                                'Reserved custom-agent conversion target. Standard Intake currently supports custom.interaction only.',
                        }),
                    })
                    .optional()
                    .meta({
                        description:
                            'Custom conversion target, used with method: custom. Set interaction; agent conversion is not implemented.',
                    }),
                instructions: z.string().optional().meta({
                    description:
                        'Additional conversion guidance, such as which sections to retain or how to describe tables and figures.',
                }),
                output_format: z.enum(['markdown', 'text']).optional().meta({
                    description:
                        'Output format requested from custom conversion. Visual llm conversion always produces Markdown.',
                }),
                scope: IntakePageScopeSchema.optional().meta({
                    description: 'Which pages to convert: everything or the locate result. Default all.',
                }),
                page_ranges: IntakePageRangesSchema.optional().meta({
                    description: 'Static page ranges to convert (wins over `scope` when set).',
                }),
                render_dpi: z
                    .int32()
                    .min(72)
                    .optional()
                    .meta({
                        description:
                            'DPI at which each page is rendered to the image the LLM converts. Default 150 — the ' +
                            'accuracy/cost sweet spot: higher resolutions balloon input tokens (some providers ' +
                            'tile the page) for no quality gain, below ~150 dense tables start to misread. Raise ' +
                            'only for very fine print.',
                    }),
                config: InteractionExecutionConfigurationSchema.optional().meta({
                    description:
                        "Model execution config for the page-conversion interaction (method 'llm'/'auto' -> " +
                        "sys:ConvertPageToMarkdown, method 'custom' -> the custom interaction). Lets the visual " +
                        'conversion run on a cheaper/faster model than extraction. Fields inherit across policy layers: ' +
                        'subscription phase settings (including legacy run-wide config) override content-type settings, ' +
                        'which override project policy defaults. Unspecified routing uses interaction/project model defaults.',
                }),
            })
            .optional()
            .meta({ description: 'Controls source-to-text conversion before extraction and embedding.' }),
        extraction: z
            .strictObject({
                enabled: z.boolean().optional().meta({
                    description:
                        'Extract structured properties using the content-type schema. False skips property extraction; omission inherits.',
                }),
                source: z.enum(['auto', 'text', 'vision', 'mixed']).optional().meta({
                    description:
                        'Evidence used for property extraction: text uses object text, vision uses page images, mixed uses both, and auto selects appropriate evidence for the source.',
                }),
                instructions: z.string().optional().meta({
                    description:
                        "Additional instructions for extracting this type's properties, appended to the extraction prompt.",
                }),
                interaction: z.string().optional().meta({
                    description:
                        'Property-extraction interaction ID or qualified name. The built-in default is sys:ExtractInformation; media-specific analysis may override it.',
                }),
                config: InteractionExecutionConfigurationSchema.optional().meta({
                    description:
                        'Model execution config for the standard property-extraction interaction ' +
                        '(sys:ExtractInformation). Lets extraction run on a different model/environment than the ' +
                        'visual page conversion. Subscription phase settings (including legacy run-wide config) override ' +
                        'content-type settings, which override project policy defaults; omitted fields inherit. ' +
                        'Unspecified routing uses interaction/project model defaults. Grounded extraction uses grounding.config.',
                }),
                scope: IntakePageScopeSchema.optional().meta({
                    description: 'Which pages extraction sees: everything or the locate result.',
                }),
                page_ranges: IntakePageRangesSchema.optional().meta({
                    description: 'Static page ranges extraction sees (wins over `scope` when set).',
                }),
                max_pages: z
                    .int32()
                    .min(1)
                    .optional()
                    .meta({ description: 'Cap on pages sent to extraction. Default 20.' }),
                vision: z
                    .strictObject({
                        default_detail: IntakeVisionDetailSchema.optional().meta({
                            description:
                                'Default visual evidence detail: low, standard, or high. References a platform/project rendering profile; default standard.',
                        }),
                        allowed_details: z.array(IntakeVisionDetailSchema).optional().meta({
                            description:
                                'Visual detail levels the evidence planner may choose. Omit to use the platform-supported levels.',
                        }),
                        max_image_tokens: z.int32().min(1).optional().meta({
                            description: 'PRIMARY budget: estimated image tokens per extraction call. Default 16000.',
                        }),
                        max_payload_mb: z
                            .number()
                            .min(1)
                            .optional()
                            .meta({ description: 'Transport guard in megabytes. Default 16.' }),
                        max_pages_per_call: z
                            .int32()
                            .min(1)
                            .optional()
                            .meta({ description: 'Cap on page images per extraction call. Default 8.' }),
                    })
                    .optional()
                    .meta({
                        description:
                            'Vision evidence budget for visual extraction. Detail names reference platform ' +
                            'profiles; the type never defines dpi/quality/resolution.',
                    }),
                verification: z
                    .strictObject({
                        enabled: z.boolean().optional().meta({
                            description:
                                'Reserved verification switch. Standard Intake does not currently execute this verification pass; use grounding.review for implemented grounded-extraction review.',
                        }),
                        model: z.string().optional().meta({
                            description:
                                'Reserved model name for the verification pass; not currently used by Standard Intake.',
                        }),
                        environment: z.string().optional().meta({
                            description:
                                'Reserved execution environment for the verification model; not currently used by Standard Intake.',
                        }),
                        materiality: z.string().optional().meta({
                            description:
                                'Reserved guidance describing which extraction discrepancies matter; not currently used by Standard Intake.',
                        }),
                        threshold: z.number().min(0).max(1).optional().meta({
                            description:
                                'Reserved verification score threshold between 0 and 1; not currently used by Standard Intake.',
                        }),
                        max_retries: z.int32().min(0).optional().meta({
                            description: 'Reserved verification retry limit; not currently used by Standard Intake.',
                        }),
                        on_fail: z.enum(['flag', 'block']).optional().meta({
                            description:
                                'Reserved action for failed verification: flag or block. Not currently used by Standard Intake.',
                        }),
                    })
                    .optional()
                    .meta({
                        description:
                            'Reserved verification configuration. Standard Intake currently implements grounding.review instead of this pass.',
                    }),
                grounding: ContentTypeExtractionGroundingPolicySchema.optional().meta({
                    description: 'Controls PDF block-level citation grounding with annotated proof output.',
                }),
            })
            .optional()
            .meta({ description: 'Controls schema-property extraction after type assignment.' }),
        memory: ContentTypeMemoryPolicySchema.optional().meta({
            description: 'Controls evidence-grounded memory contributions during intake.',
        }),
        rendering_template: z.string().optional().meta({
            description: 'Handlebars template used to materialize extracted properties into object text.',
        }),
        embeddings: EmbeddingTypeEnabledMapSchema.optional().meta({
            description:
                'Embedding generation switches. Omitted fields inherit type/project policy; project embedding availability remains a hard limit.',
        }),
        generate_toc: z.boolean().optional().meta({
            description: 'Whether intake should generate a table of contents for matching documents.',
        }),
        default_view: z
            .enum(['auto', 'text', 'pdf', 'image', 'properties'])
            .optional()
            .meta({ description: 'Preferred first view for objects of this type.' }),
    })
    .meta({
        id: 'ContentTypeIntakePolicy',
        description:
            'Shared intake processing policy. Workflow parameters override content-type policy, which overrides project defaults. Omitted processing fields inherit from the next layer.',
    });

// Exported through a named type for the same reason: every content-type schema embeds this policy.
export interface ContentTypeIntakePolicySchemaType extends z.core.util.Identity<typeof contentTypeIntakePolicySchema> {}
export const ContentTypeIntakePolicySchema: ContentTypeIntakePolicySchemaType = contentTypeIntakePolicySchema;

export const ColumnLayoutSchema = z
    .strictObject({
        field: z.string().meta({ description: 'The path of the field to use (e.g. "properties.title")' }),
        name: z.string().meta({ description: 'The name to display in the table column' }),
        type: z
            .string()
            .meta({
                description:
                    'The type of the field specifies how the rendering will be done. If not specified the string type will be used. The type may contain additional parameters prepended using a web-like query string syntax: date?LLL',
            })
            .optional(),
        fallback: z
            .string()
            .meta({ description: 'Path of an alternate field to display when the primary field is absent' })
            .optional(),
        default: z
            .unknown()
            .meta({ description: 'A default value to be used if the field is not present in the object' })
            .optional(),
    })
    .meta({ id: 'ColumnLayout' });

export const ContentTypeEditingPolicySchema = z
    .strictObject({
        interaction: z
            .string()
            .meta({
                description: 'Agent interaction used for new document-editing sessions. Defaults to sys:GeneralAgent.',
            })
            .optional(),
    })
    .meta({
        id: 'ContentTypeEditingPolicy',
        description: 'Per-content-type policy for collaborative document editing.',
    });

export const ContentObjectTypeStatusSchema = z.enum(['active', 'draft']).meta({ id: 'ContentObjectTypeStatus' });
export const ContentObjectTypeNatureSchema = z
    .enum(['document', 'dynamic', 'subject', 'relationship'])
    .meta({ id: 'ContentObjectTypeNature' });
export const RelationshipEndpointConstraintSchema = z
    .strictObject({
        natures: z
            .array(ContentObjectTypeNatureSchema)
            .optional()
            .meta({ description: 'Allowed endpoint content type natures.' }),
        types: z.array(z.string()).optional().meta({ description: 'Allowed endpoint content type IDs.' }),
    })
    .meta({ id: 'RelationshipEndpointConstraint' });
export const RelationshipTypeConfigurationSchema = z
    .strictObject({
        source: RelationshipEndpointConstraintSchema.optional().meta({
            description: 'Constraints applied to the directed source endpoint.',
        }),
        target: RelationshipEndpointConstraintSchema.optional().meta({
            description: 'Constraints applied to the directed target endpoint.',
        }),
    })
    .meta({ id: 'RelationshipTypeConfiguration' });
export const SubjectIdentifierRuleSchema = z
    .strictObject({
        namespace: z.string().min(1).max(64).meta({
            description:
                'Canonical identifier namespace accepted for cross-document identity resolution (e.g. pam_number, saa_number, directive_id, cage_code, lei).',
        }),
        description: z.string().max(400).optional().meta({
            description: 'Guidance describing what identifier format belongs in this namespace.',
        }),
        normalize: z.enum(['trim', 'uppercase', 'lowercase']).optional().meta({
            description: 'Canonical value normalization applied before resolution. Defaults to trim.',
        }),
    })
    .meta({ id: 'SubjectIdentifierRule' });
export const SubjectResolutionPolicySchema = z
    .strictObject({
        mode: z.enum(['identifiers_only', 'candidate_rerank']).optional().meta({
            description:
                'Cross-document entity resolution strategy. identifiers_only merges on declared/grounded strong identifiers; candidate_rerank also enables fast-model matching against existing subjects of this type.',
        }),
        match_by_name: z.enum(['none', 'exact_normalized', 'organization']).optional().meta({
            description:
                'Optional cross-document identity key derived from the normalized entity name when no explicit strong identifier is present. Use organization to normalize legal suffixes (Inc., LLC, Corp., Ltd.) across concurrent intake runs; defaults to none.',
        }),
        guidance: z.string().max(1000).optional().meta({
            description:
                'Domain-specific disambiguation rules for candidate reranking (e.g. aliases, abbreviations, non-merge rules).',
        }),
    })
    .meta({ id: 'SubjectResolutionPolicy' });
export const SubjectTypeConfigurationSchema = z
    .strictObject({
        identifiers: z.array(SubjectIdentifierRuleSchema).max(32).optional().meta({
            description: 'Declared strong identifier namespaces for this subject type.',
        }),
        resolution: SubjectResolutionPolicySchema.optional().meta({
            description: 'Entity resolution and candidate reranking rules for this subject type.',
        }),
    })
    .meta({ id: 'SubjectTypeConfiguration' });
export const SchemaCandidateEvidenceSchema = z
    .strictObject({
        object_id: z.string(),
        root_object_id: z.string().optional(),
        excerpt: z.string(),
        location: z.string().optional(),
    })
    .meta({ id: 'SchemaCandidateEvidence' });
export const SchemaCandidateSchema = z
    .strictObject({
        id: z.string(),
        project_id: z.string(),
        nature: ContentObjectTypeNatureSchema,
        name: z.string(),
        description: z.string().optional(),
        suggested_schema: z.looseObject({}).optional(),
        normalized_key: z.string(),
        source_count: z.number().int().nonnegative(),
        evidence: z.array(SchemaCandidateEvidenceSchema),
        created_at: z.string().meta({ format: 'date-time' }),
        updated_at: z.string().meta({ format: 'date-time' }),
        expires_at: z.string().meta({ format: 'date-time' }),
    })
    .meta({ id: 'SchemaCandidate' });
export const ProposeSchemaCandidatePayloadSchema = z
    .strictObject({
        nature: ContentObjectTypeNatureSchema,
        name: z.string(),
        description: z.string().optional(),
        suggested_schema: z.looseObject({}).optional(),
        evidence: SchemaCandidateEvidenceSchema,
    })
    .meta({ id: 'ProposeSchemaCandidatePayload' });
export const ListSchemaCandidatesResponseSchema = z
    .strictObject({ items: z.array(SchemaCandidateSchema) })
    .meta({ id: 'ListSchemaCandidatesResponse' });
export const GenerateSchemaCandidateDraftResponseSchema = z
    .strictObject({ workflow_run_id: z.string(), run_id: z.string(), agent_run_id: z.string() })
    .meta({ id: 'GenerateSchemaCandidateDraftResponse' });
export const DeleteSchemaCandidateResponseSchema = z
    .strictObject({ id: z.string(), deleted: z.boolean() })
    .meta({ id: 'DeleteSchemaCandidateResponse' });

/*
 * The five content-type shapes, composed from one field dictionary.
 *
 * They are five because the API publishes five: a stored type, a catalog entry, an in-code
 * definition, the create payload and the read alias. They differ in three ways that a single schema
 * cannot express — which properties they carry, what ORDER they publish them in, and whether the
 * audit fields are required — and the published order is part of the contract, so `.pick()` over one
 * base cannot produce all five.
 *
 * What can be shared is every field DEFINITION, which is what this dictionary is. Each schema below
 * then lists the keys it publishes, in the order it publishes them, and a change to a type or a
 * description lands in all five at once.
 */
const contentTypeFields = {
    id: z.string().meta({ description: 'Unique identifier for the object' }),
    name: z.string().meta({ description: 'Human-readable name or title' }),
    description: z.string().meta({ description: 'Optional detailed description of the object' }).optional(),
    tags: z.array(z.string()).meta({ description: 'Optional array of categorization tags' }).optional(),
    nature: ContentObjectTypeNatureSchema.optional().meta({
        description: 'Semantic nature of this type. A missing value is treated as document for compatibility.',
    }),
    relationship: RelationshipTypeConfigurationSchema.optional().meta({
        description: 'Allowed directed endpoints when this type has relationship nature.',
    }),
    subject: SubjectTypeConfigurationSchema.optional().meta({
        description: 'Identity namespaces and candidate resolution rules when this type has subject nature.',
    }),
    object_schema: z
        .looseObject({})
        .meta({
            description:
                'JSON Schema for the structured properties extracted into documents of this type. ' +
                'Only included in ContentObjectTypeItem if explicitly requested; always included in ContentObjectType.',
        })
        .optional(),
    table_layout: z
        .array(ColumnLayoutSchema)
        .meta({
            description:
                'Column layout used when listing documents of this type. ' +
                'Only included in ContentObjectTypeItem if explicitly requested; always included in ContentObjectType.',
        })
        .optional(),
    is_chunkable: z
        .boolean()
        .meta({ description: 'Whether documents of this type can be split into chunks' })
        .optional(),
    strict_mode: z
        .boolean()
        .meta({
            description:
                'Determines if the content will be validated against the object schema a generation time and save/update time.',
        })
        .optional(),
    status: ContentObjectTypeStatusSchema.optional(),
    intake: ContentTypeIntakePolicySchema.optional(),
    editing: ContentTypeEditingPolicySchema.optional(),
    /**
     * Display title, as every OTHER app-contribution shape already publishes it:
     * `InCodeViewDefinition`, `InCodeProcessDefinition` and `AppDashboardDefinition` all pair the
     * app-local `name` used for lookup with an optional human-readable `title`. A contributed type
     * was the one shape missing it, so deployed app packages sent `title` into a `strictObject` that
     * forbade it and `GET /projects/:projectId/app-types` and `GET /types/catalog` failed their own
     * response contract on every call.
     *
     * Appended last on purpose: property order decides the generated clients' constructor argument
     * order, so a new field goes on the end rather than next to `name` where it reads better.
     *
     * Note this key reaches only the two shapes that spread the whole dictionary —
     * `InCodeTypeDefinition` and `ContentObjectTypeCatalogEntry`, the two that carry app
     * contributions. The stored shapes and the create payload list their keys explicitly, so a
     * stored type still has no `title`.
     */
    title: z.string().meta({ description: 'Display title. Defaults to `name` or `id`.' }).optional(),
};

/**
 * Audit fields as a STORED type publishes them: written by the server on every save, so always
 * present and documented.
 */
const storedAuditFields = {
    updated_by: z.string().meta({ description: 'Identifier of the user who last modified the object' }),
    created_by: z.string().meta({ description: 'Identifier of the user who created the object' }),
    created_at: z.string().meta({ description: 'ISO timestamp of when the object was created' }),
    updated_at: z.string().meta({ description: 'ISO timestamp of when the object was last updated' }),
};

/**
 * Audit fields as the CATALOG publishes them: optional, because a catalog entry may be an in-code
 * type contributed by a plugin, which nobody created and nobody has modified. This difference is the
 * reason the catalog has its own component rather than reusing `ContentObjectTypeItem`.
 */
const catalogAuditFields = {
    updated_by: z.string().optional(),
    created_by: z.string().optional(),
    created_at: z.string().optional(),
    updated_at: z.string().optional(),
};

export const ContentObjectTypeCatalogEntrySchema = z
    .strictObject({
        ...contentTypeFields,
        ...catalogAuditFields,
        edit_revision: EditRevisionSchema.optional().meta({
            description: 'Stored-resource revision. Omitted for app-contributed in-code types.',
        }),
        ref_type: z.enum(['stored', 'incode']).meta({
            description: 'Whether this catalog entry comes from stored project data or an in-code app/system provider.',
        }),
    })
    .meta({ id: 'ContentObjectTypeCatalogEntry' });

export const ContentObjectTypeCatalogEntryArraySchema = z
    .array(ContentObjectTypeCatalogEntrySchema)
    .meta({ id: 'ContentObjectTypeCatalogEntryArray' });

/**
 * A stored content type, in the order it is published.
 *
 * `ContentObjectTypeItem` and `ContentObjectType` are two component names for this one shape — the
 * API has always published both bodies in full. They are built from this shape rather than one from
 * the other, because `.meta({ id })` on a schema that already carries an id produces a `$ref` to the
 * first rather than a second body, which would change the published document.
 */
const storedContentTypeShape = {
    id: contentTypeFields.id,
    edit_revision: EditRevisionSchema,
    name: contentTypeFields.name,
    description: contentTypeFields.description,
    tags: contentTypeFields.tags,
    nature: contentTypeFields.nature,
    relationship: contentTypeFields.relationship,
    subject: contentTypeFields.subject,
    ...storedAuditFields,
    status: contentTypeFields.status,
    is_chunkable: contentTypeFields.is_chunkable,
    intake: contentTypeFields.intake,
    editing: contentTypeFields.editing,
    table_layout: contentTypeFields.table_layout,
    object_schema: contentTypeFields.object_schema,
    strict_mode: contentTypeFields.strict_mode,
};

export const ContentObjectTypeItemSchema = z.strictObject(storedContentTypeShape).meta({ id: 'ContentObjectTypeItem' });

export const ContentObjectTypeItemArraySchema = z
    .array(ContentObjectTypeItemSchema)
    .meta({ id: 'ContentObjectTypeItemArray' });

/*
 * The three shapes below were once derived from mapped types: `InCodeTypeDefinition` was published
 * as `Pick_ContentObjectTypeItem_id_name_...`, and `ContentObjectType` and
 * `CreateContentObjectTypePayload` were an `extends` and an `Omit<>` over it. A mapped type over a
 * canonical alias resolves to `{}`, so they are authored — and composed, so they cannot drift.
 */
export const InCodeTypeDefinitionSchema = z.strictObject(contentTypeFields).meta({ id: 'InCodeTypeDefinition' });

export const CreateContentObjectTypePayloadSchema = z
    .strictObject({
        status: contentTypeFields.status,
        is_chunkable: contentTypeFields.is_chunkable,
        intake: contentTypeFields.intake,
        editing: contentTypeFields.editing,
        table_layout: contentTypeFields.table_layout,
        object_schema: contentTypeFields.object_schema,
        strict_mode: contentTypeFields.strict_mode,
        name: z.string().min(1).meta({ description: 'Human-readable name or title' }),
        description: contentTypeFields.description,
        tags: contentTypeFields.tags,
        nature: contentTypeFields.nature,
        relationship: contentTypeFields.relationship,
        subject: contentTypeFields.subject,
    })
    .meta({ id: 'CreateContentObjectTypePayload' });

/**
 * The update payload, which is the create payload with nothing required.
 *
 * `PUT /types/:typeId` published `CreateContentObjectTypePayload` — including its `required: ['name']`
 * — while every caller has always sent a single field: the type editor sends `{ object_schema }`,
 * `{ editing }` or `{ intake }`, and the `create_or_update_object_type` agent tool sends whatever the
 * model changed. Nothing enforced the document, so the disagreement was invisible; enforcing it made
 * the documented contract reject the only shape anyone sends.
 *
 * So this is a correction to the document rather than a new restriction on callers: an update names
 * the fields it changes, which is what `.partial()` says and what the handler has always done. The
 * property order is the create payload's, so the generated clients' argument order does not move.
 */
export const UpdateContentObjectTypePayloadSchema = CreateContentObjectTypePayloadSchema.partial()
    .extend({ expected_edit_revision: ExpectedEditRevisionSchema })
    .meta({
        id: 'UpdateContentObjectTypePayload',
        description:
            'Fields to change on a content object type. Only fields present are written; ' +
            'expected_edit_revision prevents overwriting a concurrent edit.',
    });

export const ContentObjectTypeSchema = z.strictObject(storedContentTypeShape).meta({ id: 'ContentObjectType' });

/**
 * The content-type listing query contracts, composed from one paging shape for the same reason the
 * type shapes above are: the four catalog routes and the stored listing share `layout`, `schema`,
 * `limit` and `offset` verbatim, and the two that drifted apart would drift silently.
 *
 * `layout` and `schema` select which of the two heavy columns come back, so they are projection
 * switches rather than filters — which is why they read as booleans on every one of these routes.
 */
const contentTypeListingFields = {
    layout: z.boolean().optional(),
    schema: z.boolean().optional(),
    limit: PageCountSchema.optional(),
    offset: PageCountSchema.optional(),
};

export const ContentObjectTypeCatalogQuerySchema = z
    .strictObject({
        tag: z.string().optional(),
        nature: ContentObjectTypeNatureSchema.optional(),
        ...contentTypeListingFields,
    })
    .meta({ id: 'ContentObjectTypeCatalogQuery' });

export const ContentObjectTypeListQuerySchema = z
    .strictObject({
        name: z.string().optional(),
        chunkable: z.boolean().optional(),
        nature: ContentObjectTypeNatureSchema.optional(),
        ...contentTypeListingFields,
    })
    .meta({ id: 'ContentObjectTypeListQuery' });
