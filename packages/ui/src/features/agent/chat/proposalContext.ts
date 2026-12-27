import type { AgentMessage } from '@vertesia/common';
import { createContext, useContext } from 'react';

/** When the prompt that waits for an answer was posted, if one does. */
export const PendingPromptContext = createContext<AgentMessage['timestamp'] | undefined>(undefined);

/**
 * Whether the questions in the text of this message take no answer for now: the run asked something else since, and
 * waits for that answer first. A message posted after the prompt shows that the run no longer waits for it.
 */
export function useIsProposalPaused(message: AgentMessage): boolean {
    const promptedAt = useContext(PendingPromptContext);
    return promptedAt !== undefined && dateMs(promptedAt) > dateMs(message.timestamp);
}

function dateMs(timestamp: AgentMessage['timestamp']): number {
    return new Date(timestamp).getTime();
}
