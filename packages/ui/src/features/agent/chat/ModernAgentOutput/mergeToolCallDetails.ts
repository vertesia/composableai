import type { AgentMessage } from '@vertesia/common';

/** The details of one call merged over its messages, oldest first. */
export function mergeToolCallDetails(messages: AgentMessage[]): Record<string, unknown> {
    const merged: Record<string, unknown> = {};
    for (const { details } of messages) {
        if (typeof details !== 'object' || details === null) continue;
        if (details.input !== undefined || details.input_truncated) {
            // A call edited at its approval carries its arguments again: these replace the first ones and their flag.
            delete merged.input;
            delete merged.input_truncated;
        }
        Object.assign(merged, details);
    }
    return merged;
}
