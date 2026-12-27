import { type AgentMessage, type ApprovalDecidedEvent, readAgentMessageEvent } from '@vertesia/common';
import { getEndedToolUseId } from './requestInputMessages.js';

/** What the user did in the conversation is shown there already: the answer, or the tool that runs next. */
function isUserAllowanceOrInterruption(event: ApprovalDecidedEvent): boolean {
    return event.outcome === 'interrupted' || (event.outcome === 'allowed' && event.scope !== undefined);
}

/**
 * The messages without the closing events that would repeat another row. An answered question shows the answer, an
 * approved call shows its tool, and a refused or expired one shows its failed tool once that message has arrived.
 * Read what the events close from the full list, before this.
 */
export function withoutRepeatedClosingEvents(messages: AgentMessage[]): AgentMessage[] {
    const ended = new Set(messages.map(getEndedToolUseId));
    return messages.filter((message) => {
        const event = readAgentMessageEvent(message);
        if (event?.type === 'input.answered') return false;
        if (event?.type !== 'approval.decided') return true;
        if (isUserAllowanceOrInterruption(event)) return false;
        const refused = event.outcome === 'denied' || event.outcome === 'expired';
        return !(refused && ended.has(event.tool_use_id));
    });
}
