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

export const ModionEffortCacheRegimeSchema = z.enum(['unified', 'dual_bucket_lm', 'partitioned_parallel']).meta({
    id: 'ModionEffortCacheRegime',
    description:
        'Multi-turn prompt-cache behavior across reasoning-effort changes: `unified` shares KV cache across all ' +
        'effort levels, `dual_bucket_lm` shares KV cache between `low` and `medium` with a parallel `high` bucket, ' +
        'and `partitioned_parallel` maintains parallel KV buckets per effort.',
});

export const ModionDomainCeilingsSchema = z
    .strictObject({
        factual: z.number().min(0).max(1).optional(),
        coding: z.number().min(0).max(1).optional(),
        doc_research: z.number().min(0).max(1).optional(),
        quant_math: z.number().min(0).max(1).optional(),
        writing: z.number().min(0).max(1).optional(),
        legal_security: z.number().min(0).max(1).optional(),
    })
    .meta({
        id: 'ModionDomainCeilings',
        description:
            'Per-domain maximum task difficulty (0..1) a model handles at parity, overriding scalar ceilings and ' +
            'built-in priors for the listed domains.',
    });

export const ModionModelRoutingMetadataSchema = z
    .strictObject({
        tier: ModionRoutingTierSchema.optional(),
        family: z
            .string()
            .min(1)
            .max(64)
            .meta({
                description:
                    'Model family identifier (e.g. `claude`, `gemini`, `openai`, `ergo`, `inkling`, `qwen`, ' +
                    '`deepseek`) used for cross-family verification without hardcoded model tables.',
            })
            .optional(),
        cost_weight: z
            .number()
            .positive()
            .meta({
                description: 'Relative cost weight used by Pareto scoring when comparing candidates (default 1).',
            })
            .optional(),
        difficulty_ceiling: z
            .number()
            .min(0)
            .max(1)
            .meta({
                description: 'Default maximum task difficulty (0..1) this model handles at parity.',
            })
            .optional(),
        domain_ceilings: ModionDomainCeilingsSchema.optional(),
        strengths: z
            .array(ModionTaskDomainSchema)
            .meta({
                description:
                    'Calibrated task-domain strengths for this model (e.g. `doc_research`, `coding`, ' +
                    '`legal_security`), overriding built-in domain priors.',
            })
            .optional(),
        supports_multimodal: z
            .boolean()
            .meta({
                description: 'Explicit override indicating whether this model accepts multimodal inputs.',
            })
            .optional(),
        cache_regime: ModionEffortCacheRegimeSchema.optional(),
        paid_cache_write: z
            .boolean()
            .meta({
                description:
                    'True when switching into a cold reasoning-effort cache bucket incurs a paid cache-write surcharge.',
            })
            .optional(),
        max_normal_effort: ReasoningEffortSchema.meta({
            description:
                'Maximum reasoning effort allowed on normal turns before severe errors or stalls unlock higher effort.',
        }).optional(),
    })
    .meta({
        id: 'ModionModelRoutingMetadata',
        description:
            'Declarative routing, capability, and prompt-cache metadata attached to an inference profile so Modion ' +
            'can route, modulate effort, and cross-verify models without hardcoded model tables.',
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
                    'Optional InferenceProfile ID in the executing project whose model options, effort defaults, ' +
                    'and routing metadata apply when this candidate is selected.',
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
        domain_ceilings: ModionDomainCeilingsSchema.optional(),
        family: z
            .string()
            .min(1)
            .max(64)
            .meta({
                description:
                    'Optional explicit model family identifier used for cross-family verification, overriding ' +
                    'built-in model-name heuristics.',
            })
            .optional(),
        cache_regime: ModionEffortCacheRegimeSchema.optional(),
        paid_cache_write: z
            .boolean()
            .meta({
                description:
                    'Optional explicit override indicating whether switching into a cold effort cache bucket incurs ' +
                    'a paid cache-write surcharge.',
            })
            .optional(),
        max_normal_effort: ReasoningEffortSchema.meta({
            description:
                'Optional maximum reasoning effort allowed on normal turns before severe errors or stalls unlock ' +
                'higher effort.',
        }).optional(),
    })
    .meta({ id: 'ModionEnvEntryConfig' });

export const ModionRoutingModeSchema = z.enum(['model_and_effort', 'effort_only']).meta({
    id: 'ModionRoutingMode',
    description:
        'Controls whether Modion modulates both model selection and reasoning effort (`model_and_effort`, default) ' +
        'or pins a single backing model and modulates only its Turn-0 reasoning effort (`effort_only`).',
});

export const ModionEffortStrategySchema = z
    .enum(['auto', 'shared_cache_adaptive', 'cache_aware_adaptive', 'escalate_once'])
    .meta({
        id: 'ModionEffortStrategy',
        description:
            'Per-turn reasoning-effort modulation strategy: `auto` selects based on provider prompt-cache behavior, ' +
            '`shared_cache_adaptive` shifts freely on unified-cache models, `cache_aware_adaptive` uses two-bucket ' +
            'hysteresis on partitioned-cache models, and `escalate_once` ratchets up once per run.',
    });

export const ModionEffortModulationConfigSchema = z
    .strictObject({
        enabled: z
            .boolean()
            .meta({ description: 'Enable per-turn reasoning-effort modulation during multi-turn conversations.' })
            .optional(),
        strategy: ModionEffortStrategySchema.optional(),
        plan_effort: ReasoningEffortSchema.meta({
            description: 'Initial planning turn reasoning effort when using adaptive strategies.',
        }).optional(),
        base_effort: ReasoningEffortSchema.meta({
            description: 'Base reasoning effort for routine retrieval and exploration turns.',
        }).optional(),
        boost_effort: ReasoningEffortSchema.meta({
            description: 'Elevated reasoning effort for errors, stalls, complex computation, or synthesis turns.',
        }).optional(),
        escalate_after_tool_turns: z
            .number()
            .int()
            .min(1)
            .max(50)
            .meta({
                description: 'Completed tool turns before boosting reasoning effort for synthesis (1–50).',
            })
            .optional(),
        escalate_on_error_count: z
            .number()
            .int()
            .min(1)
            .max(10)
            .meta({
                description: 'Consecutive erroring tool turns required to trigger an effort boost (1–10).',
            })
            .optional(),
    })
    .meta({
        id: 'ModionEffortModulationConfig',
        description: 'Per-turn dynamic reasoning-effort modulation policy for a Modion environment.',
    });

export const ModionEscalationEnvConfigSchema = z
    .strictObject({
        enabled: z
            .boolean()
            .meta({
                description:
                    'Enable mid-conversation escalation to a stronger target model when a run stalls, repeatedly ' +
                    'errors, or crosses complexity thresholds.',
            })
            .optional(),
        target_profile_id: z
            .string()
            .meta({
                description:
                    'Optional InferenceProfile ID in the executing project to escalate into. When omitted alongside ' +
                    'target_environment/target_model, the highest-priority frontier-tier pool entry is selected.',
            })
            .optional(),
        target_environment: z
            .string()
            .meta({ description: 'Optional concrete backing environment ID for mid-run escalation.' })
            .optional(),
        target_model: z
            .string()
            .meta({ description: 'Optional concrete model ID within `target_environment` for mid-run escalation.' })
            .optional(),
        target_effort: ReasoningEffortSchema.meta({
            description: 'Optional reasoning effort pinned after escalating to the target model.',
        }).optional(),
        escalate_after_tool_turns: z
            .number()
            .int()
            .min(0)
            .max(50)
            .meta({
                description:
                    'Completed tool turns before escalating an active fast or balanced run (0 disables turn-count ' +
                    'escalation; 1–50 enables it).',
            })
            .optional(),
        escalate_on_error_count: z
            .number()
            .int()
            .min(1)
            .max(10)
            .meta({
                description: 'Consecutive erroring tool turns required to trigger model escalation (1–10).',
            })
            .optional(),
        escalate_on_stall: z
            .boolean()
            .meta({ description: 'Escalate when the tool loop triggers stall or recovery handling.' })
            .optional(),
        escalate_on_uncertainty: z
            .boolean()
            .meta({
                description: 'Escalate when a fast or balanced model emits an inability or uncertainty cue.',
            })
            .optional(),
        min_turns_before_escalation: z
            .number()
            .int()
            .min(0)
            .max(50)
            .meta({
                description: 'Minimum completed tool turns before non-stall escalation may fire (0–50).',
            })
            .optional(),
        cooldown_ms: z
            .number()
            .int()
            .min(0)
            .max(3_600_000)
            .meta({
                description: 'Minimum cooldown interval in milliseconds between model escalations (0–3600000).',
            })
            .optional(),
        max_escalations: z
            .number()
            .int()
            .min(1)
            .max(5)
            .meta({ description: 'Maximum mid-conversation model escalations allowed per run (1–5).' })
            .optional(),
    })
    .meta({
        id: 'ModionEscalationEnvConfig',
        description: 'Mid-conversation model escalation policy for a Modion environment.',
    });

export const ModionVerifyTargetConfigSchema = z
    .strictObject({
        profile_id: z
            .string()
            .meta({ description: 'Optional InferenceProfile ID used for cross-family final verification.' })
            .optional(),
        environment: z
            .string()
            .meta({ description: 'Optional concrete backing environment ID for the verifier model.' })
            .optional(),
        model: z.string().meta({ description: 'Optional concrete model ID for the verifier model.' }).optional(),
        effort: ReasoningEffortSchema.meta({
            description: 'Optional reasoning effort applied during the verification pass.',
        }).optional(),
        family: z
            .string()
            .min(1)
            .max(64)
            .meta({
                description:
                    'Optional explicit model family identifier for this verifier, overriding built-in model-name ' +
                    'heuristics.',
            })
            .optional(),
    })
    .meta({
        id: 'ModionVerifyTargetConfig',
        description: 'Candidate verifier target specification for cross-family final verification.',
    });

export const ModionVerifyEnvConfigSchema = z
    .strictObject({
        enabled: z
            .boolean()
            .meta({ description: 'Enable cross-family final verification before completing complex runs.' })
            .optional(),
        targets: z
            .array(ModionVerifyTargetConfigSchema)
            .meta({
                description:
                    'Ordered verifier candidates; the first target from a different model family than the active ' +
                    'solver is selected.',
            })
            .optional(),
        max_verifiers: z
            .number()
            .int()
            .min(1)
            .max(3)
            .meta({ description: 'Maximum verifier passes to run per conversation (1–3).' })
            .optional(),
    })
    .meta({
        id: 'ModionVerifyEnvConfig',
        description: 'Cross-family final verification policy for a Modion environment.',
    });

export const ModionTurn0RoutingSummarySchema = z
    .strictObject({
        difficulty: z
            .number()
            .min(0)
            .max(1)
            .meta({ description: 'Intrinsic Turn-0 task difficulty score on [0, 1].' })
            .optional(),
        effective_difficulty: z
            .number()
            .min(0)
            .max(1)
            .meta({ description: 'Goal- and signal-adjusted Turn-0 difficulty score on [0, 1].' })
            .optional(),
        domain: ModionTaskDomainSchema.optional(),
        recommended_tier: ModionRoutingTierSchema.optional(),
        recommended_effort: ReasoningEffortSchema.optional(),
        selected_tier: ModionRoutingTierSchema.optional(),
        selected_effort: ReasoningEffortSchema.optional(),
        stakes: z
            .enum(['low', 'normal', 'high'])
            .meta({ description: 'Estimated task stakes emitted by the Turn-0 router.' })
            .optional(),
        agent_depth: z
            .enum(['single_turn', 'short_loop', 'deep_loop'])
            .meta({ description: 'Estimated multi-turn loop depth emitted by the Turn-0 router.' })
            .optional(),
        confidence: z
            .number()
            .min(0)
            .max(1)
            .meta({ description: 'Turn-0 router classification confidence on [0, 1].' })
            .optional(),
        scorer: ModionScorerSchema.optional(),
        reasons: z
            .array(z.string())
            .meta({ description: 'Compact diagnostic tags explaining the Turn-0 routing decision.' })
            .optional(),
    })
    .meta({
        id: 'ModionTurn0RoutingSummary',
        description: 'Compact Turn-0 routing decision summary emitted by a Modion router environment.',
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
        router_effort: ReasoningEffortSchema.meta({
            description:
                'Optional explicit reasoning effort sent to `router_model` during Turn-0 and Turn-N classification, ' +
                'overriding built-in model capability heuristics.',
        }).optional(),
        router_max_tokens: z
            .number()
            .int()
            .min(32)
            .max(2048)
            .meta({
                description:
                    'Optional explicit max output tokens sent to `router_model` during Turn-0 and Turn-N ' +
                    'classification (32–2048).',
            })
            .optional(),
        effort_modulation: ModionEffortModulationConfigSchema.optional(),
        escalation: ModionEscalationEnvConfigSchema.optional(),
        verification: ModionVerifyEnvConfigSchema.optional(),
        route_subagents_turn0: z
            .boolean()
            .meta({
                description:
                    'When true, spawned sub-agent workstreams route independently via Turn-0 Modion instead of ' +
                    'inheriting the parent concrete model.',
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
export const EnvironmentSpendLimitModeSchema = z.enum(['hard', 'soft']).meta({
    id: 'EnvironmentSpendLimitMode',
    description:
        'Whether reaching the spend limit refuses inference with HTTP 402 (`hard`) or warns without blocking (`soft`).',
});

export const EnvironmentSpendLimitPayloadSchema = z
    .strictObject({
        monthly_limit_usd: z
            .number()
            .positive()
            .max(1_000_000)
            .meta({ description: 'The most the environment may spend in a calendar month (UTC), in US dollars.' }),
        mode: EnvironmentSpendLimitModeSchema.meta({
            description:
                'Enforcement mode: `hard` blocks inference (HTTP 402), `soft` warns without blocking. Defaults to `hard` when omitted.',
        }).optional(),
    })
    .meta({ id: 'EnvironmentSpendLimitPayload', description: "Set the account's monthly spend limit." });

export const EnvironmentSpendLimitReasonSchema = z.enum(['monthly', 'vertesia', 'expired']).meta({
    id: 'EnvironmentSpendLimitReason',
    description:
        'Which hard limit stops inference: `monthly`, the limit set by the account; `vertesia`, the limit or ' +
        'postpaid credit ceiling Vertesia set on a managed environment; `expired`, the end date of that limit.',
});

export const EnvironmentVertesiaSpendLimitSchema = z
    .strictObject({
        limit_usd: z.number().meta({ description: 'The most Vertesia lets the environment spend, in US dollars.' }),
        spent_usd: z.number().meta({ description: 'What the environment spent against that limit.' }),
        mode: EnvironmentSpendLimitModeSchema.optional(),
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
        monthly_limit_usd: z.number().meta({ description: "The account's monthly limit, when one is set." }).optional(),
        monthly_limit_mode: EnvironmentSpendLimitModeSchema.meta({
            description: "Enforcement mode of the account's monthly limit (`hard` blocks, `soft` warns only).",
        }).optional(),
        monthly_limit_exceeded: z
            .boolean()
            .meta({ description: "True when this month's spend has reached the account's monthly limit." })
            .optional(),
        platform_monthly_limit_usd: z
            .number()
            .meta({
                description:
                    'Platform monthly postpaid credit ceiling on a Vertesia-managed Stripe environment, when active.',
            })
            .optional(),
        platform_monthly_limit_mode: EnvironmentSpendLimitModeSchema.meta({
            description: 'Enforcement mode of the platform monthly credit ceiling (`hard` blocks, `soft` warns only).',
        }).optional(),
        platform_monthly_limit_exceeded: z
            .boolean()
            .meta({ description: "True when this month's spend has reached the platform monthly credit ceiling." })
            .optional(),
        vertesia_limit: EnvironmentVertesiaSpendLimitSchema.optional(),
        unpriced_calls: z.number().int().meta({
            description: 'Calls whose cost could not be measured, for example a call that failed mid-generation.',
        }),
        limit_reached: z
            .boolean()
            .meta({ description: 'True when a hard limit refuses inference on the environment.' }),
        reached_limit: EnvironmentSpendLimitReasonSchema.optional(),
        soft_limit_reached: z
            .boolean()
            .meta({ description: 'True when a soft spend limit has been exceeded while inference remains allowed.' })
            .optional(),
    })
    .meta({ id: 'EnvironmentSpendStatus', description: 'Spend and limits of an environment.' });
