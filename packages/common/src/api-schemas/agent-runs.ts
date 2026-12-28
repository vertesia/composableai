// Runtime schemas for the agent runs API domain.

import { ExecutionTokenUsageSchema, ReasoningEffortSchema } from '@llumiverse/common/schemas';
import { z } from 'zod';
import { AGENT_RUN_FEEDBACK_COMMENT_MAX_LENGTH, AGENT_RUN_FEEDBACK_ID_MAX_LENGTH } from '../store/agent-run-values.js';
import type { AgentMessageType, FileProcessingStatus } from '../store/workflow.js';
import { type AgentEvent, AgentEventType, LlmCallType, TelemetryToolType } from '../workflow-analytics.js';
import * as AppLifecycleSchemas from './app-lifecycle.js';
import {
    AgentRunStatusSchema,
    AgentToolApprovalClassSchema,
    ContentObjectTypeRefSchema,
    ConversationActivityStateSchema,
    EventRefSchema,
    RunKindSchema,
    RunTypeSchema,
} from './app-lifecycle.js';
import { AnswerCitationSchema } from './evidence.js';
import {
    AgentEvaluateRequestSchema,
    AgentResourceReferenceSchema,
    AgentRunIdempotencyKeySchema,
    AgentSearchScopeSchema,
    AgentToolApprovalModeSchema,
    ConversationEnrichmentFields,
    ConversationVisibilitySchema,
    InitialToolCallSchema,
    InteractionRefSchema,
    PlanTaskSchema,
    RunSourceSchema,
    UserChannelSchema,
} from './interaction.js';
import * as ProcessSchemas from './process.js';
import {
    ProcessDefinitionBodySchema,
    ProcessRunConfigSchema,
    ProcessStateSchema,
    RecordProcessRunPayloadSchema,
} from './process.js';
import { AgentBudgetConfigurationSchema, AgentCheckpointConfigurationSchema } from './project-configuration.js';
import { nullableStringSchema, PageCountSchema } from './schema-primitives.js';
import { InteractionExecutionConfigurationSchema } from './store.js';

// ----------------------------------------------------------------------------
// Evaluation vocabularies
// ----------------------------------------------------------------------------

export const TurnTerminalTypeSchema = z
    .enum(['answer', 'user_stopped', 'completed', 'failed', 'cancelled', 'interrupted'])
    .meta({ id: 'TurnTerminalType', description: 'How an agent turn ended.' });

export const EvaluationSeveritySchema = z.enum(['none', 'low', 'medium', 'high']).meta({
    id: 'EvaluationSeverity',
    description: 'Worst deterministic detector level. `none` means no detector fired, not success.',
});

export const TurnEvaluationFlagSchema = z
    .enum([
        'user_stopped_after_failure',
        'mutation_unsuccessful',
        'run_failed',
        'unrecovered_tool',
        'fail_streak',
        'identical_retry',
        'reread',
        'high_gather',
        'overhead',
        'followup_after_answer',
        'approval_denied',
        'circuit_breaker',
        'no_visible_answer',
        'answer_in_tool_preamble',
        'response_cut_off',
        'llm_retried',
        'unknown_tool',
        'invalid_tool_arguments',
        'context_near_full',
        'checkpoint_forced',
    ])
    .meta({ id: 'TurnEvaluationFlag', description: 'Reason behind an evaluation severity.' });

export const ToolErrorClassSchema = z
    .enum(['schema', 'unknown_tool', 'platform', 'config', 'environment', 'unknown_outcome', 'other'])
    .meta({
        id: 'ToolErrorClass',
        description:
            'Coarse class of a tool error, derived from the error text. `unknown_tool` is a call to a tool that ' +
            'does not exist; `schema` is a call to a real tool with arguments that failed validation. ' +
            '`unknown_outcome` is a side-effecting call whose request was sent but whose reply was lost, so the ' +
            'action may or may not have taken effect.',
    });

export const ToolApprovalOriginSchema = z
    .enum([
        'not_required',
        'unattended',
        'run_grant',
        'reviewer_allowed',
        'reviewer_denied',
        'user_allowed',
        'user_allowed_for_run',
        'user_denied',
        'user_denied_with_feedback',
        'user_interrupted',
        'mode_change',
        'timeout',
        'unattended_denied',
    ])
    .meta({
        id: 'ToolApprovalOrigin',
        description: 'How a tool call came to run, or not to run, under the tool approval policy.',
    });

export const ToolApprovalReviewerOutcomeSchema = z
    .enum(['allow', 'ask_user', 'deny'])
    .meta({ id: 'ToolApprovalReviewerOutcome', description: "The approval reviewer's verdict on a tool call." });

export const ToolApprovalRiskLevelSchema = z
    .enum(['low', 'medium', 'high'])
    .meta({ id: 'ToolApprovalRiskLevel', description: 'The risk level the approval reviewer gave a tool call.' });

const ToolErrorClassCountsSchema = z.strictObject({
    schema: z.number().int().min(0),
    /** Absent on events from producers that predate the class. */
    unknown_tool: z.number().int().min(0).optional(),
    platform: z.number().int().min(0),
    config: z.number().int().min(0),
    environment: z.number().int().min(0),
    // Optional: producers released before this class omit it, and the recorder only sends it once non-zero.
    unknown_outcome: z.number().int().min(0).optional(),
    other: z.number().int().min(0),
});

const TelemetryDeploymentSchema = z.strictObject({
    env: z.string(),
    group: z.string(),
    version: z.string(),
    region: z.string().optional(),
});

const TelemetryProducerSchema = z.strictObject({
    version: z.string(),
});

export const EvaluationGateReasonSchema = z
    .enum(['signal', 'sample', 'opt_in', 'always_on'])
    .meta({ id: 'EvaluationGateReason', description: 'Why a run was selected for LLM evaluation.' });

export const EvaluationOutcomeSchema = z
    .enum(['evaluated', 'skipped_unarchived', 'failed'])
    .meta({ id: 'EvaluationOutcome', description: 'Outcome of an LLM evaluation run.' });

export const EvaluationVerdictSchema = z
    .enum(['success', 'partial', 'failure'])
    .meta({ id: 'EvaluationVerdict', description: 'LLM evaluation verdict for a turn.' });

// ----------------------------------------------------------------------------
// User feedback
// ----------------------------------------------------------------------------

/**
 * How the user rated an agent run's work. Two values on purpose: a rating is a signal, not a score,
 * and a wider scale invites a precision the reader does not have.
 */
export const AgentRunFeedbackRatingSchema = z
    .enum(['up', 'down'])
    .meta({ id: 'AgentRunFeedbackRating', description: 'Thumbs up or thumbs down on an agent run.' });

/**
 * The closed reason vocabulary. Closed rather than free text because the reason is the part that
 * gets counted; the free-text `comment` stays with the tenant and is never aggregated.
 */
export const AgentRunFeedbackReasonCodeSchema = z
    .enum([
        'accurate',
        'helpful',
        'fast',
        'well_explained',
        'wrong_result',
        'incomplete',
        'misunderstood_request',
        'too_slow',
        'tool_failure',
        'unsafe_action',
        'other',
    ])
    .meta({ id: 'AgentRunFeedbackReasonCode', description: 'Why the run was rated the way it was.' });

export const AgentRunFeedbackPayloadSchema = z
    .strictObject({
        feedback_id: z.string().min(1).max(AGENT_RUN_FEEDBACK_ID_MAX_LENGTH).meta({
            description: 'Client-generated idempotency key (a UUID). A retried request with the same id is a no-op.',
        }),
        rating: AgentRunFeedbackRatingSchema,
        reason_code: AgentRunFeedbackReasonCodeSchema.optional(),
        comment: z.string().max(AGENT_RUN_FEEDBACK_COMMENT_MAX_LENGTH).optional().meta({
            description: 'Free-text comment. Stored with the tenant; only its presence is ever counted.',
        }),
        message_id: z.string().optional().meta({
            description: 'Rate one message rather than the run as a whole.',
        }),
        message_seq: z.number().int().min(0).optional().meta({
            description: 'Position of the rated message in the run, when a message is rated.',
        }),
    })
    .meta({ id: 'AgentRunFeedbackPayload', description: 'A user rating on an agent run.' });

/**
 * What happened to the rating. `recorded` and `replaced` both mean it counts; `replaced` says an
 * earlier rating by the same user on the same scope was superseded. `disabled` means this
 * deployment does not record feedback; it answers 200 because a rating is never the user's error.
 */
export const AgentRunFeedbackStatusSchema = z
    .enum(['recorded', 'replaced', 'disabled'])
    .meta({ id: 'AgentRunFeedbackStatus', description: 'Whether the rating was recorded.' });

export const AgentRunFeedbackCountsSchema = z
    .strictObject({
        up: z.number().int().min(0),
        down: z.number().int().min(0),
        last_rating: AgentRunFeedbackRatingSchema.optional(),
        last_reason_code: AgentRunFeedbackReasonCodeSchema.optional(),
    })
    .meta({
        id: 'AgentRunFeedbackCounts',
        description:
            'Ratings over the retained feedback entries, one vote per rater: a user who rated the run and ' +
            'one of its answers counts once, by their latest rating.',
    });

export const AgentRunFeedbackResponseSchema = z
    .strictObject({
        status: AgentRunFeedbackStatusSchema,
        feedback_counts: AgentRunFeedbackCountsSchema.optional(),
    })
    .meta({ id: 'AgentRunFeedbackResponse', description: 'Result of rating an agent run.' });

export const AgentRunFeedbackEntrySchema = z
    .strictObject({
        feedback_id: z.string(),
        rating: AgentRunFeedbackRatingSchema,
        reason_code: AgentRunFeedbackReasonCodeSchema.optional(),
        comment: z.string().optional(),
        message_id: z.string().optional(),
        message_seq: z.number().int().optional(),
        message_scoped: z.boolean(),
        user_id: z.string(),
        rated_at: z.string().meta({ format: 'date-time' }),
        replaced_at: z.string().meta({ format: 'date-time' }).optional(),
    })
    .meta({ id: 'AgentRunFeedbackEntry', description: 'One recorded rating on an agent run.' });

// ----------------------------------------------------------------------------
// Evaluation summary
// ----------------------------------------------------------------------------

const AgentRunEvaluationTotalsSchema = z.strictObject({
    tool_calls: z.number().int(),
    error_tool_results: z.number().int(),
    unrecovered_tools: z.array(z.string()),
    llm_calls: z.number().int(),
    prompt_tokens: z.number(),
    completion_tokens: z.number(),
    cached_tokens: z.number(),
    retry_completion_tokens: z.number(),
    active_ms: z.number(),
    ask_user_wait_ms: z.number(),
    approval_wait_ms: z.number(),
    followups: z.number().int(),
    approvals_requested: z.number().int(),
    approvals_denied: z.number().int(),
    stop_requests: z.number().int(),
    /** Absent on rollups written before the stall counters existed; read as 0. */
    stall_trips: z.number().int().optional(),
});

/**
 * What the workflow reports about a run: the fold of its turn evaluations. Owned by the workflow;
 * it never carries feedback or evaluator fields, which the server owns.
 */
export const AgentRunEvaluationRollupSchema = z
    .strictObject({
        seq: z.number().int().min(1).meta({
            description: 'Monotonic per run; the server ignores a rollup older than the one it holds.',
        }),
        detector_version: z.number().int(),
        turns: z.number().int(),
        severity: EvaluationSeveritySchema,
        flags: z.array(TurnEvaluationFlagSchema),
        worst_turn_seq: z.number().int().optional(),
        last_terminal_type: TurnTerminalTypeSchema.optional(),
        terminal_error_class: z.string().optional(),
        partial: z.boolean().optional(),
        totals: AgentRunEvaluationTotalsSchema,
        updated_at: z.string().meta({ format: 'date-time' }),
    })
    .meta({ id: 'AgentRunEvaluationRollup', description: 'Fold of the turn evaluations of a run.' });

export const AgentRunLlmEvaluationResultSchema = z
    .strictObject({
        rev: z.number().int(),
        gate: EvaluationGateReasonSchema,
        sample_rate: z.number(),
        selected_probability: z.number(),
        outcome: EvaluationOutcomeSchema,
        verdict: EvaluationVerdictSchema.optional(),
        score: z.number().optional(),
        model: z.string().optional(),
        prompt_version: z.string(),
        turns_evaluated: z.array(z.number().int()).optional(),
        evaluated_at: z.string().meta({ format: 'date-time' }),
    })
    .meta({ id: 'AgentRunLlmEvaluationResult', description: 'Latest LLM evaluation result for a run.' });

export const AgentRunContradictionReasonSchema = z
    .enum(['feedback_down_on_clean_run', 'evaluation_failure_on_clean_run'])
    .meta({ id: 'AgentRunContradictionReason' });

/**
 * The server-owned evaluation summary of a run: the workflow rollup, the feedback counts and the
 * evaluator result, plus the derived severity, flags and contradiction the run list filters on.
 */
export const AgentRunEvaluationSchema = z
    .strictObject({
        rev: z.number().int().meta({ description: 'Bumped on every change to any part of the summary.' }),
        rollup: AgentRunEvaluationRollupSchema.optional(),
        feedback_counts: AgentRunFeedbackCountsSchema.optional(),
        llm_evaluation: AgentRunLlmEvaluationResultSchema.optional(),
        severity: EvaluationSeveritySchema,
        flags: z.array(TurnEvaluationFlagSchema),
        contradicted: z.boolean(),
        contradiction_reasons: z.array(AgentRunContradictionReasonSchema).optional(),
        deployment_env: z.string().optional(),
        updated_at: z.string().meta({ format: 'date-time' }),
    })
    .meta({ id: 'AgentRunEvaluation', description: 'Evaluation summary of an agent run.' });

const agentEventBase = {
    timestamp: z.string(),
    runId: z.string(),
    agentRunId: z.string().optional(),
    model: z.string(),
    environmentId: z.string(),
    environmentType: z.string(),
    interactionId: z.string(),
    parentRunId: z.string().optional(),
    ancestorRunIds: z.array(z.string()).optional(),
    eventId: z.string().optional(),
    deployment: TelemetryDeploymentSchema.optional(),
    producer: TelemetryProducerSchema.optional(),
};

const AgentRunStartedEventSchema = z.strictObject({
    ...agentEventBase,
    eventType: z.literal(AgentEventType.AgentRunStarted),
    interactive: z.boolean(),
    taskId: z.string().optional(),
    userChannels: z.array(z.string()).optional(),
});

const AgentRunCompletedEventSchema = z.strictObject({
    ...agentEventBase,
    eventType: z.literal(AgentEventType.AgentRunCompleted),
    success: z.boolean(),
    durationMs: z.number(),
    errorType: z.string().optional(),
    errorMessage: z.string().optional(),
    totalIterations: z.number(),
    totalToolCalls: z.number(),
    totalLlmCalls: z.number(),
    // No `totalTokens` (and no `total` here): an input+output sum mixes differently-priced
    // quantities and nothing consumes it — token analytics aggregate the per-call LlmCallEvent
    // fields. This also keeps `$.totalTokens` scalar-only in the telemetry `event_data` column
    // (LlmCallEvent is the only current producer of that path).
    tokenUsage: z
        .strictObject({
            input: z.number(),
            output: z.number(),
        })
        .optional(),
    endConversation: z
        .strictObject({
            status: z.enum(['success', 'failure']),
            reason: z.string().optional(),
        })
        .optional(),
    agentConfigHash: z.string().optional(),
});

const LlmCallEventSchema = z.strictObject({
    ...agentEventBase,
    eventType: z.literal(AgentEventType.LlmCall),
    promptTokens: z.number(),
    promptCachedTokens: z.number().optional(),
    promptCacheWriteTokens: z.number().optional(),
    completionTokens: z.number(),
    totalTokens: z.number(),
    durationMs: z.number(),
    success: z.boolean(),
    streamingEnabled: z.boolean(),
    toolUseCount: z.number(),
    finishReason: z.string().optional(),
    outputTextChars: z.number().int().optional(),
    callType: z.enum(LlmCallType),
    attemptNumber: z.number().optional(),
    errorType: z.string().optional(),
    executionRunId: z.string().optional(),
    // `NestedInteractionEvent` — an interaction executed from inside a tool — is an `LlmCallEvent`
    // with three more fields and the same `eventType`, so it cannot be a branch of its own and has to
    // widen this one. They are optional because a plain LLM call carries none of them; the three
    // travel together, pinned by `callType: 'nested_interaction'`.
    nestedInteractionId: z.string().optional(),
    toolName: z.string().optional(),
    toolType: z.enum(TelemetryToolType).optional(),
});

const ToolCallEventSchema = z.strictObject({
    ...agentEventBase,
    eventType: z.literal(AgentEventType.ToolCall),
    toolName: z.string(),
    toolUseId: z.string(),
    toolType: z.enum(TelemetryToolType),
    iteration: z.number(),
    parameters: z.record(z.string(), z.unknown()).optional(),
    parametersSizeBytes: z.number().optional(),
    success: z.boolean(),
    durationMs: z.number(),
    resultSizeBytes: z.number().optional(),
    errorType: z.string().optional(),
    errorMessage: z.string().optional(),
    spawnedChildWorkflow: z.boolean().optional(),
    approvalClass: AgentToolApprovalClassSchema.optional(),
    errorClass: ToolErrorClassSchema.optional(),
    signatureHash: z.string().optional(),
    workstreamId: z.string().optional(),
    skillDigest: z.string().optional(),
    // Strings, not an enum: a worker on a newer release may send a code this server does not know yet, and a
    // rejected event loses the whole call. The known codes are `ToolResultChecks`.
    resultChecks: z.array(z.string().max(64)).max(16).optional(),
    // A string for the same reason; the known values are `ToolOutputSchemaCheck`.
    outputSchemaCheck: z.string().max(64).optional(),
    approvalOrigin: ToolApprovalOriginSchema.optional(),
    approvalReviewerOutcome: ToolApprovalReviewerOutcomeSchema.optional(),
    approvalReviewerRiskLevel: ToolApprovalRiskLevelSchema.optional(),
    approvalReviewerRationale: z.string().optional(),
    approvalReviewerShadow: z.boolean().optional(),
});

const TurnToolObservationSchema = z.strictObject({
    seq: z.number().int().min(1),
    toolUseId: z.string(),
    name: z.string(),
    approvalClass: AgentToolApprovalClassSchema.optional(),
    ok: z.boolean(),
    errorClass: ToolErrorClassSchema.optional(),
    sig: z.string(),
    durationMs: z.number(),
});

const TurnCheckSchema = z.strictObject({
    name: TurnEvaluationFlagSchema,
    state: z.enum(['fired', 'fine', 'not_checked']),
    toolUseId: z.string().optional(),
    facts: z.record(z.string(), z.union([z.number(), z.string(), z.boolean()])).optional(),
});

const TurnEvaluationEventSchema = z.strictObject({
    ...agentEventBase,
    eventType: z.literal(AgentEventType.TurnEvaluation),
    schemaVersion: z.number().int(),
    detectorVersion: z.number().int(),
    workstreamId: z.string(),
    turnSeq: z.number().int().min(1),
    terminalType: TurnTerminalTypeSchema,
    partial: z.boolean().optional(),
    startedAt: z.string(),
    endedAt: z.string(),
    durationMs: z.number(),
    activeMs: z.number(),
    askUserWaitMs: z.number(),
    approvalWaitMs: z.number(),
    timeToFirstAnswerMs: z.number().optional(),
    toolCalls: z.number().int(),
    errorToolResults: z.number().int(),
    maxFailStreak: z.number().int(),
    identicalRetryCount: z.number().int(),
    unrecoveredTools: z.array(z.string()),
    errorClasses: ToolErrorClassCountsSchema,
    gatherCalls: z.number().int(),
    gatherRatio: z.number().optional(),
    mutationAttempted: z.boolean(),
    mutationSucceeded: z.boolean(),
    rereadCount: z.number().int(),
    overheadCalls: z.number().int(),
    skillsLoaded: z.number().int(),
    interruptedToolCalls: z.number().int(),
    llmCalls: z.number().int(),
    promptTokens: z.number(),
    completionTokens: z.number(),
    cachedTokens: z.number(),
    retryCompletionTokens: z.number(),
    approvalsRequested: z.number().int(),
    approvalsDenied: z.number().int(),
    stopRequests: z.number().int(),
    /** Absent on events from producers that predate the stall counters; read as 0. */
    stallCorrectives: z.number().int().optional(),
    stallTrips: z.number().int().optional(),
    /** Absent on events from producers that predate the answer counters. */
    answerChars: z.number().int().optional(),
    finalToolCallTextChars: z.number().int().optional(),
    /** Absent on events from producers that predate schema version 2. */
    cutOffResponses: z.number().int().optional(),
    retriedLlmCalls: z.number().int().optional(),
    peakContextRatio: z.number().optional(),
    forcedCheckpoints: z.number().int().optional(),
    followupAfterAnswer: z.boolean(),
    severity: EvaluationSeveritySchema,
    flags: z.array(TurnEvaluationFlagSchema),
    checks: z.array(TurnCheckSchema).optional(),
    agentConfigHash: z.string().optional(),
    terminalErrorClass: z.string().optional(),
    tools: z.array(TurnToolObservationSchema),
    toolsTruncated: z.number().int(),
});

const FeedbackEventSchema = z.strictObject({
    ...agentEventBase,
    eventType: z.literal(AgentEventType.Feedback),
    feedbackId: z.string(),
    rating: AgentRunFeedbackRatingSchema,
    reasonCode: AgentRunFeedbackReasonCodeSchema.optional(),
    hasComment: z.boolean(),
    messageScoped: z.boolean(),
    messageSeq: z.number().int().optional(),
    replaced: z.boolean(),
});

const TurnLlmEvaluationEventSchema = z.strictObject({
    ...agentEventBase,
    eventType: z.literal(AgentEventType.TurnLlmEvaluation),
    evaluationRev: z.number().int(),
    workstreamId: z.string(),
    turnSeq: z.number().int().min(0),
    gate: EvaluationGateReasonSchema,
    sampleRate: z.number(),
    selectedProbability: z.number(),
    outcome: EvaluationOutcomeSchema,
    verdict: EvaluationVerdictSchema.optional(),
    score: z.number().optional(),
    reasons: z.array(z.string()).optional(),
    promptVersion: z.string(),
    detectorVersion: z.number().int().optional(),
});

const StallBreakerEventSchema = z.strictObject({
    ...agentEventBase,
    eventType: z.literal(AgentEventType.StallBreaker),
    action: z.enum(['corrective', 'trip']),
    toolNames: z.array(z.string()),
    repeatCount: z.number().int(),
    stallMeasure: z.number().int(),
    allErrored: z.boolean(),
    iteration: z.number().int(),
    interactive: z.boolean(),
    workstreamId: z.string(),
});

const RunFailureStreakEventSchema = z.strictObject({
    ...agentEventBase,
    eventType: z.literal(AgentEventType.RunFailureStreak),
    source: z.enum(['schedule', 'process']),
    sourceId: z.string(),
    streakLength: z.number().int().min(1),
    threshold: z.number().int().min(1),
    failedRunIds: z.array(z.string()),
    ownerNotified: z.boolean(),
});

export const ModelModulationKindSchema = z
    .enum(['route', 'effort', 'escalate', 'verify'])
    .meta({ id: 'ModelModulationKind', description: 'Phase of a model or effort modulation decision.' });

export const ModelModulationAuditEventSchema = z
    .strictObject({
        timestamp: z
            .string()
            .meta({ format: 'date-time', description: 'ISO-8601 timestamp of the modulation decision.' }),
        kind: ModelModulationKindSchema,
        turn: z.number().int().min(0).optional(),
        strategy: z.string().optional(),
        from_model: z.string().optional(),
        to_model: z.string().optional(),
        from_effort: z.string().optional(),
        to_effort: z.string().optional(),
        provider: z.string().optional(),
        reason: z.string(),
        switched: z.boolean().optional(),
    })
    .meta({
        id: 'ModelModulationAuditEvent',
        description: 'Single model or effort modulation decision recorded on a run.',
    });

export const AgentRunModulationAuditSchema = z
    .strictObject({
        strategy: z.string().optional(),
        initial_model: z.string().optional(),
        initial_effort: z.string().optional(),
        final_model: z.string().optional(),
        effort_counts: z.record(z.string(), z.number().int().min(0)).optional(),
        effort_upshifts: z.number().int().min(0),
        effort_downshifts: z.number().int().min(0),
        model_switches: z.number().int().min(0),
        verify_triggered: z.boolean().optional(),
        events: z.array(ModelModulationAuditEventSchema),
    })
    .meta({
        id: 'AgentRunModulationAudit',
        description: 'Summary and bounded audit log of model and reasoning-effort modulation on an agent run.',
    });

const ModelModulationEventSchema = z.strictObject({
    ...agentEventBase,
    eventType: z.literal(AgentEventType.ModelModulation),
    modulationKind: ModelModulationKindSchema,
    turn: z.number().int().min(0).optional(),
    strategy: z.string().optional(),
    fromModel: z.string().optional(),
    toModel: z.string().optional(),
    fromEffort: z.string().optional(),
    toEffort: z.string().optional(),
    provider: z.string().optional(),
    reason: z.string(),
    switched: z.boolean().optional(),
});

export const AgentEventSchema: z.ZodType<AgentEvent> = z
    .discriminatedUnion('eventType', [
        AgentRunStartedEventSchema,
        AgentRunCompletedEventSchema,
        LlmCallEventSchema,
        ToolCallEventSchema,
        TurnEvaluationEventSchema,
        FeedbackEventSchema,
        TurnLlmEvaluationEventSchema,
        StallBreakerEventSchema,
        RunFailureStreakEventSchema,
        ModelModulationEventSchema,
    ])
    .meta({ id: 'AgentEvent' });

export const IngestAgentEventsPayloadSchema = z
    .strictObject({
        events: z.array(AgentEventSchema),
    })
    .meta({ id: 'IngestAgentEventsPayload' });

export const IngestAgentEventsResponseSchema = z
    .strictObject({
        ingested: z.number(),
        status: z.string().optional(),
        error: z.string().optional(),
    })
    .meta({ id: 'IngestAgentEventsResponse' });

export const AgentMessageTypeSchema = z
    .union([
        z.literal(0),
        z.literal(1),
        z.literal(2),
        z.literal(3),
        z.literal(4),
        z.literal(5),
        z.literal(6),
        z.literal(7),
        z.literal(8),
        z.literal(9),
        z.literal(10),
        z.literal(11),
        z.literal(12),
        z.literal(13),
        z.literal(14),
    ])
    .meta({
        id: 'AgentMessageType',
        anyOf: undefined,
        type: 'number',
        enum: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14],
    }) as z.ZodType<AgentMessageType>;

export const AgentRunArtifactPathArraySchema = z.array(z.string()).meta({ id: 'AgentRunArtifactPathArray' });

export const UpdateAgentArtifactContentResponseSchema = z
    .strictObject({
        path: z.string(),
        generation: z.string(),
    })
    .meta({ id: 'UpdateAgentArtifactContentResponse', description: 'Result of a conditional agent artifact update.' });

export const UpdateAgentArtifactContentPayloadSchema = z
    .strictObject({
        content: z.string(),
        // The update is conditional on this token, so an empty one cannot name the generation it expects.
        generation: z
            .string()
            .min(1)
            .meta({ description: 'The blob generation the content was read at, as returned by the read.' }),
    })
    .meta({ id: 'UpdateAgentArtifactContentPayload', description: 'Conditional text update for an agent artifact.' });

export const TerminateAgentRunQuerySchema = z
    .strictObject({
        reason: z
            .string()
            .meta({ description: 'Why the run is being terminated. Takes precedence over a `reason` in the body.' })
            .optional(),
    })
    .meta({ id: 'TerminateAgentRunQuery' });

export const TerminateAgentRunResponseSchema = z
    .strictObject({
        message: z.string(),
        reason: z.string().optional(),
    })
    .meta({ id: 'TerminateAgentRunResponse', description: 'Response from terminating an agent run.' });

export const SignalAgentPayloadSchema = z.looseObject({}).meta({
    id: 'SignalAgentPayload',
    additionalProperties: true,
    description: 'Generic signal payload sent to a running agent workflow.',
});

const AgentRunTypeSchema = AppLifecycleSchemas.AgentRunTypeSchema;

export const PostAgentRunUpdateResponseSchema = z
    .strictObject({
        success: z.boolean(),
    })
    .meta({ id: 'PostAgentRunUpdateResponse', description: 'Response from posting an agent update.' });

export const FileProcessingStatusSchema = z.enum(['uploading', 'processing', 'ready', 'error']).meta({
    id: 'FileProcessingStatus',
    description: 'Status of a file being processed for conversation use.',
}) as z.ZodType<FileProcessingStatus>;

export const AgentRunArchiveStateSchema = z.enum(['none', 'pending', 'archiving', 'complete', 'failed']).meta({
    id: 'AgentRunArchiveState',
    description:
        'Archive lifecycle state for an agent run.\n\n- `none`:      No archive exists (default)\n- `pending`:   Terminal status recorded; archive workflow triggered\n- `archiving`: Archive workflow is running\n- `complete`:  Archive stored in GCS successfully\n- `failed`:    Archive attempt failed (see `last_archive_error`)',
});

export const ResourceRefSchema = z
    .strictObject({
        id: z.string(),
        name: z.string(),
        type: z.string(),
        email: z.string().optional(),
        description: z.string().optional(),
        version: z.number().optional(),
        status: z.string().optional(),
        tags: z.array(z.string()).optional(),
        endpoint: z.string().optional(),
    })
    .meta({ id: 'ResourceRef' });

export const AgentArtifactContentResponseSchema = z
    .strictObject({
        path: z.string(),
        content: z.string(),
        generation: z.string(),
    })
    .meta({
        id: 'AgentArtifactContentResponse',
        description: 'Text content and concurrency token for an agent artifact.',
    });

export const AgentArtifactUrlResponseSchema = z
    .strictObject({
        url: z.string(),
        path: z.string(),
    })
    .meta({ id: 'AgentArtifactUrlResponse', description: 'Signed artifact URL response for agent artifacts.' });

export const AllocateAgentRunBudgetPayloadSchema = z
    .union([
        z.strictObject({
            additional_tokens: z
                .number()
                .int()
                .positive()
                .meta({ description: 'Weighted tokens to add to the run allowance.' }),
        }),
        z.strictObject({
            additional_usd: z
                .number()
                .positive()
                .max(Number.MAX_SAFE_INTEGER / 1e9)
                .meta({ description: 'USD to add to the dollar allowance.' }),
        }),
    ])
    .meta({ id: 'AllocateAgentRunBudgetPayload', description: 'Add exactly one allowance: weighted tokens or USD.' });

export const SignalAgentResponseSchema = z
    .strictObject({
        status: z.string(),
        message: z.string(),
    })
    .meta({ id: 'SignalAgentResponse', description: 'Response from signaling an agent workflow.' });

const AgentRunSearchHitSchema = AppLifecycleSchemas.AgentRunSearchHitSchema;

export const ConversationFileSchema = z
    .strictObject({
        id: z.string().meta({ description: 'Unique ID for tracking this file (generated client-side)' }),
        name: z.string().meta({ description: 'Original filename' }),
        content_type: z.string().meta({ description: 'MIME type' }),
        size: z.number().meta({ description: 'Size in bytes' }),
        status: FileProcessingStatusSchema.meta({ description: 'Current processing status' }),
        artifact_path: z
            .string()
            .meta({ description: 'Artifact path (e.g., "files/document.pdf") - set after upload' })
            .optional(),
        reference: z
            .string()
            .meta({ description: 'Full artifact reference URI (e.g., "artifact:files/document.pdf")' })
            .optional(),
        md_path: z
            .string()
            .meta({ description: 'Path to extracted text markdown (e.g., "files/document.pdf.md")' })
            .optional(),
        text_extracted: z.boolean().meta({ description: 'Whether text extraction completed successfully' }).optional(),
        error: z.string().meta({ description: 'Error message if status is ERROR' }).optional(),
        started_at: z.number().meta({ description: 'Timestamp when upload started' }),
        completed_at: z.number().meta({ description: 'Timestamp when processing completed' }).optional(),
        consumed_at: z
            .number()
            .meta({
                description:
                    'Timestamp when this file was delivered to the agent as part of a user message. Once set, the file is no longer re-attached to later messages — it remains accessible to tools via its artifact_path/md_path.',
            })
            .optional(),
    })
    .meta({ id: 'ConversationFile', description: 'Represents a file being processed in a conversation workflow.' });

export const AutonomousRunResponseSchema = z
    .strictObject({
        interaction: z.string().meta({ description: 'Interaction ID or code (e.g. "sys:generic_question").' }),
        data: z.looseObject({}).meta({ description: 'Input parameters, typed per interaction' }).optional(),
        config: InteractionExecutionConfigurationSchema.meta({
            description: 'Execution configuration (environment, model, model_options, etc.)',
        }).optional(),
        interactive: z.boolean().meta({ description: 'Whether the agent accepts user input' }).optional(),
        tool_approval_mode: AgentToolApprovalModeSchema.meta({
            description: 'How side-effecting tool actions are approved for interactive runs.',
        }).optional(),
        tool_names: z
            .array(z.string())
            .meta({ description: 'Tools configured for this run (+/- syntax supported)' })
            .optional(),
        initial_skills: z
            .array(z.string())
            .meta({ description: 'Builtin system skills activated before the first model turn.' })
            .optional(),
        initial_tool_calls: z
            .array(InitialToolCallSchema)
            .meta({ description: 'Ordered, bounded hydration/read calls executed before the first model turn.' })
            .optional(),
        excluded_tools: z
            .array(z.string())
            .meta({
                description: 'Hard denylist of tool names: never exposed to the model, refused at execution time.',
            })
            .optional(),
        collection_id: z.string().meta({ description: 'Scoped collection (if any)' }).optional(),
        disabled_mcp_collections: z
            .array(z.string())
            .meta({
                description:
                    'Denylist of MCP tool-collection ids deactivated for this run. `undefined`/empty means all installed/connected MCP collections are active (back-compat, and new servers stay active by default). Listed collections are excluded even if connected.',
            })
            .optional(),
        content_type: ContentObjectTypeRefSchema.meta({
            description: 'Content type linked to this run — defines the schema for `properties`',
        }).optional(),
        visibility: ConversationVisibilitySchema.meta({ description: 'Conversation/process visibility' }).optional(),
        tags: z.array(z.string()).meta({ description: 'User-defined or system tags for categorization' }).optional(),
        categories: z.array(z.string()).meta({ description: 'Categories for organizing runs' }).optional(),
        properties: z
            .looseObject({})
            .meta({ description: 'Business metadata — typed by the linked content_type schema' })
            .optional(),
        source: RunSourceSchema.meta({ description: 'How the run was started' }).optional(),
        schedule_id: z
            .string()
            .meta({ description: 'Schedule ID — set when this run was triggered by a Temporal schedule' })
            .optional(),
        source_type: AgentRunTypeSchema.meta({ description: 'Replacement for legacy AgentRun.type' }).optional(),
        type: AgentRunTypeSchema.meta({
            description: 'Deprecated: Use source_type for creation source and run_type for runtime mode.',
            deprecated: true,
            'x-deprecated-message': 'Use source_type for creation source and run_type for runtime mode.',
        }).optional(),
        id: z.string().meta({ description: 'The stable identifier used by all client code' }),
        run_kind: z.literal('agent').meta({ description: 'Internal discriminator key' }),
        parent_run_id: z
            .string()
            .meta({
                description:
                    'Process run this agent belongs to — set when a process agent node recorded this run. Its conversation lives on the parent run under `workstream_id`.',
            })
            .optional(),
        workstream_id: z
            .string()
            .meta({ description: 'Workstream this run occupies inside its parent run (the process node id).' })
            .optional(),
        run_type: z.literal('autonomous'),
        account: z.string().meta({ description: 'Account ID' }),
        project: z.string().meta({ description: 'Project ID' }),
        workflow_id: z.string().meta({ description: 'Temporal workflow ID (stable across continueAsNew)' }).optional(),
        first_workflow_run_id: z
            .string()
            .meta({ description: 'First Temporal workflow run ID (used for Redis channel and artifact resolution)' })
            .optional(),
        artifacts_path: z.string().meta({ description: 'Artifact storage path for this run' }).optional(),
        status: AgentRunStatusSchema.meta({ description: 'Current status of the agent run' }),
        activity_state: ConversationActivityStateSchema.meta({
            description: 'Whether the agent is currently working or idle (waiting for user input)',
        }).optional(),
        started_by: z.string().meta({ description: 'User or service that initiated the run' }),
        started_at: z.string().meta({ description: 'When the run started', format: 'date-time' }),
        completed_at: z
            .string()
            .meta({ description: 'When the run completed (or failed/cancelled)', format: 'date-time' })
            .optional(),
        title: z.string().meta({ description: 'Conversation title (short, human-readable)' }).optional(),
        event_subscription_id: z
            .string()
            .meta({ description: 'Event subscription ID — set when this run was triggered by the event bus.' })
            .optional(),
        event_ref: EventRefSchema.meta({
            description: 'Event reference — set when this run was triggered by the event bus.',
        }).optional(),
        archive_state: AgentRunArchiveStateSchema.meta({ description: 'Archive lifecycle state' }).optional(),
        created_at: z.string().meta({ description: 'Timestamp when the document was created', format: 'date-time' }),
        updated_at: z
            .string()
            .meta({ description: 'Timestamp when the document was last updated', format: 'date-time' }),
        interaction_name: z.string().meta({ description: 'Human-readable interaction name' }).optional(),
        interactionRef: InteractionRefSchema,
        environmentRef: ResourceRefSchema.meta({
            description:
                'Resolved environment reference (name resolved from the `config.environment` id, or from `resolved_environment` when the run did not name one). Populated by the list endpoint; may be absent on other endpoints or when the id cannot be resolved, in which case consumers should fall back to `config.environment` or `resolved_environment`.',
        }).optional(),
        resolved_environment: z
            .string()
            .meta({
                description:
                    'Environment the run resolved to when it started, for example from an inference profile when `config` names no environment. Absent until the run has started, and on runs started before it was recorded.',
            })
            .optional(),
        resolved_model: z
            .string()
            .meta({
                description:
                    'Model the run resolved to when it started, for example from an inference profile when `config` names no model. Absent until the run has started, and on runs started before it was recorded. `config.model`, when set, is the model of later turns.',
            })
            .optional(),
        topic: z
            .string()
            .meta({ description: 'Conversation topic (longer description from topic analysis)' })
            .optional(),
        generate_topic: z
            .boolean()
            .meta({ description: 'Whether automatic conversation title/topic generation is enabled for this run.' })
            .optional(),
        generate_lessons: z
            .boolean()
            .meta({ description: 'Whether automatic lessons generation is enabled for this run.' })
            .optional(),
        lessons_learned: z
            .array(z.string())
            .meta({ description: 'Lessons learned from the conversation (extracted at completion)' })
            .optional(),
        evaluate: AgentEvaluateRequestSchema,
        evaluation: AgentRunEvaluationSchema.meta({ description: 'Evaluation summary of the run.' }).optional(),
        modulation_audit: AgentRunModulationAuditSchema.meta({
            description: 'Audit summary and event log of model and effort modulation during the run.',
        }).optional(),
        feedback: z
            .array(AgentRunFeedbackEntrySchema)
            .meta({ description: 'Retained user ratings on the run.' })
            .optional(),
        archived_at: z
            .string()
            .meta({ description: 'When the last successful archive completed', format: 'date-time' })
            .optional(),
        archive_version: z
            .number()
            .meta({ description: 'Archive format version (for forward compatibility)' })
            .optional(),
        last_archive_error: z
            .string()
            .meta({ description: "Last archive error message (when archive_state === 'failed')" })
            .optional(),
        forked_from: z
            .string()
            .meta({ description: 'Source agent run ID when this run was forked (enables message history chaining)' })
            .optional(),
    })
    .meta({
        id: 'AutonomousRunResponse',
        description:
            'AgentRun — the client-facing stable identity for a running or completed agent.\n\nAll operations use `id` as the sole identifier. Temporal workflow internals are never exposed to clients.',
    });

export const AgentRunSchema = z
    .strictObject({
        interaction: z.string().meta({ description: 'Interaction ID or code (e.g. "sys:generic_question").' }),
        data: z.looseObject({}).meta({ description: 'Input parameters, typed per interaction' }).optional(),
        config: InteractionExecutionConfigurationSchema.meta({
            description: 'Execution configuration (environment, model, model_options, etc.)',
        }).optional(),
        interactive: z.boolean().meta({ description: 'Whether the agent accepts user input' }).optional(),
        tool_approval_mode: AgentToolApprovalModeSchema.meta({
            description: 'How side-effecting tool actions are approved for interactive runs.',
        }).optional(),
        tool_names: z
            .array(z.string())
            .meta({ description: 'Tools configured for this run (+/- syntax supported)' })
            .optional(),
        initial_skills: z
            .array(z.string())
            .meta({ description: 'Builtin system skills activated before the first model turn.' })
            .optional(),
        initial_tool_calls: z
            .array(InitialToolCallSchema)
            .meta({ description: 'Ordered, bounded hydration/read calls executed before the first model turn.' })
            .optional(),
        excluded_tools: z
            .array(z.string())
            .meta({
                description: 'Hard denylist of tool names: never exposed to the model, refused at execution time.',
            })
            .optional(),
        collection_id: z.string().meta({ description: 'Scoped collection (if any)' }).optional(),
        disabled_mcp_collections: z
            .array(z.string())
            .meta({
                description:
                    'Denylist of MCP tool-collection ids deactivated for this run. `undefined`/empty means all installed/connected MCP collections are active (back-compat, and new servers stay active by default). Listed collections are excluded even if connected.',
            })
            .optional(),
        content_type: ContentObjectTypeRefSchema.meta({
            description: 'Content type linked to this run — defines the schema for `properties`',
        }).optional(),
        visibility: ConversationVisibilitySchema.meta({ description: 'Conversation/process visibility' }).optional(),
        tags: z.array(z.string()).meta({ description: 'User-defined or system tags for categorization' }).optional(),
        categories: z.array(z.string()).meta({ description: 'Categories for organizing runs' }).optional(),
        properties: z
            .looseObject({})
            .meta({ description: 'Business metadata — typed by the linked content_type schema' })
            .optional(),
        source: RunSourceSchema.meta({ description: 'How the run was started' }).optional(),
        schedule_id: z
            .string()
            .meta({ description: 'Schedule ID — set when this run was triggered by a Temporal schedule' })
            .optional(),
        source_type: AgentRunTypeSchema.meta({ description: 'Replacement for legacy AgentRun.type' }).optional(),
        type: AgentRunTypeSchema.meta({
            description: 'Deprecated: Use source_type for creation source and run_type for runtime mode.',
            deprecated: true,
            'x-deprecated-message': 'Use source_type for creation source and run_type for runtime mode.',
        }).optional(),
        id: z.string().meta({ description: 'The stable identifier used by all client code' }),
        run_kind: z.literal('agent').meta({ description: 'Internal discriminator key' }),
        parent_run_id: z
            .string()
            .meta({
                description:
                    'Process run this agent belongs to — set when a process agent node recorded this run. Its conversation lives on the parent run under `workstream_id`.',
            })
            .optional(),
        workstream_id: z
            .string()
            .meta({ description: 'Workstream this run occupies inside its parent run (the process node id).' })
            .optional(),
        run_type: z.literal('autonomous').meta({ description: 'Public-facing runtime mode' }),
        account: z.string().meta({ description: 'Account ID' }),
        project: z.string().meta({ description: 'Project ID' }),
        workflow_id: z.string().meta({ description: 'Temporal workflow ID (stable across continueAsNew)' }).optional(),
        first_workflow_run_id: z
            .string()
            .meta({ description: 'First Temporal workflow run ID (used for Redis channel and artifact resolution)' })
            .optional(),
        artifacts_path: z.string().meta({ description: 'Artifact storage path for this run' }).optional(),
        status: AgentRunStatusSchema.meta({ description: 'Current status of the agent run' }),
        activity_state: ConversationActivityStateSchema.meta({
            description: 'Whether the agent is currently working or idle (waiting for user input)',
        }).optional(),
        started_by: z.string().meta({ description: 'User or service that initiated the run' }),
        started_at: z.string().meta({ description: 'When the run started', format: 'date-time' }),
        completed_at: z
            .string()
            .meta({ description: 'When the run completed (or failed/cancelled)', format: 'date-time' })
            .optional(),
        title: z.string().meta({ description: 'Conversation title (short, human-readable)' }).optional(),
        event_subscription_id: z
            .string()
            .meta({ description: 'Event subscription ID — set when this run was triggered by the event bus.' })
            .optional(),
        event_ref: EventRefSchema.meta({
            description: 'Event reference — set when this run was triggered by the event bus.',
        }).optional(),
        archive_state: AgentRunArchiveStateSchema.meta({ description: 'Archive lifecycle state' }).optional(),
        created_at: z.string().meta({ description: 'Timestamp when the document was created', format: 'date-time' }),
        updated_at: z
            .string()
            .meta({ description: 'Timestamp when the document was last updated', format: 'date-time' }),
        interaction_name: z.string().meta({ description: 'Human-readable interaction name' }).optional(),
        interactionRef: InteractionRefSchema,
        environmentRef: ResourceRefSchema.meta({
            description:
                'Resolved environment reference (name resolved from the `config.environment` id, or from `resolved_environment` when the run did not name one). Populated by the list endpoint; may be absent on other endpoints or when the id cannot be resolved, in which case consumers should fall back to `config.environment` or `resolved_environment`.',
        }).optional(),
        resolved_environment: z
            .string()
            .meta({
                description:
                    'Environment the run resolved to when it started, for example from an inference profile when `config` names no environment. Absent until the run has started, and on runs started before it was recorded.',
            })
            .optional(),
        resolved_model: z
            .string()
            .meta({
                description:
                    'Model the run resolved to when it started, for example from an inference profile when `config` names no model. Absent until the run has started, and on runs started before it was recorded. `config.model`, when set, is the model of later turns.',
            })
            .optional(),
        topic: z
            .string()
            .meta({ description: 'Conversation topic (longer description from topic analysis)' })
            .optional(),
        generate_topic: z
            .boolean()
            .meta({ description: 'Whether automatic conversation title/topic generation is enabled for this run.' })
            .optional(),
        generate_lessons: z
            .boolean()
            .meta({ description: 'Whether automatic lessons generation is enabled for this run.' })
            .optional(),
        lessons_learned: z
            .array(z.string())
            .meta({ description: 'Lessons learned from the conversation (extracted at completion)' })
            .optional(),
        evaluate: AgentEvaluateRequestSchema,
        evaluation: AgentRunEvaluationSchema.meta({ description: 'Evaluation summary of the run.' }).optional(),
        modulation_audit: AgentRunModulationAuditSchema.meta({
            description: 'Audit summary and event log of model and effort modulation during the run.',
        }).optional(),
        feedback: z
            .array(AgentRunFeedbackEntrySchema)
            .meta({ description: 'Retained user ratings on the run.' })
            .optional(),
        archived_at: z
            .string()
            .meta({ description: 'When the last successful archive completed', format: 'date-time' })
            .optional(),
        archive_version: z
            .number()
            .meta({ description: 'Archive format version (for forward compatibility)' })
            .optional(),
        last_archive_error: z
            .string()
            .meta({ description: "Last archive error message (when archive_state === 'failed')" })
            .optional(),
        forked_from: z
            .string()
            .meta({ description: 'Source agent run ID when this run was forked (enables message history chaining)' })
            .optional(),
    })
    .meta({
        id: 'AgentRun',
        description:
            'AgentRun — the client-facing stable identity for a running or completed agent.\n\nAll operations use `id` as the sole identifier. Temporal workflow internals are never exposed to clients.',
    });

export const CreateAgentRunPayloadSchema = z
    .strictObject({
        interaction: z.string().min(1).meta({ description: 'Interaction ID or code (e.g. "sys:generic_question").' }),
        ...ConversationEnrichmentFields,
        evaluate: AgentEvaluateRequestSchema,
        data: z.looseObject({}).meta({ description: 'Input parameters, typed per interaction' }).optional(),
        config: InteractionExecutionConfigurationSchema.meta({
            description: 'Execution configuration (environment, model, model_options, etc.)',
        }).optional(),
        interactive: z.boolean().meta({ description: 'Whether the agent accepts user input' }).optional(),
        tool_approval_mode: AgentToolApprovalModeSchema.meta({
            description: 'How side-effecting tool actions are approved for interactive runs.',
        }).optional(),
        tool_names: z
            .array(z.string())
            .meta({ description: 'Tools configured for this run (+/- syntax supported)' })
            .optional(),
        initial_skills: z
            .array(z.string())
            .meta({ description: 'Builtin system skills activated before the first model turn.' })
            .optional(),
        initial_tool_calls: z
            .array(InitialToolCallSchema)
            .meta({ description: 'Ordered, bounded hydration/read calls executed before the first model turn.' })
            .optional(),
        excluded_tools: z
            .array(z.string())
            .meta({
                description: 'Hard denylist of tool names: never exposed to the model, refused at execution time.',
            })
            .optional(),
        collection_id: z.string().meta({ description: 'Scoped collection (if any)' }).optional(),
        disabled_mcp_collections: z
            .array(z.string())
            .meta({
                description:
                    'Denylist of MCP tool-collection ids deactivated for this run. `undefined`/empty means all installed/connected MCP collections are active (back-compat, and new servers stay active by default). Listed collections are excluded even if connected.',
            })
            .optional(),
        content_type: ContentObjectTypeRefSchema.meta({
            description: 'Content type linked to this run — defines the schema for `properties`',
        }).optional(),
        visibility: ConversationVisibilitySchema.meta({ description: 'Conversation visibility' }).optional(),
        tags: z.array(z.string()).meta({ description: 'User-defined or system tags for categorization' }).optional(),
        categories: z
            .array(z.string())
            .meta({ description: 'Categories for organizing runs (e.g. "support", "analysis", "generation")' })
            .optional(),
        properties: z
            .looseObject({})
            .meta({ description: 'Business metadata — typed by the linked content_type schema' })
            .optional(),
        source: RunSourceSchema.meta({ description: 'How the run was started' }).optional(),
        schedule_id: z
            .string()
            .meta({ description: 'Schedule ID — set when this run was triggered by a Temporal schedule' })
            .optional(),
        source_type: AgentRunTypeSchema.meta({ description: 'How the run was created' }).optional(),
        type: AgentRunTypeSchema.meta({
            description: 'Deprecated: Use source_type for creation source and run_type for runtime mode.',
            deprecated: true,
            'x-deprecated-message': 'Use source_type for creation source and run_type for runtime mode.',
        }).optional(),
        search_scope: AgentSearchScopeSchema.meta({ description: 'Search scope for RAG queries' }).optional(),
        user_channels: z
            .array(UserChannelSchema)
            .meta({ description: 'User communication channels (email, interactive)' })
            .optional(),
        checkpoint_tokens: z
            .number()
            .meta({
                description:
                    'Token budget for checkpointing, in thousands (K). Wins over every other checkpoint setting.',
            })
            .optional(),
        checkpoint: AgentCheckpointConfigurationSchema.meta({
            description:
                "Structured checkpoint override for this run. Field-wise it takes precedence over the interaction's `agent_runner_options.checkpoint` and the project's `configuration.agent.checkpoint`; the legacy `checkpoint_tokens` above still wins over everything when set.",
        }).optional(),
        budget: AgentBudgetConfigurationSchema.meta({
            description:
                "Token budget for this run and its subagent workstreams. Field-wise it takes precedence over the interaction's `agent_runner_options.budget` and the project's `configuration.agent.budget`.",
        }).optional(),
        max_iterations: z.number().meta({ description: 'Maximum conversation iterations (default: 20)' }).optional(),
        final_verification: z
            .boolean()
            .meta({
                description:
                    'When true, a non-interactive free-form run takes one extra turn after its answer to check that the task is complete. Off by default. Not kept on restart or fork.',
            })
            .optional(),
        notify_endpoints: z.array(z.string()).meta({ description: 'Webhook URLs to notify on completion' }).optional(),
        debug_mode: z.boolean().meta({ description: 'Enable debug mode for verbose logging' }).optional(),
        started_by: z
            .string()
            .meta({ description: 'Principal ref of the user who initiated the run (for server-to-server forwarding)' })
            .optional(),
        idempotency_key: AgentRunIdempotencyKeySchema.optional(),
    })
    .meta({
        id: 'CreateAgentRunPayload',
        description:
            'Payload to create and start a new agent run. A linked `content_type` needs a non-empty `name`: the run ' +
            'stores it.',
        // Stated here rather than on the shared `ContentObjectTypeRef`, whose other uses do not require a name.
        allOf: [{ properties: { content_type: { properties: { name: { minLength: 1 } } } } }],
    });

/**
 * The other shape `POST /agents` accepts — a process run rather than an agent run.
 *
 * `AgentsApi.start` is overloaded on exactly these two payloads and the handler branches on
 * `isProcessStartPayload`, so an endpoint contract naming only the agent one rejects every process
 * start: it has no `interaction`, and its own fields read as undeclared extras.
 */
const processRunFields = {
    // Optional here on purpose: `isProcessStartPayload` only rejects a run_type it cannot parse, so a
    // process start that omits it is valid today and requiring it would reject those callers.
    run_type: ProcessSchemas.ProcessRunTypeSchema.optional(),
    process_version: z
        .number()
        .meta({ description: 'Published process version to pin. Defaults to the head revision.' })
        .optional(),
    data: z.looseObject({}).meta({ description: 'Input parameters, typed per process.' }).optional(),
    config: ProcessSchemas.ProcessRunConfigSchema.optional(),
    visibility: ConversationVisibilitySchema.optional(),
    tags: z.array(z.string()).optional(),
    categories: z.array(z.string()).optional(),
    source: RunSourceSchema.meta({ description: 'How the run was started' }).optional(),
    started_by: z
        .string()
        .meta({ description: 'Principal ref of the user who initiated the run (for server-to-server forwarding)' })
        .optional(),
};

/**
 * Starting a stored process by id.
 *
 * Split from {@link CreateProcessRunWithDefinitionPayloadSchema} rather than making both references
 * optional, because the process reference is what `isProcessStartPayload` actually keys on. With both
 * optional this branch would match ANY object, and the union below would then accept an agent payload
 * whose `interaction` was misspelled — making the agent branch's validation worthless.
 */
export const CreateProcessRunByIdPayloadSchema = z
    .object({ ...processRunFields, process_id: z.string().meta({ description: 'Process to start.' }) })
    .meta({ id: 'CreateProcessRunByIdPayload', description: 'Payload to start a stored process by id.' });

/**
 * Starting a process from an inline definition that is not stored. See the sibling above.
 *
 * The field carries no `.meta({description})`: `ProcessDefinitionBody` is recursive, and re-metaing a
 * registered recursive component clones it under the same id with a different shape, which the
 * adapter rejects as a duplicate.
 */
export const CreateProcessRunWithDefinitionPayloadSchema = z
    .object({ ...processRunFields, process_definition: ProcessSchemas.ProcessDefinitionBodySchema })
    .meta({
        id: 'CreateProcessRunWithDefinitionPayload',
        description: 'Payload to start a process from an inline definition.',
    });

/**
 * What `POST /agents` actually accepts.
 *
 * A plain union rather than a discriminated one: the two kinds are told apart by which fields are
 * PRESENT, not by a shared literal, and OpenAPI's discriminator has to be required in every branch.
 */
export const CreateRunPayloadSchema = z
    .union([
        CreateAgentRunPayloadSchema,
        CreateProcessRunByIdPayloadSchema,
        CreateProcessRunWithDefinitionPayloadSchema,
    ])
    .meta({ id: 'CreateRunPayload', description: 'Payload to create and start an agent run or a process run.' });

export const SearchAgentRunsResponseSchema = z
    .strictObject({
        hits: z.array(AgentRunSearchHitSchema).meta({ description: 'Search results' }),
        total: z.number().meta({ description: 'Total matching results' }),
    })
    .meta({ id: 'SearchAgentRunsResponse', description: 'Response from the agent runs search endpoint.' });

// ----------------------------------------------------------------------------
// Message events: `details.event`
// ----------------------------------------------------------------------------
//
// `details.event` says what a message means, told apart by `event.type`. To extend it:
//
// 1. A new fact is a new `type`, a lowercase `namespace.verb` in a component of its own, added to the union below, to
//    the registry and to `EVENT_CHECKS` in `store/agent-message-events.ts`. Never a new `AgentMessageType` (servers
//    reject the ones they do not know) nor another tag beside `event`.
// 2. A new detail of an existing fact is a new optional field. Never change what a field means, never make an optional
//    field required, and keep the objects open (`z.object`): readers one release older must keep reading them.
// 3. One message carries one event, and a non-empty text for the readers that do not know its type.
// 4. Match events by `request_id` or `tool_use_id`, never by position.
// 5. The response publishes the union; the request (`PostAgentRunUpdateDetails`) takes any `event.type`, so that a
//    server one release older than the sender does not reject the message.

export const ApprovalDecisionOutcomeSchema = z.enum(['allowed', 'denied', 'expired', 'interrupted']).meta({
    id: 'ApprovalDecisionOutcome',
    description:
        'How a tool approval prompt was closed: `expired` when nobody answered in time, `interrupted` when a user ' +
        'message arrived instead of an answer.',
});

export const ApprovalDecidedEventSchema = z
    .object({
        type: z.literal('approval.decided'),
        request_id: z.string().meta({ description: 'The prompt this decision closes.' }),
        tool_use_id: z.string().meta({ description: 'The tool call the decision is about.' }),
        outcome: ApprovalDecisionOutcomeSchema,
        origin: ToolApprovalOriginSchema,
        scope: z.enum(['once', 'run']).optional().meta({
            description: 'What a user allowed: this call only, or this action for the rest of the run.',
        }),
        edit: z
            .object({
                accepted: z.boolean().meta({
                    description:
                        'False when the edited arguments were refused with the decision. The call can still be refused ' +
                        'later, when its arguments are checked against the schema of a remote tool or by the tool.',
                }),
                changed_keys: z.array(z.string()).optional(),
                added_keys: z.array(z.string()).optional(),
                removed_keys: z.array(z.string()).optional(),
            })
            .optional()
            .meta({
                description: 'The user allowed the call with edited arguments. Names of arguments, never values.',
            }),
        reviewer: z
            .object({
                outcome: ToolApprovalReviewerOutcomeSchema,
                risk_level: ToolApprovalRiskLevelSchema,
                rationale: z.string(),
            })
            .optional()
            .meta({ description: "The approval reviewer's verdict, when it was consulted." }),
    })
    .meta({
        id: 'ApprovalDecidedEvent',
        description: 'A tool approval prompt was closed. The first one for a `request_id` counts.',
    });

export const InputAnswerOutcomeSchema = z.enum(['answered', 'declined']).meta({
    id: 'InputAnswerOutcome',
    description: 'Whether the user answered a question or declined to.',
});

export const InputAnsweredEventSchema = z
    .object({
        type: z.literal('input.answered'),
        request_id: z.string().meta({ description: 'The prompt that was answered.' }),
        tool_use_id: z.string().optional(),
        outcome: InputAnswerOutcomeSchema,
        answer_acks: z.array(z.string()).optional().meta({
            description: "The `ack` of the user's messages that hold the answer.",
        }),
    })
    .meta({ id: 'InputAnsweredEvent', description: 'The user replied to a question the agent asked.' });

export const InputClosedEventSchema = z
    .object({
        type: z.literal('input.closed'),
        request_id: z.string().meta({ description: 'The prompt that no longer takes an answer.' }),
        tool_use_id: z.string().optional(),
        reason: z.enum(['timeout', 'run_deadline']),
    })
    .meta({ id: 'InputClosedEvent', description: 'A question the agent asked expired without an answer.' });

export const ApprovalRequestedEventSchema = z
    .object({
        type: z.literal('approval.requested'),
        request_id: z.string(),
        tool_use_id: z.string(),
        tool_name: z.string(),
        tool_title: z.string().optional(),
        approval_key: z.string(),
        summary: z.string().optional(),
        target: z.string().optional(),
        input: z.record(z.string(), z.unknown()).optional().meta({
            description: 'The arguments of the call, with secrets redacted.',
        }),
        supports_edit: z.boolean().optional(),
        ux: z.looseObject({}).optional().meta({ description: 'How to render the prompt.' }),
    })
    .meta({ id: 'ApprovalRequestedEvent', description: 'The agent waits for the approval of a tool call.' });

export const InputRequestedEventSchema = z
    .object({
        type: z.literal('input.requested'),
        request_id: z.string(),
        tool_use_id: z.string().optional(),
        kind: z.enum(['question', 'mcp_connect']),
        ux: z.looseObject({}).optional().meta({ description: 'How to render the prompt.' }),
    })
    .meta({ id: 'InputRequestedEvent', description: 'The agent asks the user a question, or to connect a server.' });

const toolEventFields = {
    tool_use_id: z.string().optional().meta({ description: 'The tool call. Older messages do not have it.' }),
    tool_name: z.string(),
    tool_run_id: z.string().optional(),
    iteration: z.number().optional(),
    duration_ms: z.number().optional(),
};

export const ToolStartedEventSchema = z
    .object({ type: z.literal('tool.started'), ...toolEventFields })
    .meta({ id: 'ToolStartedEvent', description: 'A tool call started.' });

export const ToolProgressEventSchema = z
    .object({ type: z.literal('tool.progress'), ...toolEventFields })
    .meta({ id: 'ToolProgressEvent', description: 'A running tool call reported a step.' });

export const ToolCompletedEventSchema = z
    .object({ type: z.literal('tool.completed'), ...toolEventFields })
    .meta({ id: 'ToolCompletedEvent', description: 'A tool call returned.' });

export const ToolFailedEventSchema = z
    .object({ type: z.literal('tool.failed'), ...toolEventFields })
    .meta({ id: 'ToolFailedEvent', description: 'A tool call failed, or did not run.' });

export const PlanUpdatedEventSchema = z
    .object({ type: z.literal('plan.updated'), plan: z.array(PlanTaskSchema) })
    .meta({ id: 'PlanUpdatedEvent', description: 'The whole plan of the agent, as it now stands.' });

export const BatchProgressEventSchema = z
    .object({
        type: z.literal('batch.progress'),
        batch_id: z.string(),
        tool_name: z.string(),
        total: z.number(),
        completed: z.number(),
        succeeded: z.number(),
        failed: z.number(),
        items: z.array(
            z.object({
                id: z.string(),
                status: z.enum(['pending', 'running', 'success', 'error']),
                message: z.string().optional(),
                duration_ms: z.number().optional(),
            }),
        ),
        started_at: z.number(),
        completed_at: z.number().optional(),
    })
    .meta({ id: 'BatchProgressEvent', description: 'Where the items of a batch tool call stand.' });

export const FilesUpdatedEventSchema = z
    .object({
        type: z.literal('files.updated'),
        batch_id: z.string(),
        files: z.array(ConversationFileSchema),
        pending_count: z.number(),
        ready_count: z.number(),
        error_count: z.number(),
    })
    .meta({ id: 'FilesUpdatedEvent', description: 'Where the files the user attached stand.' });

export const WorkstreamCancelingEventSchema = z
    .object({
        type: z.literal('workstream.canceling'),
        launch_id: z.string().meta({ description: 'The launch being canceled.' }),
        workstream_id: z.string(),
    })
    .meta({
        id: 'WorkstreamCancelingEvent',
        description: 'A sub-agent was asked to stop. How it ended comes in a later message.',
    });

export const AgentMessageEventSchema = z
    .discriminatedUnion('type', [
        ApprovalRequestedEventSchema,
        ApprovalDecidedEventSchema,
        InputRequestedEventSchema,
        InputAnsweredEventSchema,
        InputClosedEventSchema,
        ToolStartedEventSchema,
        ToolProgressEventSchema,
        ToolCompletedEventSchema,
        ToolFailedEventSchema,
        PlanUpdatedEventSchema,
        BatchProgressEventSchema,
        FilesUpdatedEventSchema,
        WorkstreamCancelingEventSchema,
    ])
    .meta({
        id: 'AgentMessageEvent',
        description: 'What an agent message means. New types are added over time: ignore the ones you do not know.',
    });

export const AgentMessageOutcomeSchema = z.enum(['success', 'interrupted', 'cancelled', 'failed']).meta({
    id: 'AgentMessageOutcome',
    description:
        'How a turn or a run ended. `interrupted` means it waits for someone: an answer, an approval or more budget.',
});

// Loose, so a count added later is accepted by a server that does not know it yet.
export const AgentTokenUsageSchema = z
    .looseObject({
        provider: z.string().optional(),
        model: z.string().optional(),
        input_tokens: z
            .number()
            .meta({ description: 'All input tokens, including the cached and cache-write ones.' })
            .optional(),
        output_tokens: z.number().meta({ description: 'All output tokens, including reasoning.' }).optional(),
        cached_input_tokens: z.number().meta({ description: 'Part of `input_tokens` read from a cache.' }).optional(),
        cache_write_input_tokens: z
            .number()
            .meta({ description: 'Part of `input_tokens` written to a cache.' })
            .optional(),
        reasoning_tokens: z.number().meta({ description: 'Part of `output_tokens` spent on reasoning.' }).optional(),
        total_tokens: z.number().meta({ description: '`input_tokens` plus `output_tokens`.' }).optional(),
        incomplete: z
            .boolean()
            .meta({ description: 'True when at least one call reported no usage, or only part of it.' })
            .optional(),
    })
    .meta({
        id: 'AgentTokenUsage',
        description: 'Tokens used with one model. A count that is absent is unknown, not zero.',
    });

export const AgentMessageDetailsSchema = z
    .looseObject({
        event: AgentMessageEventSchema.optional(),
        ack: z.string().optional(),
        event_class: z.string().optional(),
        tool: z.string().optional(),
        tools: z.array(z.string()).optional(),
        tool_event: z.enum(['started', 'progress', 'completed', 'failed']).optional(),
        streamed: z.boolean().optional(),
        display_role: z.string().optional(),
        activity_id: z.string().optional(),
        activity_group_id: z.string().optional(),
        batch_id: z.string().optional(),
        tool_run_id: z.string().optional(),
        tool_use_id: z.string().optional(),
        tool_status: z.enum(['running', 'completed', 'error', 'warning']).optional(),
        input: z
            .unknown()
            .meta({
                description:
                    'The arguments of the tool call. Sent for a call that was refused, and for every call when the ' +
                    'project setting `agent.show_tool_arguments` is on. Common secrets are redacted, not all of them.',
            })
            .optional(),
        input_truncated: z
            .boolean()
            .meta({ description: 'Some arguments are shortened in `input`, or `input` is left out as too large.' })
            .optional(),
        tool_iteration: z.number().optional(),
        message_to_human: z.string().optional(),
        duration_ms: z.number().optional(),
        observation: z.unknown().optional(),
        token_usage: ExecutionTokenUsageSchema.optional(),
        checkpoint_at: z.number().optional(),
        checkpoint_threshold: z.number().optional(),
        workflow_run_id: z.string().optional(),
        citations: z.array(AnswerCitationSchema).optional().meta({
            description: 'On an answer: its `[cite:…]` citations, located on their pages, in the order they appear.',
        }),
        outputFiles: z.array(z.string()).optional(),
        files: z
            .array(
                z.union([ConversationFileSchema, z.string()]).meta({
                    anyOf: undefined,
                    oneOf: [{ $ref: 'ConversationFile' }, { type: 'string' }],
                }),
            )
            .optional(),
        plan: z.array(PlanTaskSchema).optional(),
        resources: z
            .array(AgentResourceReferenceSchema)
            .meta({
                description:
                    'Deep-linkable references to resources a tool created/updated/deleted (see AgentResourceReference).',
            })
            .optional(),
        launch_tool_use_id: z
            .string()
            .optional()
            .meta({
                description:
                    'On a message about the launch, resume or end of a sub-agent: the tool call that launched or resumed ' +
                    'it. An error with it and no `launch_id` says that the launch failed.',
            }),
        resume_count: z
            .number()
            .optional()
            .meta({
                description:
                    'On a message about the launch, resume or end of a sub-agent: how many times it was resumed. It keeps ' +
                    'its `launch_id`, so the highest count is the current one. Absent on its first run.',
            }),
        deadline_ms: z
            .number()
            .optional()
            .meta({
                description:
                    'On a message about the launch, resume or end of a sub-agent: how long it may run, in milliseconds from ' +
                    'that launch or resume.',
            }),
        reports_end: z
            .boolean()
            .optional()
            .meta({
                description:
                    'On the launch of a sub-agent: its end is posted when it happens, not once the agent reads it, so ' +
                    'there is no need to poll for it.',
            }),
        streaming_id: z.string().optional(),
        streaming_id_scope: z.enum(['workflow_run', 'workstream']).optional(),
        reasoning_streaming_id: z
            .string()
            .meta({
                description:
                    'On the stored reasoning of an answer: the streaming_id its chunks had. It replaces only the `reasoning` parts of that stream, whose text stays until the answer itself is stored.',
            })
            .optional(),
        chunk_index: z
            .number()
            .meta({
                description:
                    'On a streaming chunk: its position among the chunks of its streaming_id, from 0. A chunk at or below the last position received was already delivered.',
            })
            .optional(),
        part_id: z
            .string()
            .meta({
                description:
                    'On a streaming chunk: the part of the generated message it extends, unique within its streaming_id. Absent from servers that do not separate the parts.',
            })
            .optional(),
        part_type: z
            .string()
            .meta({
                description:
                    'On a streaming chunk: what its part holds. `text` is the answer, `reasoning` is what the model thinks before or between it. Ignore a part whose type you do not know.',
            })
            .optional(),
        is_final: z.boolean().optional(),
        is_discarded: z
            .boolean()
            .meta({
                description:
                    'True on the last chunk of an attempt that failed: drop every chunk received with this streaming_id.',
            })
            .optional(),
        status_reason: z
            .string()
            .meta({ description: 'Why the run posted this status, such as `user_stopped` or `awaiting_budget`.' })
            .optional(),
        outcome: AgentMessageOutcomeSchema.meta({
            description:
                'How it ended. On IDLE and REQUEST_INPUT it describes the turn; on COMPLETE and TERMINATED, the run. ' +
                'Absent means unknown, not success.',
        }).optional(),
        error_code: z
            .string()
            .meta({
                description:
                    'Why the turn or run failed. An open list; expect new values. Known: `rate_limit`, `timeout`, ' +
                    '`sandbox_unavailable`, `provider_unavailable`, `provider_rejected`, `permission`, `not_found`, ' +
                    '`validation`, `contract_rejection`, `context_too_long`, `output_limit`, `max_iterations`, ' +
                    '`budget_exhausted`, `tool_loop`, `invalid_tools`, `tool_failure_budget`, `content_filter`, ' +
                    '`agent_failure`, `tool_runtime`, `unknown`.',
            })
            .optional(),
        error_message: z
            .string()
            .meta({
                description:
                    'A description of the failure that is safe to show to anyone. It never contains the raw cause, ' +
                    'which `message`, `original_error` and `root_cause` may.',
            })
            .optional(),
        retryable: z
            .boolean()
            .meta({
                description:
                    'Whether the same request, sent again unchanged, may succeed. Absent when it is not known.',
            })
            .optional(),
        turn_usage: z
            .array(AgentTokenUsageSchema)
            .meta({
                description:
                    'Tokens used since the previous turn ended, one entry per provider and model. Work delegated ' +
                    'to another workstream is reported there. `token_usage` is the last model call only.',
            })
            .optional(),
        _optimistic: z.boolean().optional(),
        _messageId: z.string().optional(),
        _deliveryStatus: z.enum(['sending', 'received', 'consumed', 'failed']).optional(),
    })
    .meta({ id: 'AgentMessageDetails' });

/** The details a producer posts: the same fields, with any `event.type` and any `outcome`. */
export const PostAgentRunUpdateDetailsSchema = AgentMessageDetailsSchema.extend({
    event: z
        .looseObject({ type: z.string().min(1) })
        .optional()
        .meta({ description: 'What the message means; see `AgentMessageEvent` for the known types.' }),
    outcome: z
        .string()
        .optional()
        .meta({ description: 'How the turn or the run ended; see `AgentMessageOutcome` for the known values.' }),
}).meta({ id: 'PostAgentRunUpdateDetails', description: 'Details of a message posted to the stream of an agent run.' });

export const CompactMessageSchema = z
    .strictObject({
        t: AgentMessageTypeSchema.meta({ description: 'Message type (integer enum)' }),
        m: z.string().meta({ description: 'Message content' }).optional(),
        w: z.string().meta({ description: 'Workstream ID (only when not "main")' }).optional(),
        d: AgentMessageDetailsSchema.nullable().meta({ description: 'Type-specific details' }).optional(),
        f: z
            .union([z.literal(0), z.literal(1)])
            .meta({
                anyOf: undefined,
                type: 'number',
                enum: [0, 1],
                description: 'Is final chunk (only for STREAMING_CHUNK, 0 or 1)',
            })
            .optional(),
        ts: z.number().meta({ description: 'Timestamp (only for stored/persisted messages)' }).optional(),
        seq: z
            .number()
            .int()
            .meta({
                description:
                    'Position of the message in its run, from 1, in the order the messages were stored. Only on ' +
                    'messages stored since it was introduced; never on streaming chunks.',
            })
            .optional(),
        i: z
            .string()
            .meta({ description: 'Activity ID for deduplication between streaming chunks and final messages' })
            .optional(),
    })
    .meta({
        id: 'CompactMessage',
        description:
            'Compact message format for efficient wire transfer. Primary type used throughout the system. ~85% smaller than legacy AgentMessage format.',
    });

export const PostAgentRunUpdatePayloadSchema = z
    .strictObject({
        timestamp: z.number().optional(),
        workflow_run_id: z.string().optional(),
        type: AgentMessageTypeSchema.optional(),
        message: z.string().optional(),
        details: PostAgentRunUpdateDetailsSchema.optional(),
        workstream_id: z.string().optional(),
    })
    .meta({
        id: 'PostAgentRunUpdatePayload',
        description: "Payload for posting an update into an agent's workflow stream.",
    });

export const AgentRunUpdatesResponseSchema = z
    .strictObject({
        messages: z.array(CompactMessageSchema),
    })
    .meta({ id: 'AgentRunUpdatesResponse', description: 'Response payload for retrieving compact agent updates.' });

export const AgentRunResponseSchema: z.ZodType = z
    .discriminatedUnion('run_type', [
        AutonomousRunResponseSchema,
        z.lazy(() => SupervisedRunResponseSchema) as unknown as z.ZodObject,
        z.lazy(() => ProgrammaticRunResponseSchema) as unknown as z.ZodObject,
    ])
    .meta({ id: 'AgentRunResponse' });

export const ListAgentRunsResponseSchema: z.ZodType = z
    .strictObject({
        items: z.array(z.lazy(() => AgentRunResponseSchema)),
        total_count: z.number(),
        next_cursor: nullableStringSchema,
    })
    .meta({ id: 'ListAgentRunsResponse' });

export const ProgrammaticRunResponseSchema: z.ZodType = z
    .strictObject({
        run_type: z.literal('programmatic'),
        id: z.string().meta({ description: 'The stable identifier used by all client code' }),
        run_kind: z.literal('process').meta({ description: 'Internal discriminator key' }),
        account: z.string().meta({ description: 'Account ID' }),
        project: z.string().meta({ description: 'Project ID' }),
        workflow_id: z.string().meta({ description: 'Temporal workflow ID (stable across continueAsNew)' }).optional(),
        first_workflow_run_id: z
            .string()
            .meta({ description: 'First Temporal workflow run ID (used for Redis channel and artifact resolution)' })
            .optional(),
        artifacts_path: z.string().meta({ description: 'Artifact storage path for this run' }).optional(),
        status: AgentRunStatusSchema.meta({ description: 'Current status of the run' }),
        activity_state: ConversationActivityStateSchema.meta({
            description: 'Whether the run is currently working or idle',
        }).optional(),
        visibility: ConversationVisibilitySchema.meta({ description: 'Conversation/process visibility' }).optional(),
        started_by: z.string().meta({ description: 'User or service that initiated the run' }),
        started_at: z.string().meta({ description: 'When the run started', format: 'date-time' }),
        completed_at: z
            .string()
            .meta({ description: 'When the run completed (or failed/cancelled)', format: 'date-time' })
            .optional(),
        title: z.string().meta({ description: 'Short human-readable title' }).optional(),
        tags: z.array(z.string()).meta({ description: 'User-defined or system tags for categorization' }).optional(),
        categories: z.array(z.string()).meta({ description: 'Categories for organizing runs' }).optional(),
        source: RunSourceSchema.meta({ description: 'How the run was started' }).optional(),
        source_type: AgentRunTypeSchema.meta({ description: 'Replacement for legacy AgentRun.type' }).optional(),
        schedule_id: z
            .string()
            .meta({ description: 'Schedule ID — set when this run was triggered by a Temporal schedule' })
            .optional(),
        event_subscription_id: z
            .string()
            .meta({ description: 'Event subscription ID — set when this run was triggered by the event bus.' })
            .optional(),
        event_ref: EventRefSchema.meta({
            description: 'Event reference — set when this run was triggered by the event bus.',
        }).optional(),
        archive_state: AgentRunArchiveStateSchema.meta({ description: 'Archive lifecycle state' }).optional(),
        created_at: z.string().meta({ description: 'Timestamp when the document was created', format: 'date-time' }),
        updated_at: z
            .string()
            .meta({ description: 'Timestamp when the document was last updated', format: 'date-time' }),
        process_id: z.string().optional(),
        process_definition_snapshot: z.lazy(() => ProcessDefinitionBodySchema),
        process_version: z.number().optional(),
        process_state: ProcessStateSchema,
        config: ProcessRunConfigSchema.optional(),
    })
    .meta({ id: 'ProgrammaticRunResponse' });

export const SupervisedRunResponseSchema: z.ZodType = z
    .strictObject({
        run_type: z.literal('supervised'),
        id: z.string().meta({ description: 'The stable identifier used by all client code' }),
        run_kind: z.literal('process').meta({ description: 'Internal discriminator key' }),
        account: z.string().meta({ description: 'Account ID' }),
        project: z.string().meta({ description: 'Project ID' }),
        workflow_id: z.string().meta({ description: 'Temporal workflow ID (stable across continueAsNew)' }).optional(),
        first_workflow_run_id: z
            .string()
            .meta({ description: 'First Temporal workflow run ID (used for Redis channel and artifact resolution)' })
            .optional(),
        artifacts_path: z.string().meta({ description: 'Artifact storage path for this run' }).optional(),
        status: AgentRunStatusSchema.meta({ description: 'Current status of the run' }),
        activity_state: ConversationActivityStateSchema.meta({
            description: 'Whether the run is currently working or idle',
        }).optional(),
        visibility: ConversationVisibilitySchema.meta({ description: 'Conversation/process visibility' }).optional(),
        started_by: z.string().meta({ description: 'User or service that initiated the run' }),
        started_at: z.string().meta({ description: 'When the run started', format: 'date-time' }),
        completed_at: z
            .string()
            .meta({ description: 'When the run completed (or failed/cancelled)', format: 'date-time' })
            .optional(),
        title: z.string().meta({ description: 'Short human-readable title' }).optional(),
        tags: z.array(z.string()).meta({ description: 'User-defined or system tags for categorization' }).optional(),
        categories: z.array(z.string()).meta({ description: 'Categories for organizing runs' }).optional(),
        source: RunSourceSchema.meta({ description: 'How the run was started' }).optional(),
        source_type: AgentRunTypeSchema.meta({ description: 'Replacement for legacy AgentRun.type' }).optional(),
        schedule_id: z
            .string()
            .meta({ description: 'Schedule ID — set when this run was triggered by a Temporal schedule' })
            .optional(),
        event_subscription_id: z
            .string()
            .meta({ description: 'Event subscription ID — set when this run was triggered by the event bus.' })
            .optional(),
        event_ref: EventRefSchema.meta({
            description: 'Event reference — set when this run was triggered by the event bus.',
        }).optional(),
        archive_state: AgentRunArchiveStateSchema.meta({ description: 'Archive lifecycle state' }).optional(),
        created_at: z.string().meta({ description: 'Timestamp when the document was created', format: 'date-time' }),
        updated_at: z
            .string()
            .meta({ description: 'Timestamp when the document was last updated', format: 'date-time' }),
        process_id: z.string().optional(),
        process_definition_snapshot: z.lazy(() => ProcessDefinitionBodySchema),
        process_version: z.number().optional(),
        process_state: ProcessStateSchema,
        config: ProcessRunConfigSchema.optional(),
    })
    .meta({ id: 'SupervisedRunResponse' });

export const AgentRunArtifactUploadHeadersSchema = z
    .object({
        'content-type': z.string().optional(),
    })
    .meta({ id: 'AgentRunArtifactUploadHeaders' });

export const AgentRunArtifactQuerySchema = z
    .object({
        url: z.boolean().optional(),
        disposition: z.enum(['inline', 'attachment']).optional(),
        filename: z.string().optional(),
    })
    .meta({ id: 'AgentRunArtifactQuery' });

export const AgentRunDetailsQuerySchema = z
    .object({
        from: z
            .string()
            .max(12000)
            .meta({
                description:
                    'Opaque history cursor from next_from; requires include_history. Invalid or expired cursors return a snapshot.',
            })
            .optional(),
        include_history: z.boolean().optional(),
        hydrate_payloads: z.boolean().optional(),
    })
    .meta({ id: 'AgentRunDetailsQuery' });

export const AgentRunArtifactsQuerySchema = z
    .object({
        visibility: z.enum(['user', 'internal', 'all']).optional(),
    })
    .meta({ id: 'AgentRunArtifactsQuery' });

export const ListAgentRunsEvaluationSeveritySchema = z
    .enum(['unrated', 'none', 'low', 'medium', 'high'])
    .meta({ id: 'ListAgentRunsEvaluationSeverity' });

export const ListAgentRunsQuerySchema = z
    .object({
        id: z.string().meta({ description: 'Filter by agent run ID' }).optional(),
        status: z.array(AgentRunStatusSchema).meta({ description: 'Filter by status (single or multiple)' }).optional(),
        interaction: z.string().meta({ description: 'Filter by interaction ID or code' }).optional(),
        started_by: z.string().meta({ description: 'Filter by user who started the run' }).optional(),
        since: z
            .string()
            .meta({ description: 'Only return runs started after this date', format: 'date-time' })
            .optional(),
        until: z
            .string()
            .meta({ description: 'Only return runs started at or before this date', format: 'date-time' })
            .optional(),
        limit: PageCountSchema.meta({ description: 'Maximum number of results (default: 50)' }).optional(),
        offset: PageCountSchema.meta({ description: 'Offset for pagination' }).optional(),
        cursor: z.string().meta({ description: 'Cursor for stable pagination' }).optional(),
        schedule_id: z.string().meta({ description: 'Filter by schedule ID' }).optional(),
        type: AgentRunTypeSchema.meta({ description: 'Filter by run type' }).optional(),
        run_type: z.array(RunTypeSchema).meta({ description: 'Filter by public runtime mode' }).optional(),
        run_kind: RunKindSchema.meta({ description: 'Filter by internal run discriminator' }).optional(),
        sort: z.enum(['started_at', 'updated_at']).meta({ description: 'Field to sort by' }).optional(),
        order: z.enum(['asc', 'desc']).meta({ description: 'Sort order' }).optional(),
        evaluation_severity: z
            .array(ListAgentRunsEvaluationSeveritySchema)
            .meta({ description: 'Filter by evaluation severity; `unrated` selects runs without an evaluation' })
            .optional(),
        evaluation_flag: z
            .array(TurnEvaluationFlagSchema)
            .meta({ description: 'Filter by evaluation flag (any of)' })
            .optional(),
        feedback_rating: AgentRunFeedbackRatingSchema.meta({
            description: 'Filter by last feedback rating',
        }).optional(),
        contradicted: z
            .boolean()
            .meta({ description: 'Only runs whose feedback or LLM evaluation contradicts the detectors' })
            .optional(),
        tags: z
            .array(z.string().min(1).max(256))
            .max(10)
            .meta({
                description:
                    'Only return runs that carry every one of these tags. A tag that contains a comma cannot be named',
            })
            .optional(),
        updated_since: z
            .string()
            .meta({ description: 'Only return runs updated at or after this date', format: 'date-time' })
            .optional(),
        activity_state: ConversationActivityStateSchema.meta({
            description:
                'Filter by activity state: `idle` selects runs that wait for user input, `working` every other run',
        }).optional(),
    })
    .meta({ id: 'ListAgentRunsQuery' });

export const AgentRunUpdatesQuerySchema = z
    .object({
        since: z.number().optional(),
    })
    .meta({ id: 'AgentRunUpdatesQuery' });

export const SearchAgentRunsQuerySchema = z
    .object({
        query: z
            .string()
            .meta({ description: 'Full-text search across name, title, topic, interaction_name, and content' })
            .optional(),
        status: z.array(AgentRunStatusSchema).meta({ description: 'Filter by status (single or multiple)' }).optional(),
        interaction: z.string().meta({ description: 'Filter by interaction ID or code' }).optional(),
        started_by: z.string().meta({ description: 'Filter by user who started the run' }).optional(),
        categories: z.array(z.string()).meta({ description: 'Filter by categories' }).optional(),
        tags: z.array(z.string()).meta({ description: 'Filter by tags' }).optional(),
        content_type_name: z.string().meta({ description: 'Filter by content type name' }).optional(),
        run_type: z.array(RunTypeSchema).meta({ description: 'Filter by public runtime mode' }).optional(),
        since: z
            .string()
            .meta({ description: 'Only return runs started after this date', format: 'date-time' })
            .optional(),
        until: z
            .string()
            .meta({ description: 'Only return runs started at or before this date', format: 'date-time' })
            .optional(),
        limit: z.number().min(0).meta({ description: 'Maximum number of results (default: 50)' }).optional(),
        offset: z
            .number()
            .min(0)
            .meta({
                description:
                    'Offset for pagination. `offset` plus `limit` (capped at 200, 50 when omitted) must be at most 10000.',
            })
            .optional(),
        sort: z
            .array(z.string())
            .meta({
                description:
                    "Multi-field sort. Each item has the form `field` or `field:order`, where   field is one of: `started_at`, `updated_at`   order is one of: `asc`, `desc` (default: `desc`) The first item is the primary sort; subsequent items are tie-breakers. Example: `['updated_at:desc', 'started_at:asc']`. Defaults to `['started_at:desc']` when omitted.",
            })
            .optional(),
    })
    .meta({ id: 'SearchAgentRunsQuery' });

export const StreamAgentRunQuerySchema = AgentRunUpdatesQuerySchema.extend({
    skipHistory: z.boolean().optional(),
    since_seq: z
        .number()
        .int()
        .min(0)
        .meta({
            description:
                'Resume after this `seq`: stored messages with a `seq` at or below it are not streamed again. ' +
                'Messages without a `seq` are still filtered by `since`.',
        })
        .optional(),
    end_after: z
        .number()
        .min(0)
        .meta({
            description:
                'The newest message timestamp the client already delivered, when it resumes with an overlap ' +
                '(`since` before it). A COMPLETE or TERMINATED message at or before it is still streamed, but ' +
                'does not end the stream: it belongs to what the client had already read, such as the previous ' +
                'attempt of a restarted run. Within that millisecond, `end_after_seq` tells a message stored after it.',
        })
        .optional(),
    end_after_seq: z
        .number()
        .int()
        .min(0)
        .meta({
            description:
                'The highest `seq` the client delivered in the `end_after` millisecond. A terminal message of that ' +
                'millisecond with a higher `seq` was stored after what the client read, and ends the stream. ' +
                'Without it, no terminal message of that millisecond ends the stream.',
        })
        .optional(),
}).meta({ id: 'StreamAgentRunQuery' });

export const StreamAgentRunDetailsQuerySchema = z
    .object({
        skip_history: z
            .boolean()
            .meta({
                description:
                    'Stream only the events recorded after the stream opened, without replaying the history of the ' +
                    'run. A client that loaded a snapshot before should load it again once the stream is open: an ' +
                    'event recorded between the two is in neither. Defaults to false.',
            })
            .optional(),
        signals_only: z
            .boolean()
            .meta({
                description:
                    'Send compact change notifications (event id, time and type) without decoded activity inputs ' +
                    'and results. Defaults to false.',
            })
            .optional(),
        mode: z.enum(['signals']).meta({ description: '`signals` is the same as `signals_only=true`.' }).optional(),
        last_event_id: z
            .string()
            .meta({
                description:
                    'Resume after this server-sent event id (`<runId>:<eventId>`): events up to it are not sent ' +
                    'again. For clients that cannot set the standard `Last-Event-ID` header, such as a new browser ' +
                    'EventSource; the header takes precedence. An id in another format is ignored.',
            })
            .optional(),
    })
    .meta({ id: 'StreamAgentRunDetailsQuery' });

export const RecordAgentRunPayloadSchema = z
    .strictObject({
        workflow_id: z.string(),
        first_workflow_run_id: z.string(),
        run_kind: z.literal('agent').optional(),
        interaction: z.string(),
        ...ConversationEnrichmentFields,
        evaluate: AgentEvaluateRequestSchema,
        parent_run_id: z.string().optional(),
        workstream_id: z.string().optional(),
        schedule_id: z.string().optional(),
        visibility: ConversationVisibilitySchema.optional(),
        data: z.looseObject({}).optional(),
        type: AgentRunTypeSchema.optional(),
    })
    .meta({ id: 'RecordAgentRunPayload' });

export const RecordRunPayloadSchema = z
    .union([RecordAgentRunPayloadSchema, RecordProcessRunPayloadSchema])
    .meta({ id: 'RecordRunPayload' });

export const UpdateAgentRunStatusPayloadSchema = z
    .strictObject({
        status: AgentRunStatusSchema.optional(),
        activity_state: ConversationActivityStateSchema.optional(),
        title: z.string().optional(),
        topic: z.string().optional(),
        lessons_learned: z.array(z.string()).optional(),
        properties: z.looseObject({}).optional(),
        content: z.string().optional(),
        disabled_mcp_collections: z.array(z.string()).optional(),
        tool_approval_mode: AgentToolApprovalModeSchema.optional(),
        model: z.string().min(1).optional(),
        effort: ReasoningEffortSchema.nullable().optional(),
        archive_state: AgentRunArchiveStateSchema.optional(),
        archived_at: z.string().optional(),
        archive_version: z.number().optional(),
        last_archive_error: z.string().optional(),
        sequence: z.number().optional(),
        process_state: ProcessStateSchema.optional(),
        evaluation_rollup: AgentRunEvaluationRollupSchema.optional(),
    })
    .meta({ id: 'UpdateAgentRunStatusPayload' });

export const AgentRunInternalsSchema = z
    .strictObject({
        id: z.string(),
        workflow_id: z.string().optional(),
        first_workflow_run_id: z.string().optional(),
        artifacts_path: z.string().optional(),
        status: AgentRunStatusSchema,
        run_kind: RunKindSchema.optional(),
        run_type: RunTypeSchema.optional(),
        interaction: z.string().optional(),
        interaction_name: z.string().optional(),
        config: z
            .union([InteractionExecutionConfigurationSchema, ProcessRunConfigSchema])
            .meta({
                description:
                    'Execution configuration of the run: an `InteractionExecutionConfiguration` for an agent run, a `ProcessRunConfig` for a process run (see `run_kind`).',
            })
            .optional(),
        interactive: z.boolean().optional(),
        process_id: z.string().optional(),
        process_definition_snapshot: ProcessDefinitionBodySchema.optional(),
        process_version: z.number().optional(),
        process_state: ProcessStateSchema.optional(),
        started_at: z.string().meta({ format: 'date-time' }),
        completed_at: z.string().meta({ format: 'date-time' }).optional(),
        started_by: z.string(),
        created_at: z.string().meta({ format: 'date-time' }),
        updated_at: z.string().meta({ format: 'date-time' }),
    })
    .meta({ id: 'AgentRunInternals' });
