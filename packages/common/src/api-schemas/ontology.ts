import { z } from 'zod';
import { MAX_COMPARTMENTS, MAX_SENSITIVITY_LEVELS } from '../ontology.js';

/** The identifier shape of a compartment and of a sensitivity key: lowercase, safe as an index term and in a prompt. */
const SlugSchema = z
    .string()
    .max(64)
    .regex(/^[a-z0-9]+(?:[-_][a-z0-9]+)*$/);

export const OntologyModeSchema = z.enum(['onboarding', 'ongoing', 'paused']).meta({
    id: 'OntologyMode',
    description:
        'onboarding applies safe discoveries on its own, ongoing only queues proposals, paused does neither. ' +
        'Nothing runs in any mode while curation is disabled.',
});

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
                    'the ones every reader of a document with these compartments may read too. Passing an empty array ' +
                    'through @vertesia/client maps to exclude_compartments=true so compartmented documents are excluded.',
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

export const OntologySummaryTypeSchema = z
    .strictObject({
        id: z.string(),
        name: z.string(),
        description: z.string().optional(),
        document_count: z.number().int().min(0),
        known_values: z.array(OntologyFieldKnownValuesSchema),
    })
    .meta({ id: 'OntologySummaryType' });

export const OntologySummaryClassificationSchema = z
    .strictObject({
        sensitivity_levels: z.array(SensitivityLevelDefinitionSchema).min(1).max(MAX_SENSITIVITY_LEVELS),
        compartments: z.array(CompartmentDefinitionSchema).max(MAX_COMPARTMENTS).meta({
            description:
                'Compartments visible to the caller. Restricted callers see only compartments present in documents they may read.',
        }),
    })
    .meta({ id: 'OntologySummaryClassification' });

export const OntologySummaryResponseSchema = z
    .strictObject({
        mode: OntologyModeSchema,
        documents: OntologyDocumentCountsSchema,
        types: z.array(OntologySummaryTypeSchema),
        classification: OntologySummaryClassificationSchema,
    })
    .meta({ id: 'OntologySummaryResponse' });
