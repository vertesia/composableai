import { z } from 'zod';
import { MarkdownRenditionFormat } from '../store/store.js';
import { WorkflowExecutionStatusValues } from '../store/workflow.js';
import { InteractionExecutionConfigurationSchema } from './store.js';

/** Zod's `.nullable()` emits `anyOf`; this annotation preserves the published type-array form. */
const nullableStringSchema: z.ZodType<string | null> = z.any().meta({ type: ['string', 'null'] });

export const WorkflowExecutionStatusSchema = z
    .enum(WorkflowExecutionStatusValues)
    .meta({ id: 'WorkflowExecutionStatus' });

export const GroundedExtractionRequestSchema = z
    .strictObject({
        schema: z
            .looseObject({})
            .meta({ description: 'JSON schema describing the data to extract. Takes precedence over type_ref.' })
            .optional(),
        type_ref: z
            .string()
            .meta({ description: 'Content type id or catalog ref whose object_schema drives the extraction.' })
            .optional(),
        interaction_name: z
            .string()
            .meta({ deprecated: true, description: 'Deprecated and ignored: Opton IDP does not run an interaction.' })
            .optional(),
        max_pages: z.number().meta({ description: 'Maximum number of pages to process.' }).optional(),
        force_ocr: z
            .boolean()
            .meta({
                deprecated: true,
                description: 'Deprecated and ignored: Opton IDP detects the pages that need OCR.',
            })
            .optional(),
        refresh_ocr: z
            .boolean()
            .meta({
                deprecated: true,
                description: 'Deprecated and ignored: Opton IDP reads the document again on each run.',
            })
            .optional(),
        use_vision: z
            .boolean()
            .meta({ deprecated: true, description: 'Deprecated and ignored: Opton IDP always reads the page images.' })
            .optional(),
        grid_cell_pt: z
            .number()
            .meta({ deprecated: true, description: 'Deprecated and ignored: Opton IDP locates values without a grid.' })
            .optional(),
        raster_mode: z
            .enum(['vision', 'ocr'])
            .meta({
                deprecated: true,
                description: 'Deprecated and ignored: Opton IDP reads scans from the page image.',
            })
            .optional(),
        window_pages: z
            .number()
            .meta({
                deprecated: true,
                description: 'Deprecated and ignored: Opton IDP splits long documents on its own.',
            })
            .optional(),
        agentic_extraction: z
            .boolean()
            .meta({
                deprecated: true,
                description: 'Deprecated and ignored: Opton IDP reads long documents without an agent.',
            })
            .optional(),
        extract_agent: z
            .string()
            .meta({ deprecated: true, description: 'Deprecated and ignored: Opton IDP does not run an agent.' })
            .optional(),
        update_properties: z
            .boolean()
            .meta({ description: "Update the object's properties with the extracted data. Default: true." })
            .optional(),
        config: InteractionExecutionConfigurationSchema.meta({
            deprecated: true,
            description: 'Deprecated and ignored: use opton_tier to choose the model.',
        }).optional(),
        hard_config: InteractionExecutionConfigurationSchema.meta({
            deprecated: true,
            description: 'Deprecated and ignored: use opton_tier to choose the model.',
        }).optional(),
        hardness_threshold: z
            .number()
            .meta({ deprecated: true, description: 'Deprecated and ignored: use confidence_threshold.' })
            .optional(),
        review_config: InteractionExecutionConfigurationSchema.meta({
            deprecated: true,
            description: 'Deprecated and ignored: Opton IDP verifies its own output.',
        }).optional(),
        review_threshold: z
            .number()
            .meta({ deprecated: true, description: 'Deprecated and ignored: use confidence_threshold.' })
            .optional(),
        coverage_review_threshold: z
            .number()
            .meta({ deprecated: true, description: 'Deprecated and ignored: use confidence_threshold.' })
            .optional(),
        force_review: z
            .boolean()
            .meta({ deprecated: true, description: 'Deprecated and ignored: Opton IDP verifies its own output.' })
            .optional(),
        operator_instructions: z
            .string()
            .meta({
                description:
                    'Free-text guidance that steers the extraction, e.g. "part numbers are in the third column; some line items wrap onto the next row".',
            })
            .optional(),
        user_prompt: z
            .string()
            .meta({ deprecated: true, description: 'Deprecated and ignored: the interactive assistant was removed.' })
            .optional(),
        opton_tier: z
            .enum(['auto', 'eco', 'standard', 'plus', 'mini', 'small'])
            .meta({ description: 'Opton tier that reads the document. Default: standard.' })
            .optional(),
        sovereign: z
            .boolean()
            .meta({ description: 'Require sovereign in-region execution, with no fallback outside the region.' })
            .optional(),
        confidence_threshold: z
            .number()
            .min(0)
            .max(1)
            .meta({
                description:
                    'Per-field calibrated confidence floor (0..1, default 0.8) below which the document verdict becomes needs_review.',
            })
            .optional(),
    })
    .meta({
        id: 'GroundedExtractionRequest',
        description:
            "Request body to start a grounded extraction on a content object. All fields are optional: with none set, the object's own content-type schema drives the extraction with default models and settings.",
    });

export const GroundedVerificationBreakdownSchema = z
    .strictObject({
        total: z.number().meta({ description: 'Number of extracted values. Fields left empty do not count.' }),
        digitally_verified: z.number().meta({
            description:
                "Values matched against the document's text (digital layer or OCR), or set by a person in the review.",
        }),
        ai_verified: z.number().meta({ description: 'Values a second model confirmed against the page image.' }),
        unverified: z
            .number()
            .meta({ description: 'Values read from the document but neither text-matched nor confirmed.' }),
    })
    .meta({
        id: 'GroundedVerificationBreakdown',
        description:
            "How each extracted value was verified. Two kinds, both trustworthy: digitally verified (matched the document's text — digital layer or OCR) and AI verified (a second model confirmed it against the page image — the primary signal for scanned or handwritten content, which has no text layer to match).",
    });

export const GroundedExtractionVerdictSchema = z.enum(['good_to_go', 'needs_review']).meta({
    id: 'GroundedExtractionVerdict',
    description:
        'Document-level trust verdict for a grounded extraction. `good_to_go` means the extracted content can be used without a human check; `needs_review` means a human should verify it, for example because one field is below the confidence threshold. One uncertain field is enough: the verdict is not an average.',
});

export const GroundedFieldProvenanceSchema = z
    .enum(['exact_text', 'ocr', 'image_read', 'page_only', 'verifier_patched', 'inferred', 'human_edited'])
    .meta({
        id: 'GroundedFieldProvenance',
        description:
            'Where an extracted value comes from: the text of the document (`exact_text`), its OCR (`ocr`), the page image (`image_read`), a page without an exact place (`page_only`), a correction of the verifier (`verifier_patched`), no source in the document (`inferred`) or a person (`human_edited`).',
    });

export const GroundedFieldEvidenceSchema = z
    .strictObject({
        page: z.int32().min(1).meta({ description: 'Page the value is on, from 1.' }).optional(),
        bb_norm: z
            .array(z.number())
            .min(4)
            .max(4)
            .meta({
                description:
                    'Place of the value on the page: [x, y, width, height] from its top left corner, as fractions of its width and height.',
            })
            .optional(),
        excerpt: z.string().meta({ description: 'Text of the document at this place.' }).optional(),
    })
    .meta({
        id: 'GroundedFieldEvidence',
        description: 'A place in the document that supports an extracted value.',
    });

export const GroundedExtractionFieldSchema = z
    .strictObject({
        path: z.string().meta({ description: 'Readable path of the field, e.g. line_items[2].unit_price.' }),
        confidence: z.number().meta({ description: 'Calibrated confidence in [0,1].' }),
        provenance: GroundedFieldProvenanceSchema,
        needs_review: z.boolean().meta({ description: 'True when a person should check this field.' }).optional(),
        disputed: z.boolean().meta({ description: 'True when two readings of the field disagreed.' }).optional(),
        reviewed: z
            .boolean()
            .meta({ description: 'True when a second model or a person confirmed or corrected the value.' })
            .optional(),
        evidence: z.array(GroundedFieldEvidenceSchema),
    })
    .meta({
        id: 'GroundedExtractionField',
        description: 'What is known about one extracted value: its confidence, its origin and its places.',
    });

export const DocProcessorOutputFormatSchema = z
    .literal('markdown')
    .meta({ id: 'DocProcessorOutputFormat', description: 'Output format for document processing workflows' });

export const DocAnalyzerProgressStatusSchema = z
    .strictObject({
        total: z.number(),
        processed: z.number(),
        success: z.number(),
        failed: z.number(),
    })
    .meta({ id: 'DocAnalyzerProgressStatus' });

export const DocumentProcessingPhaseSchema = z
    .enum(['markdown', 'grounded_extraction'])
    .meta({ id: 'DocumentProcessingPhase' });

export const DocumentPrepOptionsSchema = z
    .object({
        features: z.array(z.string()).optional(),
        debug: z.boolean().optional(),
        output_format: DocProcessorOutputFormatSchema.optional(),
    })
    .catchall(z.unknown())
    .meta({ id: 'DocumentPrepOptions' });

export const GroundedExtractionResultResponseSchema = z
    .strictObject({
        object_id: z.string(),
        data: z.looseObject({}).meta({ description: 'The extracted data, shaped by the requested schema.' }),
        verdict: GroundedExtractionVerdictSchema.meta({ description: 'Document-level trust verdict.' }).optional(),
        verdict_reason: z.string().meta({ description: 'One-sentence rationale for the verdict.' }).optional(),
        confidence: z.number().meta({ description: 'Mean confidence of the fields in [0,1].' }).optional(),
        confidence_threshold: z
            .number()
            .meta({ description: 'Confidence below which a field needs a review.' })
            .optional(),
        tier: z.string().meta({ description: 'Opton tier that read the document.' }).optional(),
        generated_at: z
            .string()
            .meta({ format: 'date-time', description: 'When the document was extracted.' })
            .optional(),
        review_fields: z
            .array(z.string())
            .meta({
                description:
                    'JSON pointers (RFC 6901) of the fields to review, including required fields the document did not give.',
            })
            .optional(),
        fields: z
            .record(z.string(), GroundedExtractionFieldSchema)
            .meta({
                description:
                    'Confidence, origin and places of every extracted field, by JSON pointer (RFC 6901) into data. Absent for a document extracted before Opton IDP.',
            })
            .optional(),
        verification: GroundedVerificationBreakdownSchema.meta({ description: 'Per-value verification breakdown.' }),
        review: z
            .strictObject({
                assessment: z.enum(['complete', 'issues_found']),
                summary: z.string().optional(),
                corrections_applied: z.number().optional(),
            })
            .meta({
                deprecated: true,
                description:
                    'Deprecated. Outcome of the legacy review pass. Only documents extracted before Opton IDP have it.',
            })
            .optional(),
        result_url: nullableStringSchema
            .meta({
                description: 'Signed download URL for the full grounded-extraction.json (data + citations + boxes).',
            })
            .optional(),
    })
    .meta({
        id: 'GroundedExtractionResultResponse',
        description:
            'Completed grounded extraction result: the extracted data with its trust verdict, the confidence and places of each field, and a download URL for the full artifact.',
    });

export const DocAnalyzerProgressSchema = z
    .strictObject({
        phase: DocumentProcessingPhaseSchema.optional(),
        pages: DocAnalyzerProgressStatusSchema,
        images: DocAnalyzerProgressStatusSchema,
        tables: DocAnalyzerProgressStatusSchema,
        visuals: DocAnalyzerProgressStatusSchema,
        started_at: z.number().optional(),
        percent: z.number(),
        output_format: DocProcessorOutputFormatSchema.meta({
            description: 'The output format being used for processing.',
        }).optional(),
    })
    .meta({ id: 'DocAnalyzerProgress' });

export const DocAnalyzeRunStatusResponseSchema = z
    .strictObject({
        workflow_id: nullableStringSchema,
        workflow_run_id: nullableStringSchema,
        status: WorkflowExecutionStatusSchema,
        phase: DocumentProcessingPhaseSchema.optional(),
        progress: DocAnalyzerProgressSchema.optional(),
        output_format: DocProcessorOutputFormatSchema.meta({
            description: 'The output format being used for processing.',
        }).optional(),
    })
    .meta({ id: 'DocAnalyzeRunStatusResponse', description: 'Represents a document analysis run status' });

export const MarkdownRenditionFormatSchema = z.enum(MarkdownRenditionFormat).meta({ id: 'MarkdownRenditionFormat' });

export const PdfRenderingMetadataSchema = z
    .strictObject({
        document_id: z.string().meta({ description: 'Document ID to display in footer' }).optional(),
        agent_name: z.string().meta({ description: 'Agent name that generated the document' }).optional(),
        agent_run_id: z.string().meta({ description: 'Agent run ID to display in footer' }).optional(),
        subtitle: z.string().meta({ description: 'Document subtitle' }).optional(),
        author: z.array(z.string()).meta({ description: 'Document author(s)' }).optional(),
        date: z
            .string()
            .meta({ description: 'Document date (displayed in header and title page; defaults to today if omitted)' })
            .optional(),
    })
    .meta({ id: 'PdfRenderingMetadata', description: 'Metadata for PDF rendering (displayed in header/footer)' });

export const RenderMarkdownPayloadSchema = z
    .strictObject({
        format: MarkdownRenditionFormatSchema.meta({ description: 'Output format' }),
        object_id: z.string().meta({ description: 'Object ID to render (mutually exclusive with content)' }).optional(),
        content: z
            .string()
            .meta({ description: 'Inline markdown content to render (mutually exclusive with object_id)' })
            .optional(),
        title: z
            .string()
            .meta({ description: 'Document title (used for filename when using inline content)' })
            .optional(),
        template_url: z
            .string()
            .meta({ description: 'URL to a template file for pandoc (DOCX reference doc or LaTeX template)' })
            .optional(),
        template_logo_url: z
            .string()
            .meta({ description: 'Optional logo URL for template variable `logo-path` (studio-hosted URL)' })
            .optional(),
        template_path: z
            .string()
            .meta({ description: 'Template file via artifact:/store: protocol (takes precedence over template_url)' })
            .optional(),
        logo_path: z
            .string()
            .meta({ description: 'Logo file via artifact:/store: protocol (takes precedence over template_logo_url)' })
            .optional(),
        use_default_template: z
            .boolean()
            .meta({ description: 'Use Vertesia default template if no template_url provided (default: true for pdf)' })
            .optional(),
        pandoc_options: z.array(z.string()).meta({ description: 'Additional pandoc command-line options' }).optional(),
        artifact_run_id: z.string().meta({ description: 'Run ID for resolving artifact: and image: URLs' }).optional(),
        metadata: PdfRenderingMetadataSchema.meta({
            description: 'Document metadata for PDF footer/header',
        }).optional(),
        template_data_source: z
            .string()
            .meta({
                description:
                    'Source reference for auto-wired template data: `store:<objectId>` or `artifact:<path-to-json>`',
            })
            .optional(),
        output_path: z.string().meta({ description: 'Custom upload path for the rendered output' }).optional(),
    })
    .meta({
        id: 'RenderMarkdownPayload',
        description: 'Payload for rendering markdown to PDF or DOCX. Either object_id OR content must be provided.',
    });

export const RenderMarkdownStartResponseSchema = z
    .strictObject({
        workflow_id: nullableStringSchema,
        workflow_run_id: nullableStringSchema,
        status: WorkflowExecutionStatusSchema,
        format: MarkdownRenditionFormatSchema.meta({ description: 'Requested output format' }),
    })
    .meta({
        id: 'RenderMarkdownStartResponse',
        description:
            'Initial response when starting a markdown rendering workflow. Clients should poll status using workflow_id/workflow_run_id.',
    });

export const RenderMarkdownStatusResponseSchema = z
    .strictObject({
        workflow_id: nullableStringSchema,
        workflow_run_id: nullableStringSchema,
        status: WorkflowExecutionStatusSchema,
        format: MarkdownRenditionFormatSchema.meta({ description: 'Requested output format (if known)' }).optional(),
        download_url: z.string().meta({ description: 'Download URL for completed output' }).optional(),
        file_uri: z.string().meta({ description: 'File URI in storage for completed output' }).optional(),
        error: z.string().meta({ description: 'Error details for failed/terminated runs' }).optional(),
        warnings: z
            .array(z.string())
            .meta({ description: 'Content left out of a completed output, such as an image that was not embedded' })
            .optional(),
    })
    .meta({
        id: 'RenderMarkdownStatusResponse',
        description: 'Polled status response for markdown rendering workflow.',
    });

// A plain `object`, like every other query component: a query that is not listed as strict already
// accepts unrelated parameters, so `looseObject` would only publish an openness nobody chose.
export const RenderMarkdownStatusQuerySchema = z.object({
    workflow_id: z.string(),
    workflow_run_id: z.string(),
});
