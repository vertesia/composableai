import { z } from 'zod';
import {
    MAX_CLASSIFICATION_DIRECTIONS_LENGTH,
    MAX_CLASSIFICATION_RULES,
    MAX_COMPARTMENTS,
    MAX_SENSITIVITY_LEVELS,
} from '../ontology.js';

const HashSchema = z.string().regex(/^[a-f0-9]{64}$/);
/** The identifier shape of a compartment and of a sensitivity key: lowercase, safe as an index term and in a prompt. */
const SlugSchema = z
    .string()
    .max(64)
    .regex(/^[a-z0-9]+(?:[-_][a-z0-9]+)*$/);
const JsonObjectSchema = z.record(z.string(), z.unknown());

export const OntologyModeSchema = z.enum(['onboarding', 'ongoing', 'paused']).meta({
    id: 'OntologyMode',
    description:
        'onboarding applies safe discoveries on its own, ongoing only queues proposals, paused does neither. ' +
        'Nothing runs in any mode while auto_enabled is false.',
});

export const TypeManagementModeSchema = z.enum(['auto_provisional', 'auto', 'user', 'code']).meta({
    id: 'TypeManagementMode',
    description: 'Who owns a content type. The curator never changes a type owned by a user or by code.',
});

export const ClassificationManagementModeSchema = z
    .enum(['auto', 'user', 'code'])
    .meta({ id: 'ClassificationManagementMode' });

export const SensitivityLevelDefinitionSchema = z
    .strictObject({
        level: z.number().int().min(0).max(100),
        key: SlugSchema,
        label: z.string().min(1).max(100),
        description: z.string().max(1000),
    })
    .meta({ id: 'SensitivityLevelDefinition' });

export const CompartmentDefinitionSchema = z
    .strictObject({
        slug: SlugSchema,
        label: z.string().min(1).max(100),
        description: z.string().max(1000),
        aliases: z.array(z.string().min(1).max(100)).max(20).optional(),
    })
    .meta({ id: 'CompartmentDefinition' });

export const ClassificationRuleSchema = z
    .strictObject({
        id: z.string().min(1).max(100),
        match_type: z
            .string()
            .min(1)
            .max(200)
            .optional()
            .meta({ description: 'Content type ID or name the rule applies to.' }),
        match_location_prefix: z
            .string()
            .min(1)
            .max(1024)
            .optional()
            .meta({ description: 'Folder the rule applies to, including its subfolders.' }),
        min_sensitivity: z.number().int().min(0).max(100).optional(),
        compartments: z.array(SlugSchema).max(20).optional(),
        rationale: z.string().max(1000).optional(),
        source: z.enum(['auto', 'user']),
    })
    .meta({ id: 'ClassificationRule' });

export const ClassificationPolicySchema = z
    .strictObject({
        management: ClassificationManagementModeSchema,
        policy_hash: HashSchema,
        directions: z.string().max(MAX_CLASSIFICATION_DIRECTIONS_LENGTH),
        sensitivity_levels: z.array(SensitivityLevelDefinitionSchema).min(1).max(MAX_SENSITIVITY_LEVELS),
        compartments: z.array(CompartmentDefinitionSchema).max(MAX_COMPARTMENTS),
        rules: z.array(ClassificationRuleSchema).max(MAX_CLASSIFICATION_RULES),
    })
    .meta({ id: 'ClassificationPolicy' });

export const OntologyProposalKindSchema = z
    .enum([
        'create_type',
        'refine_type',
        'promote_enum',
        'add_enum_values',
        'normalize_values',
        'add_compartment',
        'add_sensitivity_level',
        'add_classification_rule',
        'refine_classification_directions',
    ])
    .meta({ id: 'OntologyProposalKind' });

export const OntologyProposalStatusSchema = z
    .enum(['pending', 'accepted', 'dismissed'])
    .meta({ id: 'OntologyProposalStatus' });

const EvidenceDocIdsSchema = z.array(z.string().min(1).max(64)).max(50);

export const OntologyProposalSchema = z
    .strictObject({
        id: z.string().min(1).max(100),
        kind: OntologyProposalKindSchema,
        status: OntologyProposalStatusSchema,
        title: z.string().max(300),
        rationale: z.string().max(4000),
        target_type_id: z.string().optional(),
        target_field: z.string().optional(),
        payload: JsonObjectSchema,
        evidence_doc_ids: EvidenceDocIdsSchema,
        hit_count: z.number().int().min(0).meta({ description: 'Curations that made the same proposal.' }),
        created_at: z.string(),
        resolved_at: z.string().optional(),
    })
    .meta({ id: 'OntologyProposal' });

export const OntologyKnownValueSchema = z
    .strictObject({ value: z.string(), count: z.number().int().min(0) })
    .meta({ id: 'OntologyKnownValue' });

export const OntologyFieldKnownValuesSchema = z
    .strictObject({
        field: z.string(),
        cardinality: z.number().int().min(0),
        values: z.array(OntologyKnownValueSchema),
    })
    .meta({ id: 'OntologyFieldKnownValues' });

export const OntologyKnownValuesQuerySchema = z
    .strictObject({
        type_id: z.string().min(1).max(200).optional().meta({
            description: 'Content type to read the field values of. Omit it to read the project compartments only.',
        }),
        max_sensitivity: z
            .number()
            .int()
            .min(0)
            .max(100)
            .optional()
            .meta({
                description:
                    'Read values from documents classified at this sensitivity level or below. Documents not yet ' +
                    'classified are left out, unless include_unclassified is true.',
            }),
        include_unclassified: z.boolean().optional().meta({
            description: 'With max_sensitivity, also read values from documents not yet classified.',
        }),
        compartments: z
            .array(z.string().min(1).max(200))
            .max(MAX_COMPARTMENTS)
            .optional()
            .meta({
                description:
                    'Read values only from documents without compartments, or whose compartments include all of these: ' +
                    'the ones every reader of a document with these compartments may read too.',
            }),
        exclude_compartments: z.boolean().optional().meta({
            description: 'Leave out every document that has a compartment.',
        }),
    })
    .meta({ id: 'OntologyKnownValuesQuery' });

export const OntologyKnownValuesResponseSchema = z
    .strictObject({
        type_id: z.string().optional(),
        type_name: z.string().optional(),
        max_sensitivity: z.number().int().optional(),
        document_count: z.number().int().min(0),
        fields: z.array(OntologyFieldKnownValuesSchema),
        compartments: z.array(OntologyKnownValueSchema),
        generated_at: z.string(),
    })
    .meta({ id: 'OntologyKnownValuesResponse' });

export const OntologyTypeSnapshotSchema = z
    .strictObject({
        id: z.string(),
        name: z.string(),
        description: z.string().optional(),
        status: z.string().optional(),
        edit_revision: z.number().int().optional(),
        management: TypeManagementModeSchema,
        schema_hash: HashSchema,
        refinement_count: z.number().int().min(0),
        document_count: z.number().int().min(0),
        object_schema: JsonObjectSchema.optional(),
        known_values: z.array(OntologyFieldKnownValuesSchema),
    })
    .meta({ id: 'OntologyTypeSnapshot' });

export const OntologyGuardrailsSchema = z
    .strictObject({
        onboarding_budget_usd: z.number().min(0),
        auto_type_limit: z.number().int().min(0),
        max_auto_fields: z.number().int().min(0),
        bulk_hold_threshold: z.number().int().min(0),
    })
    .meta({ id: 'OntologyGuardrails' });

export const OntologyCuratorStatsSchema = z
    .strictObject({
        docs_processed: z.number().int().min(0),
        docs_processed_since_curation: z.number().int().min(0),
        total_curations: z.number().int().min(0),
        last_curated_at: z.string().optional(),
        estimated_spend_usd: z.number().min(0).meta({
            description: 'Recorded cost of the intake runs since onboarding started, read at the last curation.',
        }),
        held_object_count: z.number().int().min(0),
    })
    .meta({ id: 'OntologyCuratorStats' });

export const OntologyDocumentCountsSchema = z
    .strictObject({
        total: z.number().int().min(0),
        untyped: z.number().int().min(0),
        by_sensitivity: z.array(
            z.strictObject({
                level: z.number().int().optional().meta({ description: 'Omitted for unclassified documents.' }),
                count: z.number().int().min(0),
            }),
        ),
        compartments: z.array(OntologyKnownValueSchema),
    })
    .meta({ id: 'OntologyDocumentCounts' });

export const OntologySnapshotQuerySchema = z
    .strictObject({
        view: z.enum(['full', 'state']).optional().meta({
            description: 'state returns the mode and the classification policy without reading types or documents.',
        }),
    })
    .meta({ id: 'OntologySnapshotQuery' });

export const OntologySnapshotResponseSchema = z
    .strictObject({
        mode: OntologyModeSchema,
        auto_enabled: z.boolean(),
        guardrails: OntologyGuardrailsSchema,
        documents: OntologyDocumentCountsSchema,
        types: z.array(OntologyTypeSnapshotSchema),
        classification: ClassificationPolicySchema,
        pending_proposal_count: z.number().int().min(0),
        pending_proposals: z.array(OntologyProposalSchema).meta({
            description: 'Empty for callers who cannot read every document, because proposals quote documents.',
        }),
        curator: OntologyCuratorStatsSchema,
    })
    .meta({ id: 'OntologySnapshotResponse' });
