import type { ReasoningEffort } from '@llumiverse/common';

/**
 * Largest {@link UserInputSignal.context} a message may carry: the UTF-8 bytes of its JSON. A larger context is
 * dropped, never truncated, and the message is delivered without it.
 */
export const USER_INPUT_CONTEXT_MAX_BYTES = 8 * 1024;

/** One fact about the state of the application a message was sent from, such as the page that is open. */
export interface UserInputContextItem {
    /** What the value is, for the model: "Page the user is viewing". */
    description: string;
    value: string;
}

export interface UserInputSignal {
    message: string;
    /**
     * State of the application when the message was sent. The model reads it next to the message, marked as
     * application data and not as the user's words, and the latest one replaces those before it. It never starts a
     * turn, answers a question or approves a tool call. An empty list says that nothing before it holds anymore.
     *
     * The chat does not show it, but it is not secret: it is stored with the conversation and visible in the
     * internals of the run. Limited to {@link USER_INPUT_CONTEXT_MAX_BYTES}.
     */
    context?: UserInputContextItem[];
    /**
     * Client-generated id used to correlate a UserInput signal with the
     * persisted QUESTION message emitted by the workflow.
     */
    client_message_id?: string;
    metadata?: Record<string, unknown>;
    auth_token?: string;
    /**
     * Attachments to be processed as store objects.
     * These will be downloaded, uploaded to store, and processed for text extraction
     * before the conversation continues.
     */
    attachments?: Attachment[];
}

export interface StopSignal {
    message?: string;
    /**
     * Client-generated id used to correlate a Stop signal with the persisted
     * IDLE marker emitted by the workflow.
     */
    client_message_id?: string;
    metadata?: Record<string, unknown>;
    auth_token?: string;
}

/**
 * Changes the model used by subsequent turns of a running conversation.
 *
 * The workflow keeps the current execution environment/provider. This is intended for compatible
 * model switches within that environment (for example Opus/Sonnet or Terra/Sol). An omitted field
 * preserves its current value; `effort: null` returns to the provider/model default.
 */
export interface ModelConfigChangedSignal {
    model?: string;
    effort?: ReasoningEffort | null;
}

/** Name of the signal that carries an {@link AllocateBudgetSignal}. */
export const ALLOCATE_BUDGET_SIGNAL = 'AllocateBudget';

/**
 * Adds token budget to a run that is paused because its budget ran out. Only interactive runs pause;
 * others end with `token_budget_exhausted`. The allocation adds to the limit the run was granted, so
 * usage past that limit is paid out of it: a run granted 1,000,000 that used 1,050,000 has 450,000
 * left after an allocation of 500,000.
 */
export interface AllocateBudgetSignal {
    /** USD allocation; additional_tokens is zero for this signal variant. */
    additional_usd?: number;
    /** Positive weighted tokens for a token grant; zero when additional_usd is supplied. */
    additional_tokens: number;
    /** Principal that granted the allocation. */
    requested_by?: string;
    /** Epoch milliseconds when the allocation was granted. */
    requested_at?: number;
}

/** `status_reason` of the message a run posts when it pauses because its token budget ran out. */
export const AGENT_BUDGET_STATUS_AWAITING = 'awaiting_budget';
/** `status_reason` of the message a paused run posts when budget was added and it resumes. */
export const AGENT_BUDGET_STATUS_ALLOCATED = 'budget_allocated';

export type AgentBudgetStatusReason = typeof AGENT_BUDGET_STATUS_AWAITING | typeof AGENT_BUDGET_STATUS_ALLOCATED;

/** `details` of a budget status message: the run paused on its budget or resumed after an allocation. */
export interface AgentBudgetStatusDetails {
    budget_mode?: 'token' | 'dollar';
    budget_limit_usd?: number;
    budget_reported_usd?: number;
    budget_estimated_usd?: number;
    budget_unmeasured_calls?: number;
    status_reason: AgentBudgetStatusReason;
    /** Weighted tokens used, rounded. */
    budget_used_units: number;
    budget_limit_tokens: number;
    /** Allocation revision; 0 before the first allocation. */
    budget_revision: number;
    /** Weighted tokens still missing when an allocation did not pay the overshoot. */
    budget_shortfall?: number;
    /** Weighted tokens added, on {@link AGENT_BUDGET_STATUS_ALLOCATED}. */
    additional_tokens?: number;
    /** Principals that granted the allocation. */
    requested_by?: string[];
}

/**
 * Attachment metadata for processing in conversation workflows.
 */
export interface Attachment {
    /** Original filename */
    filename: string;
    /** MIME content type */
    content_type: string;
    /** Size in bytes */
    size: number;
    /** Download URL (temporary, may expire) */
    download_url: string;
}
