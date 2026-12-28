import { type AgentMessage, type AgentMessageDetails, type AgentMessageOutcome, AgentMessageType } from './workflow.js';

/** What a reader needs to know about a failure code. */
interface AgentErrorDescription {
    /** Whether the same request, sent again unchanged, may succeed. Absent when it depends on the cause. */
    retryable?: boolean;
    /** Safe to show to anyone: it names no host, credential, tool argument or provider account. */
    message: string;
}

/**
 * The known values of `details.error_code`. The field is an open string: a reader must accept a value that is not
 * here, and shows the message of `unknown` for it.
 */
const AGENT_ERRORS = {
    rate_limit: { retryable: true, message: 'Too many requests were made in a short time.' },
    timeout: { retryable: true, message: 'The work took longer than allowed.' },
    sandbox_unavailable: { retryable: true, message: 'The code sandbox is not available right now.' },
    provider_unavailable: { retryable: true, message: 'The model provider is not available right now.' },
    provider_rejected: { retryable: false, message: 'The model provider refused the request.' },
    permission: { retryable: false, message: 'The agent does not have the access it needs.' },
    not_found: { retryable: false, message: 'Something the agent needs could not be found.' },
    validation: { retryable: false, message: 'The request was not valid.' },
    contract_rejection: { retryable: false, message: 'The agent did not produce the required result.' },
    context_too_long: { retryable: false, message: 'The conversation is too long for the model.' },
    output_limit: { retryable: false, message: 'The answer was cut off at the maximum output length.' },
    max_iterations: { retryable: false, message: 'The agent reached its maximum number of steps.' },
    budget_exhausted: { retryable: false, message: 'The agent used all of its budget.' },
    tool_loop: { retryable: false, message: 'The agent kept repeating tool calls without progress.' },
    invalid_tools: { retryable: false, message: 'The agent kept calling tools that do not exist.' },
    tool_failure_budget: { retryable: false, message: 'Too many tool calls failed.' },
    content_filter: { retryable: false, message: 'The answer was blocked by a content filter.' },
    agent_failure: { message: 'The agent could not finish the task.' },
    tool_runtime: { message: 'A tool the agent needs failed.' },
    unknown: { message: 'Something went wrong.' },
} as const satisfies Record<string, AgentErrorDescription>;

export type AgentErrorCode = keyof typeof AGENT_ERRORS;

export const AGENT_ERROR_CODES = Object.keys(AGENT_ERRORS) as AgentErrorCode[];

export function isAgentErrorCode(code: unknown): code is AgentErrorCode {
    return typeof code === 'string' && Object.hasOwn(AGENT_ERRORS, code);
}

/** The error fields of a message `details`, all derived from the code. */
export type AgentErrorDetails = {
    error_code: string;
    error_message: string;
    retryable?: boolean;
};

export function agentErrorDetails(code: AgentErrorCode): AgentErrorDetails {
    const error: AgentErrorDescription = AGENT_ERRORS[code];
    return {
        error_code: code,
        error_message: error.message,
        ...(error.retryable !== undefined && { retryable: error.retryable }),
    };
}

/** What older runs wrote in `status_reason` or `end_conversation_reason`, before `error_code` existed. */
const ERROR_CODE_BY_REASON: ReadonlyMap<unknown, AgentErrorCode> = new Map<string, AgentErrorCode>([
    ['tool_loop_circuit_breaker', 'tool_loop'],
    ['invalid_tool_exhaustion', 'invalid_tools'],
    ['process_tool_failure_budget', 'tool_failure_budget'],
    ['sandbox_unavailable', 'sandbox_unavailable'],
    ['token_budget_exhausted', 'budget_exhausted'],
    ['max_iterations', 'max_iterations'],
]);

/** The code for a reason a run records when it stops itself, when the reason is one of the known ones. */
export function agentErrorCodeForReason(reason: unknown): AgentErrorCode | undefined {
    return ERROR_CODE_BY_REASON.get(reason);
}

type OutcomeMessage = Pick<AgentMessage, 'type' | 'details'>;

const OUTCOMES: ReadonlySet<unknown> = new Set<AgentMessageOutcome>(['success', 'interrupted', 'cancelled', 'failed']);

/**
 * How the turn (IDLE, REQUEST_INPUT) or the run (COMPLETE, TERMINATED) this message ends went, or undefined when the
 * message ends nothing or does not say. A caller must not read undefined as success.
 *
 * Messages stored before `outcome` existed, or with a value that is newer than this reader, are read from the other
 * fields they have.
 */
export function getMessageOutcome(message: OutcomeMessage): AgentMessageOutcome | undefined {
    const details = message.details;
    switch (message.type) {
        case AgentMessageType.IDLE:
        case AgentMessageType.REQUEST_INPUT:
        case AgentMessageType.COMPLETE:
        case AgentMessageType.TERMINATED:
            return OUTCOMES.has(details?.outcome) ? details?.outcome : legacyOutcome(message.type, details);
        default:
            return undefined;
    }
}

function legacyOutcome(
    type: AgentMessageType,
    details: AgentMessageDetails | undefined,
): AgentMessageOutcome | undefined {
    if (type === AgentMessageType.REQUEST_INPUT) return 'interrupted';
    if (type === AgentMessageType.IDLE) {
        if (details?.status_reason === 'user_stopped') return 'cancelled';
        if (details?.status_reason === 'tool_approval_denied' || details?.status_reason === 'awaiting_budget') {
            return 'interrupted';
        }
        // An IDLE with nothing else also announced that the agent was waiting for its workstreams.
        return undefined;
    }
    if (type === AgentMessageType.COMPLETE) {
        if (details?.end_conversation_status === 'failure') return 'failed';
        if (details?.end_conversation_status === 'success' || details?.process_event === 'completed') return 'success';
        return undefined;
    }
    // An outcome this reader does not know: it is not one of the messages from before the field.
    if (details?.outcome) return undefined;
    // TERMINATED was only posted for a failure, except by a process, which says which of the two it was.
    return details?.process_event === 'cancelled' ? 'cancelled' : 'failed';
}

/**
 * Whether the message ends the run `runId` itself. The end of a child process run is posted on the main workstream of
 * its parent too, and names the run it ends. Without a `runId`, no process run is taken for the run itself.
 */
export function endsAgentRun(
    message: Pick<AgentMessage, 'type' | 'details' | 'workstream_id'>,
    runId: string | undefined,
): boolean {
    if (message.type !== AgentMessageType.COMPLETE && message.type !== AgentMessageType.TERMINATED) return false;
    if ((message.workstream_id || 'main') !== 'main') return false;
    const processRunId = message.details?.process_run_id;
    return typeof processRunId !== 'string' || processRunId === runId;
}

/** The failure a message reports, or undefined when it reports none or gives no reason that is safe to show. */
export function getMessageError(message: OutcomeMessage): AgentErrorDetails | undefined {
    const details = message.details;
    const code = details?.error_code;
    if (typeof code === 'string' && code) {
        const known = agentErrorDetails(isAgentErrorCode(code) ? code : 'unknown');
        return {
            error_code: code,
            error_message: details?.error_message || known.error_message,
            ...(typeof details?.retryable === 'boolean' && { retryable: details.retryable }),
        };
    }
    const legacy =
        agentErrorCodeForReason(details?.status_reason) ?? agentErrorCodeForReason(details?.end_conversation_reason);
    return legacy && agentErrorDetails(legacy);
}
