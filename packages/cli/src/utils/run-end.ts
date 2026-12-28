import { type AgentMessage, endsAgentRun, getMessageError, getMessageOutcome } from '@vertesia/common';

/**
 * Says that the run `runId` failed or was cancelled, for the message that ended it. Undefined for any other message,
 * the end of one of its child process runs included.
 */
export function runEndLine(message: AgentMessage, runId: string | undefined): string | undefined {
    if (!endsAgentRun(message, runId)) return undefined;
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
