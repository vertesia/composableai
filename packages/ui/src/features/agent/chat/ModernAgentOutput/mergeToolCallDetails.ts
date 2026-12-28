import type { AgentMessage } from '@vertesia/common';

/** The details of one call merged over its messages, oldest first. */
export function mergeToolCallDetails(messages: AgentMessage[]): Record<string, unknown> {
    const merged: Record<string, unknown> = {};
    for (const { details } of messages) {
        if (typeof details !== 'object' || details === null) continue;
        const { input } = merged;
        if (details.approval_decision === 'edited' && (details.input !== undefined || details.input_truncated)) {
            // The arguments the call ran with replace the first ones and their flag.
            delete merged.input;
            delete merged.input_truncated;
            Object.assign(merged, details);
        } else {
            // Any other message that repeats the arguments, such as a refusal, does not say whether some are missing.
            Object.assign(merged, details, input !== undefined ? { input } : {});
        }
    }
    return merged;
}
