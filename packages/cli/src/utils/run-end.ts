import {
    type AgentMessage,
    AgentMessageType,
    getMessageError,
    getMessageOutcome,
    isMainAgentWorkstream,
} from '@vertesia/common';

/** Says that a run failed or was cancelled, for the message that ended it. Undefined for any other message. */
export function runEndLine(message: AgentMessage): string | undefined {
    if (message.type !== AgentMessageType.COMPLETE && message.type !== AgentMessageType.TERMINATED) return undefined;
    if (!isMainAgentWorkstream(message)) return undefined;
    const outcome = getMessageOutcome(message);
    if (outcome === 'cancelled') return 'The run was cancelled.';
    if (outcome !== 'failed') return undefined;
    const error = getMessageError(message);
    if (!error) return 'The run failed.';
    return (
        `The run failed: ${error.error_message} (${error.error_code})` +
        (error.retryable ? ' Running it again may work.' : '')
    );
}
