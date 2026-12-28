import {
    type AgentErrorDetails,
    type AgentMessage,
    AgentMessageType,
    endsAgentRun,
    getMessageError,
    getMessageOutcome,
    isAgentErrorCode,
} from '@vertesia/common';
import { getWorkstreamId } from './ModernAgentOutput/utils.js';

export interface RunFailure {
    /** What failed, in terms safe to show to anyone. Absent on runs stored before messages carried it. */
    error?: AgentErrorDetails;
    /** The raw text of the failure. It can name hosts, accounts or tool arguments. */
    cause?: string;
}

/** A follow-up that could not be sent changes nothing: the run still ended as it did. */
export function isUnsentMessage(message: AgentMessage): boolean {
    return message.details?._deliveryStatus === 'failed';
}

/**
 * Why a failed run failed, from the last messages of its main workstream. It reads back no further than the start of
 * the last turn or attempt: an error before that is not why this one failed.
 */
export function findRunFailure(messages: readonly AgentMessage[], runId?: string): RunFailure {
    let error: AgentErrorDetails | undefined;
    let isEndRead = false;
    for (let index = messages.length - 1; index >= 0; index--) {
        const message = messages[index];
        if (getWorkstreamId(message) !== 'main' || isUnsentMessage(message)) continue;
        if (message.type === AgentMessageType.QUESTION || message.type === AgentMessageType.RESTARTING) break;
        const isEnd = endsAgentRun(message, runId);
        if (!isEnd && message.type !== AgentMessageType.ERROR) continue;
        // Something newer was read, so this end is the one of an earlier turn or attempt.
        if (isEnd && (isEndRead || error || getMessageOutcome(message) === 'success')) break;
        isEndRead ||= isEnd;
        const own = getMessageError(message);
        // An earlier error with another code is not the one that ended the run.
        if (error && own && own.error_code !== error.error_code) break;
        error ??= own;
        if (isEnd) continue;
        const cause = typeof message.message === 'string' ? message.message.trim() : '';
        if (cause) return { error, cause };
    }
    return { error };
}

/** What failed, in the reader's language when the code is one this version knows. */
export function safeErrorText(error: AgentErrorDetails, t: (key: string) => string): string {
    return isAgentErrorCode(error.error_code) ? t(`agent.runError.${error.error_code}`) : error.error_message;
}

/** The fields of `details` that hold the raw cause of an error. */
const RAW_CAUSE_FIELDS = ['original_error', 'root_cause', 'error'] as const;

/** The messages that report the error of a run. The `error` of a tool call is for the agent, and stays. */
const ERROR_REPORT_TYPES: ReadonlySet<AgentMessageType> = new Set([
    AgentMessageType.ERROR,
    AgentMessageType.SYSTEM,
    AgentMessageType.COMPLETE,
    AgentMessageType.TERMINATED,
]);

/**
 * The messages as they read to someone who may not see the raw cause of an error, neither in the text nor in the
 * details. An error without a code has only its raw text, and stays as it is.
 */
export function hideErrorCauses(messages: readonly AgentMessage[], t: (key: string) => string): AgentMessage[] {
    /** The last raw text hidden in each workstream, and what replaced it. */
    const hidden = new Map<string, { cause: string; text: string }>();
    return messages.map((message) => {
        const error = ERROR_REPORT_TYPES.has(message.type) ? getMessageError(message) : undefined;
        if (!error) return message;

        const text = safeErrorText(error, t);
        const raw = typeof message.message === 'string' ? message.message.trim() : '';
        const workstreamId = getWorkstreamId(message);
        const shown = { ...message, details: withoutRawCause(message.details) };

        if (message.type === AgentMessageType.ERROR) {
            hidden.set(workstreamId, { cause: raw, text });
            return { ...shown, message: text };
        }
        const repeated = hidden.get(workstreamId);
        if (raw && raw === repeated?.cause) return { ...shown, message: repeated.text };
        // A process puts the cause after the name of the step that failed.
        const cause = message.details?.error;
        if (typeof cause === 'string' && cause && raw.includes(cause)) {
            return { ...shown, message: raw.replace(cause, () => text) };
        }
        return shown;
    });
}

function withoutRawCause(details: AgentMessage['details']): AgentMessage['details'] {
    if (!details || !RAW_CAUSE_FIELDS.some((field) => field in details)) return details;
    const shown = { ...details };
    for (const field of RAW_CAUSE_FIELDS) delete shown[field];
    return shown;
}
