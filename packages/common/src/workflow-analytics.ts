/**
 * Agent Observability Telemetry Types
 *
 * These types define the event-based model for agent observability.
 */

import type { AgentToolApprovalClass } from './apps.js';
import type { AgentRunFeedbackRating, AgentRunFeedbackReasonCode } from './store/agent-run.js';

// ============================================================================
// Enums
// ============================================================================

/**
 * Types of telemetry events
 */
export enum AgentEventType {
    AgentRunStarted = 'agent_run_started',
    AgentRunCompleted = 'agent_run_completed',
    LlmCall = 'llm_call',
    ToolCall = 'tool_call',
    /** Deterministic evaluation of one agent turn, emitted when the turn ends */
    TurnEvaluation = 'turn_evaluation',
    /** A user rating on an agent run, emitted by the server when it is recorded */
    Feedback = 'feedback',
    /** LLM evaluation verdict for one turn, emitted by the evaluation workflow */
    TurnLlmEvaluation = 'turn_llm_evaluation',
    /** The stall circuit breaker acted: a corrective was injected, or the loop was stopped */
    StallBreaker = 'stall_breaker',
    /** The last runs of one schedule or process all failed; emitted by the server when a run fails */
    RunFailureStreak = 'run_failure_streak',
    /** A model or reasoning-effort modulation decision (Turn-0 route, per-turn effort shift, mid-run escalation, or verification switch) */
    ModelModulation = 'model_modulation',
}

/**
 * Types of LLM calls in a conversation
 */
export enum LlmCallType {
    /** Initial conversation start */
    Start = 'start',
    /** Resuming with tool results */
    ResumeTools = 'resume_tools',
    /** Resuming with user message */
    ResumeUser = 'resume_user',
    /** Checkpoint resume (after conversation summarization) */
    Checkpoint = 'checkpoint',
    /** Nested interaction call from within tools */
    NestedInteraction = 'nested_interaction',
    /** Background inference attributed to an agent, such as topic generation */
    Background = 'background',
}

/**
 * Types of tools that can be called
 */
export enum TelemetryToolType {
    /** Built-in tools (e.g., plan, search) */
    Builtin = 'builtin',
    /** Interaction-based tools */
    Interaction = 'interaction',
    /** Remote/MCP tools */
    Remote = 'remote',
    /** Skill tools */
    Skill = 'skill',
}

// ============================================================================
// Evaluation vocabularies
// ============================================================================

/** How an agent turn ended. `ask_user` never ends a turn; its wait is measured inside the turn. */
export type TurnTerminalType = 'answer' | 'user_stopped' | 'completed' | 'failed' | 'cancelled' | 'interrupted';

/** Worst deterministic detector level. `none` means no detector fired, not that the turn succeeded. */
export type EvaluationSeverity = 'none' | 'low' | 'medium' | 'high';

/** Reasons behind an evaluation severity. */
export type TurnEvaluationFlag =
    | 'user_stopped_after_failure'
    | 'mutation_unsuccessful'
    | 'run_failed'
    | 'unrecovered_tool'
    | 'fail_streak'
    | 'identical_retry'
    | 'reread'
    | 'high_gather'
    | 'overhead'
    | 'followup_after_answer'
    | 'approval_denied'
    | 'circuit_breaker'
    | 'no_visible_answer'
    | 'answer_in_tool_preamble'
    | 'response_cut_off'
    | 'llm_retried'
    | 'unknown_tool'
    | 'invalid_tool_arguments'
    | 'context_near_full'
    | 'checkpoint_forced';

/** Outcome of one detector on one turn. */
export type TurnCheckState = 'fired' | 'fine' | 'not_checked';

/**
 * One detector's outcome on a turn. Every detector reports, so a reader can tell a check that passed
 * (`fine`) from one that had nothing to look at (`not_checked`).
 */
export interface TurnCheck {
    /** Detector name; the same vocabulary as the flags */
    name: TurnEvaluationFlag;
    state: TurnCheckState;
    /** The tool call that made the check fire, when one did */
    toolUseId?: string;
    /** The measures the check compared, with the threshold it used */
    facts?: Record<string, number | string | boolean>;
}

/**
 * Coarse class of a tool error, derived from the error text. `unknown_tool` is a call to a tool that does
 * not exist; `schema` is a call to a real tool with arguments that failed validation. `unknown_outcome` is a
 * side-effecting call whose request was sent but whose reply was lost, so the action may or may not have
 * taken effect.
 */
export type ToolErrorClass =
    | 'schema'
    | 'unknown_tool'
    | 'platform'
    | 'config'
    | 'environment'
    | 'unknown_outcome'
    | 'other';

/**
 * Reason codes recorded on a successful tool call whose result looks suspicious. They only measure: none of them
 * proves the result wrong, and apart from `attachment_omitted_for_model` and `output_truncated` the model sees the result
 * unchanged.
 *
 * - `empty_success`: no content and no files.
 * - `error_shaped_success`: a body shaped like an error (`{"error": …}`, `success: false`, an HTTP error page).
 * - `empty_collection`: an empty list, or an object whose only collections are empty.
 * - `schema_invalid`: an MCP tool's `structuredContent` does not match the `outputSchema` it declared.
 * - `schema_missing_structured`: an MCP tool declared an `outputSchema` but returned no `structuredContent`.
 * - `attachment_omitted_for_model`: the result carries an attachment the run's model cannot read in a tool result
 *   (audio for Claude or Gemini, an image type Claude refuses, …). Unlike the other codes this one does change what
 *   the model sees: the LLM driver replaces the attachment with a text note. The user still sees the attachment.
 * - `output_truncated`: a builtin tool's model call (an analysis or summary) stopped at a token limit
 *   (`finish_reason: length`), so its answer is incomplete. A free-text answer gets a note saying so before it; an
 *   answer to a caller's `result_schema` is left as it is, so this code does not mean the agent was warned.
 *
 * The list may grow; readers must accept codes they do not know.
 */
export const ToolResultChecks = {
    empty_success: 'empty_success',
    error_shaped_success: 'error_shaped_success',
    empty_collection: 'empty_collection',
    schema_invalid: 'schema_invalid',
    schema_missing_structured: 'schema_missing_structured',
    attachment_omitted_for_model: 'attachment_omitted_for_model',
    output_truncated: 'output_truncated',
} as const;

export type ToolResultCheck = (typeof ToolResultChecks)[keyof typeof ToolResultChecks];

/**
 * What checking a successful MCP result against the tool's declared `outputSchema` found. Recorded on every successful
 * MCP call, so violations can be counted among the calls that were actually checked.
 *
 * - `valid` / `invalid`: `structuredContent` matches the schema, or does not.
 * - `missing`: the tool declared a schema but returned no `structuredContent`.
 * - `absent`: no output schema is known for the tool (it declared none, or the catalog predates stored schemas).
 * - `unavailable`: the stored schema could not be read.
 * - `unchecked`: the schema could not be compiled.
 * - `unsupported_dialect`: the schema's `$schema` names a dialect the validator does not support (e.g. draft-04).
 *
 * The list may grow; readers must accept values they do not know.
 */
export type ToolOutputSchemaCheck =
    | 'valid'
    | 'invalid'
    | 'missing'
    | 'absent'
    | 'unavailable'
    | 'unchecked'
    | 'unsupported_dialect';

/**
 * How a tool call came to run, or not to run, under the tool approval policy.
 *
 * - `not_required`: the approval mode did not ask for approval of this call.
 * - `unattended`: the run has no user to ask (non-interactive), so no approval applied.
 * - `run_grant`: an earlier "Allow this action for this run" covered the call.
 * - `reviewer_allowed` / `reviewer_denied`: the approval reviewer decided (auto_review mode).
 * - `user_allowed` / `user_allowed_for_run` / `user_denied` / `user_denied_with_feedback`: the user answered the prompt.
 * - `user_interrupted`: a user message arrived instead of an answer.
 * - `mode_change`: the user switched to a mode that no longer asks while the prompt was up.
 * - `timeout`: nobody answered the prompt in time.
 * - `unattended_denied`: an admin-enforced approval tool in a run with no user to ask.
 */
export type ToolApprovalOrigin =
    | 'not_required'
    | 'unattended'
    | 'run_grant'
    | 'reviewer_allowed'
    | 'reviewer_denied'
    | 'user_allowed'
    | 'user_allowed_for_run'
    | 'user_denied'
    | 'user_denied_with_feedback'
    | 'user_interrupted'
    | 'mode_change'
    | 'timeout'
    | 'unattended_denied';

/** The approval reviewer's verdict on a tool call. */
export type ToolApprovalReviewerOutcome = 'allow' | 'ask_user' | 'deny';

/** The risk level the approval reviewer gave a tool call. */
export type ToolApprovalRiskLevel = 'low' | 'medium' | 'high';

/** Number of tool errors per class in a turn. */
export interface ToolErrorClassCounts {
    schema: number;
    /** Absent on events from producers that predate the class; such calls were counted under another class */
    unknown_tool?: number;
    platform: number;
    config: number;
    environment: number;
    /** Absent from events sent before the class existed, and while it is zero. */
    unknown_outcome?: number;
    other: number;
}

/** The deployment that ingested an event; stamped by the server, never by the producer. */
export interface TelemetryDeployment {
    /** Environment name, e.g. `staging`, `dev-my-branch`, `production`, `preview`, `preprod` */
    env: string;
    /** Environment group: `dev`, `staging`, `preview` or `production` */
    group: string;
    /** Commit SHA of the ingesting server */
    version: string;
    /** Region short name when known */
    region?: string;
}

/** The process that produced an event, for diagnosing worker versions. */
export interface TelemetryProducer {
    /** Commit SHA of the producer */
    version: string;
}

// ============================================================================
// Base Event
// ============================================================================

/**
 * Base interface for all telemetry events
 */
interface BaseAgentEvent {
    /** Type of the event */
    eventType: AgentEventType;
    /** Deterministic id for events that can be delivered more than once (activity retries) */
    eventId?: string;
    /** Set by the ingesting server; producers must leave it undefined */
    deployment?: TelemetryDeployment;
    /** Set by the producer from its own build metadata */
    producer?: TelemetryProducer;
    /** ISO 8601 timestamp */
    timestamp: string;
    /** Globally unique ID for this agent run */
    runId: string;
    /** Stable AgentRun ID (MongoDB _id) that persists across workflow restarts */
    agentRunId?: string;
    /** LLM model identifier (e.g., "claude-3-5-sonnet", "gemini-1.5-pro") */
    model: string;
    /** Environment ID (MongoDB ObjectId of the environment) */
    environmentId: string;
    /** Environment type/driver (e.g., "vertexai", "bedrock", "openai") */
    environmentType: string;
    /** Interaction ID (MongoDB ObjectId of the interaction) */
    interactionId: string;
    /** Immediate parent run ID (if this is a child workflow) */
    parentRunId?: string;
    /** Ancestor run IDs from root to immediate parent (for hierarchical aggregation) */
    ancestorRunIds?: string[];
}

// ============================================================================
// Agent Run Events
// ============================================================================

/**
 * Emitted when an agent run starts
 */
export interface AgentRunStartedEvent extends BaseAgentEvent {
    eventType: AgentEventType.AgentRunStarted;
    /** Whether this is an interactive conversation */
    interactive: boolean;
    /** Task ID if part of a multi-workstream execution */
    taskId?: string;
    /** User channels enabled for this run (email, interactive, etc.) */
    userChannels?: string[];
}

/**
 * Emitted when an agent run completes (success or failure)
 */
export interface AgentRunCompletedEvent extends BaseAgentEvent {
    eventType: AgentEventType.AgentRunCompleted;
    /** Whether the run succeeded */
    success: boolean;
    /** Total duration in milliseconds */
    durationMs: number;
    /** Error type if failed */
    errorType?: string;
    /** Error message if failed */
    errorMessage?: string;
    /** Total iterations in the conversation loop */
    totalIterations: number;
    /** Total tool calls made */
    totalToolCalls: number;
    /** Total LLM calls made */
    totalLlmCalls: number;
    /**
     * Cumulative token usage breakdown for the run.
     *
     * No `totalTokens` (and no `total` here): an input+output sum mixes
     * differently-priced quantities and nothing consumes it — token analytics
     * aggregate the per-call LlmCallEvent fields. This also keeps
     * `$.totalTokens` scalar-only in the telemetry `event_data` column
     * (LlmCallEvent is the only current producer of that path).
     */
    tokenUsage?: {
        input: number;
        output: number;
    };
    /** If conversation was ended via end_conversation tool */
    endConversation?: {
        /** Status provided by the agent */
        status: 'success' | 'failure';
        /** Reason provided by the agent (especially for failures) */
        reason?: string;
    };
    /** Fingerprint of the agent's configuration (see `TurnEvaluationEvent.agentConfigHash`) */
    agentConfigHash?: string;
}

// ============================================================================
// LLM Call Events
// ============================================================================

/**
 * Emitted for each LLM call (start/resume conversation)
 * Note: model, environmentId, environmentType are required (override base optional)
 */
interface BaseLlmCallEvent extends BaseAgentEvent {
    eventType: AgentEventType.LlmCall;
    /** Number of input/prompt tokens */
    promptTokens: number;
    /** Number of prompt tokens served from cache */
    promptCachedTokens?: number;
    /** Number of prompt tokens written into cache */
    promptCacheWriteTokens?: number;
    /** Number of output/completion tokens */
    completionTokens: number;
    /** Total tokens used */
    totalTokens: number;
    /** Duration of the LLM call in milliseconds */
    durationMs: number;
    /** Whether the call succeeded */
    success: boolean;
    /** Whether streaming was enabled */
    streamingEnabled: boolean;
    /** Number of tool uses returned by the LLM */
    toolUseCount: number;
    /** Provider stop reason, normalized by the driver (`stop`, `length`, `tool_use`, ...). Absent on failed calls. */
    finishReason?: string;
    /**
     * Characters of visible output (text and JSON parts, trimmed; thoughts and media excluded).
     * `0` with `toolUseCount: 0` and `finishReason: 'stop'` is a completion with nothing to show.
     * Absent on failed calls and on events from producers that predate the field.
     */
    outputTextChars?: number;
    /** Type of call: 'start' for initial, 'resume_tools' for tool results, 'resume_user' for user message */
    callType: LlmCallType;
    /** Activity attempt number (for retries) */
    attemptNumber?: number;
    /** Error type if failed */
    errorType?: string;
    /** The interaction run that recorded the call, and its billing event (its `request_id`) */
    executionRunId?: string;
}

export interface LlmCallEvent extends BaseLlmCallEvent {}

// ============================================================================
// Tool Call Events
// ============================================================================

/**
 * Emitted when a tool call completes (success or failure).
 * Contains all information about the tool execution including parameters and results.
 */
export interface ToolCallEvent extends BaseAgentEvent {
    eventType: AgentEventType.ToolCall;
    /** Name of the tool being called */
    toolName: string;
    /** Tool use ID from the LLM */
    toolUseId: string;
    /** Whether this is a built-in tool, interaction tool, or remote tool */
    toolType: TelemetryToolType;
    /** Current iteration number */
    iteration: number;
    /** Parameters passed to the tool (sanitized - no secrets) */
    parameters?: Record<string, unknown>;
    /** Size of parameters in bytes */
    parametersSizeBytes?: number;
    /** Whether the tool call succeeded */
    success: boolean;
    /** Duration in milliseconds */
    durationMs: number;
    /** Size of result in bytes */
    resultSizeBytes?: number;
    /** Error type if failed */
    errorType?: string;
    /** Error message if failed (truncated) */
    errorMessage?: string;
    /** Whether this tool spawned a child workflow */
    spawnedChildWorkflow?: boolean;
    /** Approval class of the resolved tool; undefined when the tool could not be resolved */
    approvalClass?: AgentToolApprovalClass;
    /** Error class derived from the error message when the call failed */
    errorClass?: ToolErrorClass;
    /** Hash of the tool name and raw input, the same one the turn evaluation uses */
    signatureHash?: string;
    /** Workstream the call belongs to (`main` for the primary conversation) */
    workstreamId?: string;
    /** On a skill load: digest of the instructions the skill returned, to tell skill versions apart */
    skillDigest?: string;
    /**
     * On a successful remote or builtin tool call: why its result looks suspicious ({@link ToolResultChecks}). Omitted when no
     * check fired. Typed as strings so a producer may send a code this reader does not know yet.
     */
    resultChecks?: string[];
    /**
     * On a successful MCP tool call: what checking its result against the declared output schema found
     * ({@link ToolOutputSchemaCheck}). A string so a producer may send a value this reader does not know yet.
     */
    outputSchemaCheck?: string;
    /** How the call was approved or refused; undefined when no approval decision was recorded */
    approvalOrigin?: ToolApprovalOrigin;
    /**
     * The approval reviewer's verdict, when it was consulted. With `approvalReviewerShadow`, the
     * reviewer ran beside a user prompt and its verdict changed nothing: compare it with `approvalOrigin`.
     */
    approvalReviewerOutcome?: ToolApprovalReviewerOutcome;
    /** The risk level the approval reviewer gave the call */
    approvalReviewerRiskLevel?: ToolApprovalRiskLevel;
    /** The approval reviewer's reason (truncated) */
    approvalReviewerRationale?: string;
    /**
     * The reviewer ran in shadow mode, beside a prompt the user decided. Without `approvalReviewerOutcome`, it had
     * not answered by the time the user did: shadow mode never makes the user's decision wait.
     */
    approvalReviewerShadow?: boolean;
}

// ============================================================================
// Evaluation Events
// ============================================================================

/** One tool call as observed by the turn evaluation, in call order. */
export interface TurnToolObservation {
    /** Position of the call within the turn, starting at 1 */
    seq: number;
    /** Tool use ID from the LLM */
    toolUseId: string;
    /** Tool name */
    name: string;
    /** Approval class of the resolved tool; undefined when unresolved */
    approvalClass?: AgentToolApprovalClass;
    /** Whether the call succeeded */
    ok: boolean;
    /** Error class when the call failed */
    errorClass?: ToolErrorClass;
    /** Hash of the tool name and raw input */
    sig: string;
    /** Duration in milliseconds */
    durationMs: number;
}

/** What the stall circuit breaker did. */
export type StallBreakerAction = 'corrective' | 'trip';

/**
 * Emitted the moment the stall circuit breaker acts on a repeated tool call: `corrective` when it
 * appends its warning to the tool results, `trip` when the model repeated anyway and the loop was
 * stopped (the run fails, or an interactive run hands control back to the user). The closing turn
 * evaluation counts these too; this row carries the tools and the measure at the time.
 */
export interface StallBreakerEvent extends BaseAgentEvent {
    eventType: AgentEventType.StallBreaker;
    action: StallBreakerAction;
    /** Tools of the repeated call set */
    toolNames: string[];
    /** Consecutive repeats of the identical call set */
    repeatCount: number;
    /** The measure the breaker acted on: the repeat count, or the windowed unproductive run */
    stallMeasure: number;
    /** Whether every result of the repeated call set was an error */
    allErrored: boolean;
    iteration: number;
    interactive: boolean;
    workstreamId: string;
}

/**
 * Emitted when an agent turn ends. One turn is the agent work between two user hand-offs.
 * Deterministic: computed inside the workflow from what the workflow observed.
 */
export interface TurnEvaluationEvent extends BaseAgentEvent {
    eventType: AgentEventType.TurnEvaluation;
    /** Shape version of this event */
    schemaVersion: number;
    /** Version of the detector rules that produced severity and flags */
    detectorVersion: number;
    /** Workstream the turn belongs to (`main` for the primary conversation) */
    workstreamId: string;
    /** Turn number within the workstream, starting at 1 */
    turnSeq: number;
    /** How the turn ended */
    terminalType: TurnTerminalType;
    /** True when the turn started on a continuation whose predecessor recorded nothing */
    partial?: boolean;
    /** ISO 8601 start of the turn */
    startedAt: string;
    /** ISO 8601 end of the turn */
    endedAt: string;
    /** Wall time between start and end */
    durationMs: number;
    /** Time the agent was working, excluding user and approval waits */
    activeMs: number;
    /** Time spent blocked in `ask_user` */
    askUserWaitMs: number;
    /** Time spent waiting for tool approvals */
    approvalWaitMs: number;
    /** Time from turn start to the first answer, when one was given */
    timeToFirstAnswerMs?: number;
    toolCalls: number;
    errorToolResults: number;
    /** Longest run of consecutive failures of the same tool */
    maxFailStreak: number;
    /** Failed calls whose signature had already failed in this turn */
    identicalRetryCount: number;
    /** Tools that failed and never succeeded afterwards in this turn */
    unrecoveredTools: string[];
    errorClasses: ToolErrorClassCounts;
    /** Calls to read-only tools */
    gatherCalls: number;
    /** gatherCalls / toolCalls; undefined when no tool was called */
    gatherRatio?: number;
    /** Whether a side-effecting tool was called */
    mutationAttempted: boolean;
    /** Whether at least one side-effecting call succeeded */
    mutationSucceeded: boolean;
    /** Read calls repeating an earlier read signature */
    rereadCount: number;
    /** Calls to planning/thinking/control tools */
    overheadCalls: number;
    skillsLoaded: number;
    /** Tools cancelled because a stop or new input interrupted them */
    interruptedToolCalls: number;
    llmCalls: number;
    promptTokens: number;
    completionTokens: number;
    cachedTokens: number;
    /** Completion tokens of LLM calls that followed a failed tool batch */
    retryCompletionTokens: number;
    approvalsRequested: number;
    approvalsDenied: number;
    stopRequests: number;
    /**
     * Stall correctives injected: the model was warned it kept repeating the same call.
     * Absent on events from producers that predate the counter; read as 0.
     */
    stallCorrectives?: number;
    /** Stall circuit-breaker trips: the model ignored the corrective and the loop was stopped. Same caveat. */
    stallTrips?: number;
    /**
     * Characters of the answers posted in the turn. `0` with a `no_visible_answer` flag is a turn the
     * user saw end without a reply. Absent on events from producers that predate the field.
     */
    answerChars?: number;
    /**
     * Characters of text the model sent alongside its last tool calls in the turn. Text sent with tool
     * calls is shown as working prose, not as the answer. Same caveat.
     */
    finalToolCallTextChars?: number;
    /** LLM calls that stopped on the output limit (`finishReason: 'length'`). Absent from older producers. */
    cutOffResponses?: number;
    /** LLM calls that took more than one activity attempt. Absent from older producers. */
    retriedLlmCalls?: number;
    /**
     * Highest context use seen in the turn, as a share of the checkpoint threshold (1 means the threshold
     * was reached). Absent when the turn measured none, and from older producers.
     */
    peakContextRatio?: number;
    /** Checkpoints forced by context pressure in the turn. Absent from older producers. */
    forcedCheckpoints?: number;
    /** An unprompted user message after an answer was followed by substantive tool work */
    followupAfterAnswer: boolean;
    severity: EvaluationSeverity;
    flags: TurnEvaluationFlag[];
    /**
     * Every detector's outcome, in rule order: fired, fine or not checked. Absent from producers that
     * predate schema version 2; `flags` lists the fired ones either way.
     */
    checks?: TurnCheck[];
    /**
     * Fingerprint of the agent's configuration when the turn ran: interaction, version, prompt and the
     * initial active tools with their schemas. Equal hashes mean the same configuration.
     */
    agentConfigHash?: string;
    /** Class of the error that ended the run, on `failed` turns */
    terminalErrorClass?: string;
    /** Bounded list of tool observations in call order */
    tools: TurnToolObservation[];
    /** Observations dropped because the list was full */
    toolsTruncated: number;
}

/**
 * Emitted by the server when a user rating is recorded. Carries no comment text.
 */
export interface FeedbackEvent extends BaseAgentEvent {
    eventType: AgentEventType.Feedback;
    /** Client-generated idempotency key of the rating */
    feedbackId: string;
    rating: AgentRunFeedbackRating;
    reasonCode?: AgentRunFeedbackReasonCode;
    hasComment: boolean;
    /** Whether the rating targets one message rather than the run */
    messageScoped: boolean;
    messageSeq?: number;
    /** Whether this rating replaced an earlier one from the same user on the same scope */
    replaced: boolean;
}

/** Why a run was selected for LLM evaluation. */
export type EvaluationGateReason = 'signal' | 'sample' | 'opt_in' | 'always_on';

/** Outcome of an LLM evaluation run. */
export type EvaluationOutcome = 'evaluated' | 'skipped_unarchived' | 'failed';

/** LLM evaluation verdict for a turn. */
export type EvaluationVerdict = 'success' | 'partial' | 'failure';

/**
 * Emitted by the evaluator workflow for each turn it evaluated (or once with a non-evaluated outcome).
 */
export interface TurnLlmEvaluationEvent extends BaseAgentEvent {
    eventType: AgentEventType.TurnLlmEvaluation;
    /** Evaluation revision the evaluator run was started for */
    evaluationRev: number;
    workstreamId: string;
    /** Turn evaluated; 0 when the outcome is not `evaluated` */
    turnSeq: number;
    gate: EvaluationGateReason;
    /** Sampling rate in force when the gate was evaluated */
    sampleRate: number;
    /** Probability that this run was selected, for weighted calibration */
    selectedProbability: number;
    outcome: EvaluationOutcome;
    verdict?: EvaluationVerdict;
    /** 0..1 */
    score?: number;
    reasons?: string[];
    /** Version of the evaluator prompt */
    promptVersion: string;
    /** Detector version of the evaluation the evaluator was compared against */
    detectorVersion?: number;
}

/** What started the runs of a failure streak. */
export type RunFailureStreakSource = 'schedule' | 'process';

/**
 * Emitted by the server when a run started by a schedule or a process fails and the last
 * `streakLength` runs of that same schedule or process all failed. The run that just failed is the
 * newest of them; `agentRunId` names it.
 */
export interface RunFailureStreakEvent extends BaseAgentEvent {
    eventType: AgentEventType.RunFailureStreak;
    source: RunFailureStreakSource;
    /** Schedule ID or process ID */
    sourceId: string;
    /** Consecutive failed runs, newest first, counting the run that just failed */
    streakLength: number;
    /** The streak length at which the event is emitted */
    threshold: number;
    /** Agent run IDs of the failed runs, newest first */
    failedRunIds: string[];
    /**
     * Whether the failed run's notification, which states the streak, was addressed to the run's owner.
     * Their notification preferences may still mute it.
     */
    ownerNotified: boolean;
}

// ============================================================================
// Nested Interaction Execution Events
// ============================================================================

/**
 * Emitted when a nested interaction is called from within a tool.
 * Extends LlmCallEvent since nested interaction execution involves an LLM call.
 */
export interface NestedInteractionEvent extends LlmCallEvent {
    callType: LlmCallType.NestedInteraction;
    /** The interaction being called (e.g., "sys:AnalyzeDocument") */
    nestedInteractionId: string;
    /** Tool that triggered this call - same pattern as ToolCallEvent */
    toolName: string;
    /** Tool type - same pattern as ToolCallEvent */
    toolType: TelemetryToolType;
}

// ============================================================================
// Union type for all events
// ============================================================================

/**
 * Kind of model or effort modulation event recorded for an agent run.
 */
export type ModelModulationKind = 'route' | 'effort' | 'escalate' | 'verify';

/**
 * Emitted when dynamic routing or effort modulation acts during an agent run.
 */
export interface ModelModulationEvent extends BaseAgentEvent {
    eventType: AgentEventType.ModelModulation;
    /** Modulation phase: Turn-0 route, per-turn effort shift, mid-run escalation, or cross-family verification. */
    modulationKind: ModelModulationKind;
    /** Zero-based turn index when the decision occurred. */
    turn?: number;
    /** Active effort routing strategy (e.g. `shared_cache_adaptive`, `escalate_once`). */
    strategy?: string;
    /** Prior concrete model ID when switching models. */
    fromModel?: string;
    /** Target concrete model ID selected or switched to. */
    toModel?: string;
    /** Previous reasoning effort level before this turn. */
    fromEffort?: string;
    /** Selected reasoning effort level for this turn. */
    toEffort?: string;
    /** Concrete backing provider (e.g. `bedrock`, `openai`, `vertexai`, `openai_compatible`). */
    provider?: string;
    /** Machine-readable reason code (e.g. `retrieval_downshift`, `tool_error_boost`, `tool_error_escalation`, `cross_family_final_verify`). */
    reason: string;
    /** Whether model or effort changed relative to the previous turn. */
    switched?: boolean;
}

/**
 * @discriminator eventType
 */
export type AgentEvent =
    | AgentRunStartedEvent
    | AgentRunCompletedEvent
    | LlmCallEvent
    | ToolCallEvent
    | TurnEvaluationEvent
    | FeedbackEvent
    | TurnLlmEvaluationEvent
    | StallBreakerEvent
    | RunFailureStreakEvent
    | ModelModulationEvent;

/**
 * Workflow Analytics Types
 *
 * Types for querying and presenting workflow telemetry analytics.
 * Designed for end-user facing dashboards with aggregated metrics.
 */

// ============================================================================
// Query Types
// ============================================================================

/**
 * Time resolution for analytics aggregation
 */
export type WorkflowAnalyticsResolution = 'minute' | 'hour' | 'day' | 'week' | 'month';

/**
 * Dimensions to group analytics by
 */
export type WorkflowAnalyticsGroupBy =
    | 'model' // Group by LLM model (claude-3-5-sonnet, gemini-1.5-pro, etc.)
    | 'environment' // Group by environment/driver (vertexai, bedrock, openai)
    | 'tool' // Group by tool name
    | 'toolType' // Group by tool type (builtin, interaction, remote, skill)
    | 'agent' // Group by agent/interaction name
    | 'errorType'; // Group by error type

/**
 * Filter criteria for workflow analytics queries
 */
export interface WorkflowAnalyticsFilter {
    /** Filter by specific agent/interaction names */
    agents?: string[];
    /** Filter by LLM models */
    models?: string[];
    /** Filter by environments/drivers */
    environments?: string[];
    /** Filter by tool names */
    tools?: string[];
    /** Filter by tool types */
    toolTypes?: ('builtin' | 'interaction' | 'remote' | 'skill')[];
    /** Filter by success/failure status */
    success?: boolean;
    /** Filter by specific workflow run IDs (Temporal run IDs) */
    runIds?: string[];
    /** Filter by stable AgentRun IDs (MongoDB _id, persists across restarts) */
    agentRunIds?: string[];
    /** Filter by principal IDs (users or API keys) */
    principals?: string[];
}

/**
 * Base query parameters for all workflow analytics endpoints
 */
interface WorkflowAnalyticsQueryBase {
    /** Start time (ISO 8601 or Unix timestamp) */
    from?: string | number;
    /** End time (ISO 8601 or Unix timestamp) */
    to?: string | number;
    /** Filters to apply */
    filter?: WorkflowAnalyticsFilter;
}

/**
 * Query for time-series analytics (metrics over time)
 */
export interface WorkflowAnalyticsTimeSeriesQuery extends WorkflowAnalyticsQueryBase {
    /** Time bucket resolution */
    resolution?: WorkflowAnalyticsResolution;
    /** Resolution step size (e.g., 2 means 2-hour buckets when resolution is 'hour'). Defaults to 1. */
    resolutionStep?: number;
    /** Optional grouping dimension */
    groupBy?: WorkflowAnalyticsGroupBy;
}

/**
 * Query for summary/aggregate analytics
 */
export interface WorkflowAnalyticsSummaryQuery extends WorkflowAnalyticsQueryBase {
    /** Dimension to group results by */
    groupBy?: WorkflowAnalyticsGroupBy;
    /** Maximum number of groups to return (for top-N queries) */
    limit?: number;
}

/**
 * Query for tool parameter analytics
 */
export interface WorkflowToolParametersQuery extends WorkflowAnalyticsQueryBase {
    /** Specific tool to analyze parameters for (required) */
    toolName: string;
    /** Maximum number of parameter patterns to return */
    limit?: number;
}

// ============================================================================
// Result Types - Token Usage
// ============================================================================

/**
 * Token usage metrics
 */
export interface TokenUsageMetrics {
    /** Total input/prompt tokens */
    inputTokens: number;
    /** Total cached input tokens */
    cachedInputTokens?: number;
    /** Total cache write input tokens */
    cacheWriteInputTokens?: number;
    /** Total output/completion tokens */
    outputTokens: number;
    /** Total tokens (input + output) */
    totalTokens: number;
    /** Average tokens per LLM call */
    avgTokensPerCall?: number;
}

/**
 * Token usage aggregated by dimension
 */
export interface TokenUsageByDimension {
    /** The dimension value (model name, tool name, etc.) */
    dimension: string;
    /** Token usage metrics */
    usage: TokenUsageMetrics;
    /** Number of LLM calls */
    callCount: number;
    /** Percentage of total tokens */
    percentageOfTotal?: number;
}

/**
 * Token usage time series data point
 */
export interface TokenUsageTimeSeriesPoint {
    /** Timestamp bucket start (ISO 8601) */
    timestamp: string;
    /** Timestamp bucket end (ISO 8601) */
    timestampEnd: string;
    /** Token usage metrics for this bucket */
    usage: TokenUsageMetrics;
    /** Number of LLM calls in this bucket */
    callCount: number;
    /** Optional group value if groupBy was specified */
    group?: string;
}

// ============================================================================
// Result Types - Latency/Duration
// ============================================================================

/**
 * Duration/latency statistics
 */
export interface DurationStats {
    /** Average duration in milliseconds */
    avgMs: number;
    /** Minimum duration in milliseconds */
    minMs: number;
    /** Maximum duration in milliseconds */
    maxMs: number;
    /** Median duration in milliseconds (p50) */
    medianMs?: number;
    /** 95th percentile duration in milliseconds */
    p95Ms?: number;
    /** 99th percentile duration in milliseconds */
    p99Ms?: number;
}

/**
 * Latency metrics for a specific dimension
 */
export interface LatencyByDimension {
    /** The dimension value (model name, tool name, agent name, etc.) */
    dimension: string;
    /** Duration statistics */
    duration: DurationStats;
    /** Number of executions */
    count: number;
    /** Success rate (0-1) */
    successRate: number;
}

/**
 * Latency time series data point
 */
export interface LatencyTimeSeriesPoint {
    /** Timestamp bucket start (ISO 8601) */
    timestamp: string;
    /** Timestamp bucket end (ISO 8601) */
    timestampEnd: string;
    /** Duration statistics for this bucket */
    duration: DurationStats;
    /** Number of executions in this bucket */
    count: number;
    /** Success rate in this bucket (0-1) */
    successRate: number;
    /** Optional group value if groupBy was specified */
    group?: string;
}

// ============================================================================
// Result Types - Error Analytics
// ============================================================================

/**
 * Error rate metrics
 */
export interface ErrorMetrics {
    /** Total number of executions */
    totalCount: number;
    /** Number of successful executions */
    successCount: number;
    /** Number of failed executions */
    errorCount: number;
    /** Error rate (0-1) */
    errorRate: number;
    /** Number of LLM call errors */
    llmErrorCount?: number;
    /** Number of tool call errors */
    toolErrorCount?: number;
}

/**
 * Error breakdown by type
 */
export interface ErrorByType {
    /** Error type (e.g., "timeout", "rate_limit", "invalid_response") */
    errorType: string;
    /** Number of occurrences */
    count: number;
    /** Percentage of total errors */
    percentageOfErrors: number;
    /** Example error message (truncated) */
    exampleMessage?: string;
}

/**
 * Error analytics by dimension
 */
export interface ErrorByDimension {
    /** The dimension value (model name, tool name, etc.) */
    dimension: string;
    /** Error metrics */
    metrics: ErrorMetrics;
    /** Breakdown by error type */
    errorTypes?: ErrorByType[];
}

/**
 * Error time series data point
 */
export interface ErrorTimeSeriesPoint {
    /** Timestamp bucket start (ISO 8601) */
    timestamp: string;
    /** Timestamp bucket end (ISO 8601) */
    timestampEnd: string;
    /** Error metrics for this bucket */
    metrics: ErrorMetrics;
    /** Optional group value if groupBy was specified */
    group?: string;
}

// ============================================================================
// Result Types - Tool Analytics
// ============================================================================

/**
 * Tool usage metrics
 */
export interface ToolUsageMetrics {
    /** Tool name */
    toolName: string;
    /** Tool type */
    toolType: 'builtin' | 'interaction' | 'remote' | 'skill';
    /** Number of invocations */
    invocationCount: number;
    /** Success rate (0-1) */
    successRate: number;
    /** Duration statistics */
    duration: DurationStats;
    /** Average input size in bytes */
    avgInputSizeBytes?: number;
    /** Average output size in bytes */
    avgOutputSizeBytes?: number;
}

/**
 * Parameter value distribution for a tool
 */
interface ToolParameterValue {
    /** Parameter name */
    parameterName: string;
    /** Parameter value (stringified) */
    value: string;
    /** Number of times this value was used */
    count: number;
    /** Percentage of total invocations */
    percentage: number;
}

/**
 * Tool parameter analytics
 */
export interface ToolParameterAnalytics {
    /** Tool name */
    toolName: string;
    /** Total invocations analyzed */
    totalInvocations: number;
    /** Parameter value distributions */
    parameters: {
        [parameterName: string]: {
            /** Top values for this parameter */
            topValues: ToolParameterValue[];
            /** Number of unique values */
            uniqueValueCount: number;
        };
    };
}

// ============================================================================
// Result Types - Summary/Overview
// ============================================================================

/**
 * Overall workflow analytics summary
 */
export interface WorkflowAnalyticsSummary {
    /** Time range of the data */
    timeRange: {
        from: string;
        to: string;
    };
    /** Total workflow runs */
    totalRuns: number;
    /** Successful runs */
    successfulRuns: number;
    /** Failed runs */
    failedRuns: number;
    /** Ongoing runs (started but not yet completed) */
    ongoingRuns: number;
    /** Overall success rate (0-1) */
    successRate: number;
    /** Total token usage */
    tokenUsage: TokenUsageMetrics;
    /** Token usage from nested interaction calls (e.g., sys:AnalyzeDocument) */
    nestedInteractionTokens: TokenUsageMetrics;
    /** Average run duration (non-interactive runs only) */
    avgRunDurationMs: number;
    /** 95th percentile run duration (non-interactive runs only) */
    p95RunDurationMs: number;
    /** Number of non-interactive runs used for duration calculation */
    nonInteractiveRunCount: number;
    /** Total LLM calls */
    totalLlmCalls: number;
    /** Total tool calls */
    totalToolCalls: number;
    /** Unique models used */
    uniqueModels: string[];
    /** Unique tools used */
    uniqueTools: string[];
}

// ============================================================================
// API Response Types
// ============================================================================

/**
 * Response for token usage analytics
 */
export interface TokenUsageAnalyticsResponse {
    /** Summary metrics */
    summary: TokenUsageMetrics;
    /** Breakdown by requested dimension */
    byDimension?: TokenUsageByDimension[];
    /** Time series data if resolution was specified */
    timeSeries?: TokenUsageTimeSeriesPoint[];
}

/**
 * Response for latency analytics
 */
export interface LatencyAnalyticsResponse {
    /** Summary metrics */
    summary: DurationStats & { count: number; successRate: number };
    /** Breakdown by requested dimension */
    byDimension?: LatencyByDimension[];
    /** Time series data if resolution was specified */
    timeSeries?: LatencyTimeSeriesPoint[];
}

/**
 * Response for error analytics
 */
export interface ErrorAnalyticsResponse {
    /** Summary metrics */
    summary: ErrorMetrics;
    /** Breakdown by error type */
    byErrorType?: ErrorByType[];
    /** Breakdown by requested dimension */
    byDimension?: ErrorByDimension[];
    /** Time series data if resolution was specified */
    timeSeries?: ErrorTimeSeriesPoint[];
}

/**
 * Response for tool analytics
 */
export interface ToolAnalyticsResponse {
    /** Tool usage metrics */
    tools: ToolUsageMetrics[];
    /** Total tool invocations */
    totalInvocations: number;
}

/**
 * Response for tool parameter analytics
 */
export interface ToolParameterAnalyticsResponse {
    /** Tool parameter analytics */
    analytics: ToolParameterAnalytics;
}

/**
 * Response for overall summary analytics
 */
export interface WorkflowAnalyticsSummaryResponse {
    /** Summary data */
    summary: WorkflowAnalyticsSummary;
}

/**
 * Agent/interaction reference with id and display name
 */
interface AgentFilterOption {
    /** The agent/interaction ID (used for filtering) */
    id: string;
    /** The display name (resolved from interaction) */
    name: string;
    /** Interaction status (published, archived, code, etc.) */
    status?: string;
    /** Interaction version number */
    version?: number;
}

/**
 * Environment-model pair from telemetry data
 */
interface EnvironmentModelPair {
    /** Environment ID */
    environmentId: string;
    /** Environment display name */
    environmentName: string;
    /** Model ID (used for filtering) */
    modelId: string;
    /** Model display name (human-readable) */
    modelName: string;
}

/**
 * Principal (user/API key) filter option
 */
interface PrincipalFilterOption {
    /** The principal ID (user ID or API key ID) */
    id: string;
    /** The principal type (user, apikey, service_account, agent) */
    type: string;
    /** The display name (user email/name, API key name, etc.) */
    name: string;
}

/**
 * Response for available filter options (unique values from telemetry data)
 */
export interface WorkflowAnalyticsFilterOptionsResponse {
    /** Unique agent/interaction options with id and name */
    agents: AgentFilterOption[];
    /** Environment-model pairs (since models are environment-specific) */
    environmentModels: EnvironmentModelPair[];
    /** Unique principals (users and API keys) that have triggered agent runs */
    principals: PrincipalFilterOption[];
}

// ============================================================================
// Prompt Size Analytics
// ============================================================================

/**
 * Summary of prompt size metrics across all agents
 */
interface PromptSizeSummary {
    /** Average prompt/input tokens for start calls across all agents */
    avgPromptTokens: number;
    /** 95th percentile of prompt/input tokens */
    p95PromptTokens: number;
    /** Total number of start calls */
    totalStartCalls: number;
}

/**
 * Prompt size metrics for a single agent
 */
interface PromptSizeByAgent {
    /** Agent ID (to be resolved to name by the API) */
    agentId: string;
    /** Agent display name (resolved from interaction) */
    agentName: string;
    /** Average prompt/input tokens for start calls */
    avgPromptTokens: number;
    /** Number of start calls */
    startCallCount: number;
}

/**
 * Response for prompt size analytics by agent
 */
export interface PromptSizeAnalyticsResponse {
    /** Summary metrics across all agents */
    summary: PromptSizeSummary;
    /** Prompt size metrics by agent */
    byAgent: PromptSizeByAgent[];
}

// ============================================================================
// Top Principals Analytics
// ============================================================================

/**
 * Top principal (user/API key/service account) metrics
 */
interface TopPrincipal {
    /** Principal ID (user ID, API key ID, etc.) */
    principalId: string;
    /** Principal type (user, apikey, service_account, agent) */
    principalType: string;
    /** Display name (user email/name, API key name, etc.) */
    displayName: string;
    /** Number of agent runs started by this principal */
    runCount: number;
}

/**
 * Response for top principals analytics (most active users/principals)
 */
export interface TopPrincipalsAnalyticsResponse {
    /** List of top principals sorted by run count descending */
    principals: TopPrincipal[];
    /** Total number of runs in the period */
    totalRuns: number;
}

// ============================================================================
// Runs by Agent Analytics
// ============================================================================

/**
 * Agent run distribution metrics
 */
interface AgentRunDistribution {
    /** Agent/interaction ID */
    agentId: string;
    /** Agent display name (resolved from interaction) */
    agentName: string;
    /** Number of runs for this agent */
    runCount: number;
    /** Percentage of total runs */
    percentage: number;
}

/**
 * Response for runs by agent analytics
 */
export interface RunsByAgentAnalyticsResponse {
    /** List of agents sorted by run count descending */
    agents: AgentRunDistribution[];
    /** Total number of runs in the period */
    totalRuns: number;
}

// ============================================================================
// Time to First Response Analytics
// ============================================================================

/**
 * Time to first response metrics
 * Measures the time from agent run start to the completion of the first LLM call
 */
export interface TimeToFirstResponseMetrics {
    /** Average time to first response in milliseconds */
    avgMs: number;
    /** Minimum time to first response in milliseconds */
    minMs: number;
    /** Maximum time to first response in milliseconds */
    maxMs: number;
    /** Median time to first response in milliseconds (p50) */
    medianMs: number;
    /** 95th percentile time to first response in milliseconds */
    p95Ms: number;
    /** 99th percentile time to first response in milliseconds */
    p99Ms: number;
    /** Number of agent runs analyzed */
    runCount: number;
}

/**
 * Time to first response time series data point
 */
interface TimeToFirstResponseTimeSeriesPoint {
    /** Timestamp bucket start (ISO 8601) */
    timestamp: string;
    /** Timestamp bucket end (ISO 8601) */
    timestampEnd: string;
    /** Average time to first response in this bucket (ms) */
    avgMs: number;
    /** Number of runs in this bucket */
    count: number;
}

/**
 * Response for time to first response analytics
 */
export interface TimeToFirstResponseAnalyticsResponse {
    /** Summary metrics */
    summary: TimeToFirstResponseMetrics;
    /** Time series data if resolution was specified */
    timeSeries?: TimeToFirstResponseTimeSeriesPoint[];
}

// ============================================================================
// First Response Behavior Analytics
// ============================================================================

/**
 * First response behavior metrics
 * Analyzes the agent's first LLM response (callType = 'start') behavior
 */
export interface FirstResponseBehaviorMetrics {
    /** Total number of agent runs analyzed */
    totalRuns: number;
    /** Number of runs where the first response used a plan tool */
    runsWithPlanTool: number;
    /** Percentage of runs that start with a plan tool (0-100) */
    planToolPercentage: number;
    /** Number of runs where the first response had no tool calls */
    runsWithNoTools: number;
    /** Percentage of runs that start with no tool calls (0-100) */
    noToolsPercentage: number;
    /** Number of runs where the first response had tool calls (excluding plan only) */
    runsWithOtherTools: number;
    /** Percentage of runs that start with other tool calls (0-100) */
    otherToolsPercentage: number;
}

/**
 * First response behavior time series data point
 */
interface FirstResponseBehaviorTimeSeriesPoint {
    /** Timestamp bucket start (ISO 8601) */
    timestamp: string;
    /** Timestamp bucket end (ISO 8601) */
    timestampEnd: string;
    /** Total runs in this bucket */
    totalRuns: number;
    /** Runs with plan tool in this bucket */
    runsWithPlanTool: number;
    /** Runs with no tools in this bucket */
    runsWithNoTools: number;
}

/**
 * Response for first response behavior analytics
 */
export interface FirstResponseBehaviorAnalyticsResponse {
    /** Summary metrics */
    summary: FirstResponseBehaviorMetrics;
    /** Time series data if resolution was specified */
    timeSeries?: FirstResponseBehaviorTimeSeriesPoint[];
}

// ============================================================================
// Modion Routing & Modulation Analytics
// ============================================================================

export interface ModulationAnalyticsSummary {
    /** Total model_modulation telemetry events in the window */
    totalEvents: number;
    /** Distinct agent runs with at least one modulation event */
    routedRuns: number;
    /** Total Turn-0 route events */
    routeEvents: number;
    /** Total Turn-N effort decision events */
    effortEvents: number;
    /** Total upward effort shifts (e.g. low -> medium, medium -> high) */
    upshifts: number;
    /** Total downward effort shifts (e.g. high -> medium, medium -> low) */
    downshifts: number;
    /** Total mid-run model switches (escalation + verification) */
    modelSwitches: number;
    /** Total escalation switches */
    escalations: number;
    /** Total verification switches */
    verifications: number;
    /** Share of effort decisions at high / xhigh / max (0-1) */
    highEffortShare: number;
    /** Share of routed runs that triggered a mid-run escalation (0-1) */
    escalationRate: number;
    /** Mean Turn-0 difficulty across runs with structured Turn-0 signals (0-1, null if none) */
    avgDifficulty: number | null;
    /** Mean Turn-0 router confidence across runs with structured Turn-0 signals (0-1, null if none) */
    avgConfidence: number | null;
    /** Number of Turn-0 route events carrying structured signal tokens */
    signaledRoutes: number;
}

export interface ModulationByModel {
    model: string;
    provider?: string;
    routedCount: number;
    escalatedToCount: number;
    effortCount: number;
    totalEvents: number;
}

export interface ModulationByEffort {
    effort: string;
    count: number;
    share: number;
}

export interface ModulationDifficultyBucket {
    bucket: string;
    count: number;
}

export interface ModulationByDomain {
    domain: string;
    count: number;
    avgDifficulty: number | null;
}

export interface ModulationByCategory {
    category: string;
    count: number;
}

export interface ModulationTransition {
    fromModel: string;
    toModel: string;
    kind: string;
    count: number;
}

export interface ModulationTimeSeriesPoint {
    timestamp: string;
    routes: number;
    upshifts: number;
    downshifts: number;
    switches: number;
}

export interface ModulationAnalyticsResponse {
    summary: ModulationAnalyticsSummary;
    byModel: ModulationByModel[];
    byEffort: ModulationByEffort[];
    byDifficultyBucket: ModulationDifficultyBucket[];
    byDomain: ModulationByDomain[];
    byTier: ModulationByCategory[];
    byDepth: ModulationByCategory[];
    byStakes: ModulationByCategory[];
    byScorer: ModulationByCategory[];
    transitions: ModulationTransition[];
    timeSeries?: ModulationTimeSeriesPoint[];
}
