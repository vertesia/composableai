import { AIModelSchema, ReasoningEffortSchema, TextFallbackOptionsSchema } from '@llumiverse/common/schemas';
import { z } from 'zod';
import { SupportedProviders } from '../environment.js';
import { StringValueMapSchema } from './files.js';

/**
 * Execution environments — the provider connections the studio executes interactions against.
 *
 * The provider vocabulary is the one place this file does not spell a list out: `SupportedProviders`
 * is llumiverse's `Providers` merged with the three studio-only virtual providers, and it is a value
 * (a `const` object) as well as a type, so `z.enum()` reads the members off it. Adding a provider on
 * either side reaches the document without anything here changing.
 */

export const SupportedProvidersSchema = z.enum(SupportedProviders).meta({ id: 'SupportedProviders' });

export const VirtualEnvEntrySchema = z.strictObject({ model: z.string() }).meta({ id: 'VirtualEnvEntry' });

export const LoadBalancingEnvEntryConfigSchema = z
    .strictObject({
        model: z.string(),
        weight: z.number(),
    })
    .meta({ id: 'LoadBalancingEnvEntryConfig' });

export const LoadBalancingEnvConfigSchema = z
    .strictObject({
        entries: z.array(LoadBalancingEnvEntryConfigSchema).optional(),
        failover: z.boolean().optional(),
    })
    .meta({ id: 'LoadBalancingEnvConfig', description: 'Custom configuration for virtual environments' });

export const MediatorEnvConfigSchema = z
    .strictObject({
        entries: z.array(VirtualEnvEntrySchema).optional(),
        max_concurrent_requests: z.number().optional(),
        // The model used to evaluate the responses. If not specified all entries mediate the
        // response and the best one is picked.
        mediators: z.array(VirtualEnvEntrySchema).optional(),
        model_options: TextFallbackOptionsSchema.optional(),
    })
    .meta({ id: 'MediatorEnvConfig' });

export const ModionOptimizationGoalSchema = z.enum(['eco', 'balanced', 'max']).meta({
    id: 'ModionOptimizationGoal',
    description:
        'Pareto optimization goal for Modion routing: `eco` minimizes cost and latency, `balanced` targets the ' +
        'quality-cost Pareto knee, and `max` maximizes quality.',
});

export const ModionRoutingTierSchema = z.enum(['fast', 'balanced', 'frontier']).meta({
    id: 'ModionRoutingTier',
    description: 'Capability and cost tier assigned to a Modion candidate entry.',
});

export const ModionTaskDomainSchema = z
    .enum(['factual', 'coding', 'doc_research', 'quant_math', 'writing', 'legal_security'])
    .meta({
        id: 'ModionTaskDomain',
        description:
            'Model-agnostic task domain signal emitted by a Modion router and matched against external candidate ' +
            'capability calibration.',
    });

export const ModionScorerSchema = z.enum(['heuristic_v0', 'logistic_v0', 'llm_v0']).meta({
    id: 'ModionScorer',
    description:
        'Scoring algorithm used by a Modion router environment to classify Turn-0 task difficulty, domain, and ' +
        'effort. `heuristic_v0` uses rule-based features; `logistic_v0` uses a calibrated CPU linear scorer; ' +
        '`llm_v0` uses a fast LLM router emitting `{ difficulty, domain, effort, confidence }` matched against ' +
        'org-level model calibration (failing open to `heuristic_v0`).',
});

export const ModionEnvEntryConfigSchema = z
    .strictObject({
        model: z.string().meta({
            description: 'Concrete backing model identifier in `{environment_id}/{model_id}` format.',
        }),
        profile_id: z
            .string()
            .meta({
                description:
                    'Optional InferenceProfile ID in the executing project whose model options and effort defaults ' +
                    'apply when this candidate is selected.',
            })
            .optional(),
        tier: ModionRoutingTierSchema.optional(),
        effort: ReasoningEffortSchema.optional(),
        priority: z
            .number()
            .meta({
                description: 'Tie-breaker priority within the same tier (higher is preferred).',
            })
            .optional(),
        cost_weight: z
            .number()
            .meta({
                description: 'Relative cost weight used by Pareto scoring when comparing candidates (default 1).',
            })
            .optional(),
        supports_multimodal: z
            .boolean()
            .meta({
                description: 'Optional explicit override indicating whether this candidate accepts multimodal inputs.',
            })
            .optional(),
        strengths: z
            .array(ModionTaskDomainSchema)
            .meta({
                description:
                    'Optional calibrated task-domain strengths for this candidate (e.g. `doc_research`, `coding`, ' +
                    '`legal_security`), overriding org/global domain priors.',
            })
            .optional(),
        difficulty_ceiling: z
            .number()
            .min(0)
            .max(1)
            .meta({
                description:
                    'Optional explicit maximum task difficulty (0..1) this candidate handles at parity, overriding ' +
                    'org-level Shadow Lab and global benchmark capability ceilings.',
            })
            .optional(),
    })
    .meta({ id: 'ModionEnvEntryConfig' });

export const ModionRoutingModeSchema = z.enum(['model_and_effort', 'effort_only']).meta({
    id: 'ModionRoutingMode',
    description:
        'Controls whether Modion modulates both model selection and reasoning effort (`model_and_effort`, default) ' +
        'or pins a single backing model and modulates only its Turn-0 reasoning effort (`effort_only`).',
});

export const ModionEnvConfigSchema = z
    .strictObject({
        mode: ModionRoutingModeSchema.optional(),
        entries: z.array(ModionEnvEntryConfigSchema).optional(),
        goal: ModionOptimizationGoalSchema.optional(),
        default_model: z
            .string()
            .meta({
                description:
                    'Fallback candidate model (`{environment_id}/{model_id}`) used when scoring fails or no ' +
                    'candidate matches.',
            })
            .optional(),
        failover: z.boolean().optional(),
        scorer: ModionScorerSchema.optional(),
        router_model: z
            .string()
            .meta({
                description:
                    'Optional backing model (`{environment_id}/{model_id}`) used as the Turn-0 classifier when ' +
                    '`scorer` is `llm_v0`. Defaults to the first `fast`-tier entry when omitted.',
            })
            .optional(),
        router_timeout_ms: z
            .number()
            .int()
            .min(200)
            .max(15_000)
            .meta({
                description:
                    'Timeout in milliseconds for the Turn-0 LLM router call before failing open to `heuristic_v0` ' +
                    '(default 4000).',
            })
            .optional(),
    })
    .meta({
        id: 'ModionEnvConfig',
        description: 'Configuration for dynamic Pareto-optimizing Modion router environments.',
    });

export const OpenAICompatibleApiSchema = z.enum(['responses', 'chat_completions']).meta({
    id: 'OpenAICompatibleApi',
    description:
        'The OpenAI API the environment calls: `responses` or `chat_completions`. Supported by OpenAI-compatible, ' +
        'OpenRouter, Groq, Together AI and xAI environments. When omitted, OpenAI-compatible and xAI environments ' +
        'call `responses`, and OpenRouter, Groq and Together AI environments call `chat_completions`.',
});

/**
 * `z.object().catchall()`, not `strictObject`: the component publishes `additionalProperties: {}`,
 * because the interface carried an index signature. Driver-specific settings are passed straight
 * through, so an environment for a provider this build has never heard of still round-trips.
 */
export const ExecutionEnvironmentSettingsSchema = z
    .object({
        default_headers: StringValueMapSchema.meta({
            description: 'Custom HTTP headers sent by OpenAI-compatible environments.',
        }).optional(),
        openai_api: OpenAICompatibleApiSchema.optional(),
    })
    .catchall(z.unknown())
    .meta({ id: 'ExecutionEnvironmentSettings' });

const environmentSettingsDescription =
    'Additional provider-specific settings passed through to the driver. For example, custom ' +
    'headers for Apigee-proxied endpoints.';

const environmentManagedDescription =
    'True when Vertesia manages this environment and supplies its inference credential. Only Vertesia ' +
    'staff can change its name, description, provider, endpoint or credential, or delete it, and its ' +
    'configuration and settings are locked; account administrators can still change its default model, ' +
    'enabled models and allowed projects. Absent on every other environment.';

/**
 * The fields a caller may both send and read back. Create adds nothing; update makes them all
 * optional; the read shape adds the server-owned identity and audit fields.
 */
const environmentWritableFields = {
    name: z.string(),
    provider: SupportedProvidersSchema,
    description: z.string().optional(),
    endpoint_url: z.string().optional(),
    default_model: z.string().optional(),
    enabled_models: z.array(AIModelSchema).optional(),
    /**
     * On the way in, the provider credential in clear. On the way out it is the MASKED value —
     * `apikey_hint` when one is stored, otherwise the key with its middle replaced — so this is not
     * a second name for a secret the read shape leaks. See `toEnvironmentResponse` in studio-server.
     */
    apiKey: z.string().optional(),
    config: z.unknown().optional(),
    settings: ExecutionEnvironmentSettingsSchema.meta({ description: environmentSettingsDescription }).optional(),
    allowed_projects: z.array(z.string()).optional(),
};

export const ExecutionEnvironmentCreatePayloadSchema = z
    .strictObject(environmentWritableFields)
    .meta({ id: 'ExecutionEnvironmentCreatePayload' });

export const ExecutionEnvironmentUpdatePayloadSchema = z
    .strictObject(environmentWritableFields)
    .partial()
    .meta({ id: 'ExecutionEnvironmentUpdatePayload' });

export const ExecutionEnvironmentSchema = z
    .strictObject({
        id: z.string(),
        name: z.string(),
        provider: SupportedProvidersSchema,
        description: z.string().optional(),
        endpoint_url: z.string().optional(),
        default_model: z.string().optional(),
        enabled_models: z.array(AIModelSchema).optional(),
        apiKey: z.string().optional(),
        apikey_hint: z
            .string()
            .meta({
                description:
                    'Hint showing first and last characters of the API key (e.g. "AKIA...3xQf"). Stored ' +
                    'alongside the encrypted key so the UI can display which key is configured.',
            })
            .optional(),
        config: z.unknown().optional(),
        settings: ExecutionEnvironmentSettingsSchema.meta({ description: environmentSettingsDescription }).optional(),
        account: z.string(),
        allowed_projects: z.array(z.string()).optional(),
        managed: z.boolean().meta({ description: environmentManagedDescription }).optional(),
        created_by: z.string(),
        updated_by: z.string(),
        created_at: z.string(),
        updated_at: z.string(),
    })
    .meta({ id: 'ExecutionEnvironment' });

export const ExecutionEnvironmentArraySchema = z
    .array(ExecutionEnvironmentSchema)
    .meta({ id: 'ExecutionEnvironmentArray' });

/**
 * The environment as an interaction's resolution result sees it — same fields as
 * {@link ExecutionEnvironmentSchema} minus the secret (`apiKey`, `apikey_hint`) and the
 * provider-specific `config`/`settings` blocks.
 *
 * No environment endpoint returns it; it has a component because `ResolvedInteractionExecutionInfo`
 * refs it, and a canonical component may not `$ref` a TypeScript-derived one.
 */
export const ExecutionEnvironmentRefSchema = z
    .strictObject({
        id: z.string(),
        name: z.string(),
        provider: SupportedProvidersSchema,
        enabled_models: z.array(AIModelSchema).optional(),
        default_model: z.string().optional(),
        endpoint_url: z.string().optional(),
        allowed_projects: z.array(z.string()).optional(),
        managed: z.boolean().meta({ description: environmentManagedDescription }).optional(),
        account: z.string(),
        created_by: z.string(),
        updated_by: z.string(),
        created_at: z.string(),
        updated_at: z.string(),
    })
    .meta({ id: 'ExecutionEnvironmentRef' });

export const MigrateInteractionsPayloadSchema = z
    .strictObject({
        new_env_id: z.string().meta({ description: 'The new environment ID to set on the interactions.' }),
        new_model_id: z.string().meta({ description: 'The new model ID to set on the interactions.' }),
        interaction_ids: z
            .array(z.string())
            .meta({ description: 'Draft interaction IDs to migrate to the new environment and model.' }),
    })
    .meta({ id: 'MigrateInteractionsPayload' });

export const MigrateInteractionsResultSchema = z
    .strictObject({
        matched_count: z.number(),
        modified_count: z.number(),
    })
    .meta({ id: 'MigrateInteractionsResult' });

export const ExecutionEnvironmentConfigUpdatePayloadSchema = z
    .strictObject({
        enabled_models: z.array(AIModelSchema).optional(),
        config: z.union([MediatorEnvConfigSchema, LoadBalancingEnvConfigSchema, ModionEnvConfigSchema]).optional(),
    })
    .meta({ id: 'ExecutionEnvironmentConfigUpdatePayload' });

export const EnableEnvironmentModelPayloadSchema = z
    .strictObject({
        model_id: z
            .string()
            .meta({ description: "Provider model ID to resolve from the environment's available model listing." }),
    })
    .meta({ id: 'EnableEnvironmentModelPayload' });

/**
 * `GET /environments`. Not published as a component body — a query schema is expanded into
 * parameters — so `?all=true` reaches the document as one boolean parameter.
 */
export const ListEnvironmentsQuerySchema = z
    .strictObject({ all: z.boolean().optional() })
    .meta({ id: 'ListEnvironmentsQuery' });

/**
 * Spend limits. An environment can carry two: one its account administrators set (a monthly limit
 * in USD), and one Vertesia sets on an environment it manages (a total, used by free trials, with an
 * optional end date). Inference on the environment is refused with HTTP 402 and the error code
 * `inference_spend_limit_reached` once either is reached. Spend is counted from the moment a limit
 * exists, when each call finishes: the cost the provider reported, else an estimate at list price.
 */
export const EnvironmentSpendLimitPayloadSchema = z
    .strictObject({
        monthly_limit_usd: z
            .number()
            .positive()
            .max(1_000_000)
            .meta({ description: 'The most the environment may spend in a calendar month (UTC), in US dollars.' }),
    })
    .meta({ id: 'EnvironmentSpendLimitPayload', description: "Set the account's monthly spend limit." });

export const EnvironmentSpendLimitReasonSchema = z.enum(['monthly', 'vertesia', 'expired']).meta({
    id: 'EnvironmentSpendLimitReason',
    description:
        'Which limit stops inference: `monthly`, the limit set by the account; `vertesia`, the limit Vertesia ' +
        'set on a managed environment; `expired`, the end date of that limit.',
});

export const EnvironmentVertesiaSpendLimitSchema = z
    .strictObject({
        limit_usd: z.number().meta({ description: 'The most Vertesia lets the environment spend, in US dollars.' }),
        spent_usd: z.number().meta({ description: 'What the environment spent against that limit.' }),
        expires_at: z
            .string()
            .meta({ format: 'date-time', description: 'When inference stops whatever the spend.' })
            .optional(),
    })
    .meta({ id: 'EnvironmentVertesiaSpendLimit', description: 'A limit Vertesia set on a managed environment.' });

export const EnvironmentSpendStatusSchema = z
    .strictObject({
        environment_id: z.string(),
        month: z.string().meta({ description: 'The current calendar month, `YYYY-MM` (UTC).' }),
        month_spent_usd: z.number().meta({
            description:
                'Spend this month since a limit was first set: provider-reported cost, else an estimate at list price.',
        }),
        monthly_limit_usd: z.number().meta({ description: 'The monthly limit, when one is set.' }).optional(),
        vertesia_limit: EnvironmentVertesiaSpendLimitSchema.optional(),
        unpriced_calls: z.number().int().meta({
            description: 'Calls whose cost could not be measured, for example a call that failed mid-generation.',
        }),
        limit_reached: z.boolean().meta({ description: 'True when inference on the environment is refused.' }),
        reached_limit: EnvironmentSpendLimitReasonSchema.optional(),
    })
    .meta({ id: 'EnvironmentSpendStatus', description: 'Spend and limits of an environment.' });
