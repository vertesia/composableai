import {
    type AgentErrorDetails,
    type AgentMessage,
    AgentMessageType,
    getMessageError,
    isAgentErrorCode,
} from '@vertesia/common';
import { getWorkstreamId } from './ModernAgentOutput/utils.js';

export interface RunFailure {
    /** What failed, in terms safe to show to anyone. Absent on runs stored before messages carried it. */
    error?: AgentErrorDetails;
    /** The raw text of the failure. It can name hosts, accounts or tool arguments. */
    cause?: string;
}

/** The messages that say why a run ended; a failed tool call or workstream is not the failure of the run. */
const FAILURE_TYPES: ReadonlySet<AgentMessageType> = new Set([
    AgentMessageType.ERROR,
    AgentMessageType.COMPLETE,
    AgentMessageType.TERMINATED,
]);

/** Why a failed run failed, from the last messages of its main workstream. */
export function findRunFailure(messages: readonly AgentMessage[]): RunFailure {
    let error: AgentErrorDetails | undefined;
    for (let index = messages.length - 1; index >= 0; index--) {
        const message = messages[index];
        if (!FAILURE_TYPES.has(message.type) || getWorkstreamId(message) !== 'main') continue;
        const own = getMessageError(message);
        // An earlier error with another code belongs to an earlier turn.
        if (error && own && own.error_code !== error.error_code) break;
        error ??= own;
        if (message.type !== AgentMessageType.ERROR) continue;
        const cause = typeof message.message === 'string' ? message.message.trim() : '';
        if (cause) return { error, cause };
    }
    return { error };
}

/** What failed, in the reader's language when the code is one this version knows. */
export function safeErrorText(error: AgentErrorDetails, t: (key: string) => string): string {
    return isAgentErrorCode(error.error_code) ? t(`agent.runError.${error.error_code}`) : error.error_message;
}

/** An error as it reads to someone who may not see its raw cause. One without a code has only its raw text. */
export function hideErrorCause(message: AgentMessage, t: (key: string) => string): AgentMessage {
    const error = message.type === AgentMessageType.ERROR ? getMessageError(message) : undefined;
    return error ? { ...message, message: safeErrorText(error, t) } : message;
}
