import { ReasoningEffortSchema } from '@llumiverse/common/schemas';
import { z } from 'zod';
import { ModionTaskDomainSchema } from './environment.js';
import { InferenceProfileIdSchema } from './inference-profile.js';

export const ComparisonExperimentIdSchema = z
    .string()
    .regex(/^[a-fA-F0-9]{24}$/)
    .meta({
        id: 'ComparisonExperimentId',
        description: 'MongoDB ObjectId of a project comparison experiment.',
    });

export const ComparisonExperimentModeSchema = z.enum(['e2e_replay', 'turn_compare', 'auto']).meta({
    id: 'ComparisonExperimentMode',
    description:
        'How shadow comparison executes candidate runs against completed baseline runs. `e2e_replay` replays ' +
        'the task end-to-end with read-only tool enforcement; `turn_compare` compares individual turns; `auto` ' +
        'picks based on run characteristics.',
});

export const ComparisonVerdictOutcomeSchema = z
    .enum(['candidate_win', 'tie', 'baseline_win', 'error', 'skipped'])
    .meta({
        id: 'ComparisonVerdictOutcome',
        description: 'Blind pairwise comparison outcome between the candidate profile and the baseline run.',
    });

export const ComparisonRunMetricsSchema = z
    .strictObject({
        duration_ms: z.number().nonnegative().optional(),
        llm_calls: z.number().int().nonnegative().optional(),
        tool_calls: z.number().int().nonnegative().optional(),
        input_tokens: z.number().int().nonnegative().optional(),
        cached_input_tokens: z.number().int().nonnegative().optional(),
        cache_write_tokens: z.number().int().nonnegative().optional(),
        output_tokens: z.number().int().nonnegative().optional(),
        cache_hit_rate: z.number().min(0).max(1).optional(),
        estimated_cost_usd: z.number().nonnegative().optional(),
    })
    .meta({
        id: 'ComparisonRunMetrics',
        description: 'Cache-aware token, cost, latency, and turn metrics for one side of a comparison pair.',
    });

export const ComparisonCandidateModelSchema = z
    .strictObject({
        environment: z.string().regex(/^[a-fA-F0-9]{24}$/),
        model: z.string().min(1).max(200),
        effort: ReasoningEffortSchema.optional(),
    })
    .meta({
        id: 'ComparisonCandidateModel',
        description:
            'Direct backing environment + model target (with optional reasoning effort) to evaluate in shadow mode.',
    });

const comparisonExperimentFields = {
    name: z.string().min(1).max(100).regex(/\S/),
    description: z.string().max(1000).optional(),
    enabled: z.boolean().optional(),
    candidate_profile_id: InferenceProfileIdSchema.optional(),
    candidate_profile_ids: z.array(InferenceProfileIdSchema).max(12).optional(),
    candidate_models: z.array(ComparisonCandidateModelSchema).max(12).optional(),
    calibrate_modion_environment_id: z
        .string()
        .regex(/^[a-fA-F0-9]{24}$/)
        .optional(),
    baseline_profile_ids: z.array(InferenceProfileIdSchema).max(20).optional(),
    interactions: z.array(z.string().min(1).max(200)).max(50).optional(),
    mode: ComparisonExperimentModeSchema.optional(),
    sample_rate: z.number().min(0).max(1).optional(),
    max_concurrent_runs: z.number().int().min(1).max(20).optional(),
    budget_cap_usd: z.number().positive().optional(),
    judge_profile_id: InferenceProfileIdSchema.optional(),
    allow_side_effecting_tools: z.boolean().optional(),
    expires_at: z.string().datetime().optional(),
};

export const CreateComparisonExperimentPayloadSchema = z.strictObject(comparisonExperimentFields).meta({
    id: 'CreateComparisonExperimentPayload',
    description:
        'Create a project-scoped shadow comparison experiment targeting a candidate profile, a set of candidate ' +
        'profiles/models, or a virtual_modion pool for org-level calibration.',
});

export const UpdateComparisonExperimentPayloadSchema = z
    .strictObject({
        name: z.string().min(1).max(100).regex(/\S/).optional(),
        description: z.string().max(1000).nullable().optional(),
        enabled: z.boolean().optional(),
        candidate_profile_id: InferenceProfileIdSchema.nullable().optional(),
        candidate_profile_ids: z.array(InferenceProfileIdSchema).max(12).optional(),
        candidate_models: z.array(ComparisonCandidateModelSchema).max(12).optional(),
        calibrate_modion_environment_id: z
            .string()
            .regex(/^[a-fA-F0-9]{24}$/)
            .nullable()
            .optional(),
        baseline_profile_ids: z.array(InferenceProfileIdSchema).max(20).optional(),
        interactions: z.array(z.string().min(1).max(200)).max(50).optional(),
        mode: ComparisonExperimentModeSchema.optional(),
        sample_rate: z.number().min(0).max(1).optional(),
        max_concurrent_runs: z.number().int().min(1).max(20).optional(),
        budget_cap_usd: z.number().positive().nullable().optional(),
        judge_profile_id: InferenceProfileIdSchema.nullable().optional(),
        allow_side_effecting_tools: z.boolean().optional(),
        expires_at: z.string().datetime().nullable().optional(),
    })
    .meta({
        id: 'UpdateComparisonExperimentPayload',
        description: 'Update mutable settings on an existing comparison experiment.',
    });

export const ComparisonExperimentRecordSchema = z
    .strictObject({
        id: ComparisonExperimentIdSchema,
        project: z.string(),
        name: z.string(),
        description: z.string().optional(),
        enabled: z.boolean(),
        candidate_profile_id: InferenceProfileIdSchema.optional(),
        candidate_profile_ids: z.array(InferenceProfileIdSchema).optional(),
        candidate_models: z.array(ComparisonCandidateModelSchema).optional(),
        calibrate_modion_environment_id: z
            .string()
            .regex(/^[a-fA-F0-9]{24}$/)
            .optional(),
        baseline_profile_ids: z.array(InferenceProfileIdSchema).optional(),
        interactions: z.array(z.string()).optional(),
        mode: ComparisonExperimentModeSchema,
        sample_rate: z.number().min(0).max(1),
        max_concurrent_runs: z.number().int().min(1).max(20),
        budget_cap_usd: z.number().positive().optional(),
        judge_profile_id: InferenceProfileIdSchema.optional(),
        allow_side_effecting_tools: z.boolean(),
        expires_at: z.string().datetime().optional(),
        created_at: z.string().datetime(),
        updated_at: z.string().datetime(),
    })
    .meta({
        id: 'ComparisonExperimentRecord',
        description: 'A persisted per-project shadow comparison experiment.',
    });

export const ComparisonExperimentRecordArraySchema = z
    .array(ComparisonExperimentRecordSchema)
    .meta({ id: 'ComparisonExperimentRecordArray' });

export const ListComparisonExperimentsQuerySchema = z
    .strictObject({
        enabled: z.enum(['true', 'false']).optional(),
    })
    .meta({ id: 'ListComparisonExperimentsQuery' });

export const RecordComparisonVerdictPayloadSchema = z
    .strictObject({
        baseline_agent_run_id: z.string().min(1),
        candidate_agent_run_id: z.string().min(1).optional(),
        interaction: z.string().min(1),
        baseline_model: z.string().optional(),
        candidate_model: z.string().optional(),
        baseline_provider: z.string().optional(),
        candidate_provider: z.string().optional(),
        outcome: ComparisonVerdictOutcomeSchema,
        judge_model: z.string().optional(),
        judge_rationale: z.string().max(4000).optional(),
        judge_position_swapped: z.boolean().optional(),
        baseline_metrics: ComparisonRunMetricsSchema.optional(),
        candidate_metrics: ComparisonRunMetricsSchema.optional(),
        cost_delta_usd: z.number().optional(),
        latency_delta_ms: z.number().optional(),
        cache_hit_rate_delta: z.number().optional(),
        routing_difficulty: z.number().min(0).max(1).optional(),
        routing_domain: ModionTaskDomainSchema.optional(),
        routing_effort: ReasoningEffortSchema.optional(),
        error_message: z.string().max(2000).optional(),
    })
    .meta({
        id: 'RecordComparisonVerdictPayload',
        description: 'Idempotently record the blind pairwise verdict and Pareto metrics for one shadowed run.',
    });

export const ComparisonVerdictRecordSchema = RecordComparisonVerdictPayloadSchema.extend({
    id: z.string().regex(/^[a-fA-F0-9]{24}$/),
    experiment_id: ComparisonExperimentIdSchema,
    project: z.string(),
    created_at: z.string().datetime(),
}).meta({
    id: 'ComparisonVerdictRecord',
    description: 'Persisted blind pairwise comparison verdict between a baseline run and a shadow candidate run.',
});

export const ComparisonVerdictRecordArraySchema = z
    .array(ComparisonVerdictRecordSchema)
    .meta({ id: 'ComparisonVerdictRecordArray' });

export const ListComparisonVerdictsQuerySchema = z
    .strictObject({
        limit: z.coerce.number().int().min(1).max(200).optional(),
        offset: z.coerce.number().int().min(0).optional(),
        outcome: ComparisonVerdictOutcomeSchema.optional(),
    })
    .meta({ id: 'ListComparisonVerdictsQuery' });

export const ComparisonExperimentScorecardSchema = z
    .strictObject({
        experiment_id: ComparisonExperimentIdSchema,
        total_runs: z.number().int().nonnegative(),
        completed_judged: z.number().int().nonnegative(),
        candidate_wins: z.number().int().nonnegative(),
        ties: z.number().int().nonnegative(),
        baseline_wins: z.number().int().nonnegative(),
        errors: z.number().int().nonnegative(),
        skipped: z.number().int().nonnegative(),
        candidate_win_rate: z.number().min(0).max(1).optional(),
        candidate_non_inferior_rate: z.number().min(0).max(1).optional(),
        mean_baseline_cost_usd: z.number().nonnegative().optional(),
        mean_candidate_cost_usd: z.number().nonnegative().optional(),
        mean_cost_savings_pct: z.number().optional(),
        median_baseline_duration_ms: z.number().nonnegative().optional(),
        median_candidate_duration_ms: z.number().nonnegative().optional(),
        median_latency_delta_pct: z.number().optional(),
        mean_baseline_cache_hit_rate: z.number().min(0).max(1).optional(),
        mean_candidate_cache_hit_rate: z.number().min(0).max(1).optional(),
        total_shadow_spend_usd: z.number().nonnegative(),
    })
    .meta({
        id: 'ComparisonExperimentScorecard',
        description:
            'Aggregated Pareto scorecard (quality win/tie/loss, 4-bucket cost, latency, and cache) for an experiment.',
    });

export const TriggerComparisonRunPayloadSchema = z
    .strictObject({
        baseline_agent_run_id: z.string().min(1),
    })
    .meta({
        id: 'TriggerComparisonRunPayload',
        description: 'Trigger an on-demand shadow comparison workflow against a completed baseline agent run.',
    });

export const TriggerComparisonRunResponseSchema = z
    .strictObject({
        experiment_id: ComparisonExperimentIdSchema,
        baseline_agent_run_id: z.string(),
        workflow_id: z.string(),
        run_id: z.string().optional(),
        status: z.enum(['started', 'already_running']),
    })
    .meta({
        id: 'TriggerComparisonRunResponse',
        description: 'Result of triggering an on-demand shadow comparison workflow.',
    });

export const OrgModelDifficultyBandStatsSchema = z
    .strictObject({
        n: z.number().int().nonnegative(),
        non_inferior: z.number().int().nonnegative(),
        avg_cost_usd: z.number().nonnegative().optional(),
        avg_duration_ms: z.number().nonnegative().optional(),
    })
    .meta({
        id: 'OrgModelDifficultyBandStats',
        description: 'Empirical Shadow Lab parity and efficiency statistics for one difficulty band.',
    });

export const OrgModelDomainCalibrationSchema = z
    .strictObject({
        domain: ModionTaskDomainSchema,
        total_runs: z.number().int().nonnegative(),
        non_inferior_rate: z.number().min(0).max(1),
        difficulty_ceiling: z.number().min(0).max(1),
        easy: OrgModelDifficultyBandStatsSchema,
        medium: OrgModelDifficultyBandStatsSchema,
        hard: OrgModelDifficultyBandStatsSchema,
        avg_cost_usd: z.number().nonnegative().optional(),
        avg_duration_ms: z.number().nonnegative().optional(),
    })
    .meta({
        id: 'OrgModelDomainCalibration',
        description:
            'Org-level empirical model calibration for a single task domain, blended with global benchmark priors ' +
            'via Bayesian shrinkage.',
    });

export const OrgModelCalibrationRecordSchema = z
    .strictObject({
        id: z.string().regex(/^[a-fA-F0-9]{24}$/),
        account: z.string(),
        model_key: z.string(),
        total_runs: z.number().int().nonnegative(),
        avg_cost_usd: z.number().nonnegative().optional(),
        avg_duration_ms: z.number().nonnegative().optional(),
        domains: z.array(OrgModelDomainCalibrationSchema),
        updated_at: z.string().datetime(),
    })
    .meta({
        id: 'OrgModelCalibrationRecord',
        description: 'Account/org-level Shadow Lab model calibration profile used by Modion difficulty-curve routing.',
    });

export const OrgModelCalibrationRecordArraySchema = z
    .array(OrgModelCalibrationRecordSchema)
    .meta({ id: 'OrgModelCalibrationRecordArray' });
