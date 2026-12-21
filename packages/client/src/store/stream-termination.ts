import { type AgentMessage, AgentMessageType, type CompactMessage } from '@vertesia/common';

type MessageDetails = AgentMessage['details'] | CompactMessage['d'];

function readProcessRunId(details: MessageDetails): string | undefined {
    if (!details || typeof details !== 'object') {
        return undefined;
    }
    const value = (details as { process_run_id?: unknown }).process_run_id;
    return typeof value === 'string' ? value : undefined;
}

function isRootProcessMessage(details: MessageDetails, rootRunId: string): boolean {
    const processRunId = readProcessRunId(details);
    return !processRunId || processRunId === rootRunId;
}

/**
 * Only the main workstream's COMPLETE or TERMINATED ends the run (and IDLE when `closeOnIdle` is set).
 * Sub-agents publish their own COMPLETE and TERMINATED on the parent's channel under their own
 * workstream id, and child process runs publish theirs with a different `process_run_id`; neither
 * ends the root run.
 */
function isRunEndType(type: AgentMessageType, closeOnIdle: boolean): boolean {
    return (
        type === AgentMessageType.COMPLETE ||
        type === AgentMessageType.TERMINATED ||
        (closeOnIdle && type === AgentMessageType.IDLE)
    );
}

export function shouldCloseAgentRunStream(message: AgentMessage, rootRunId: string, closeOnIdle = false): boolean {
    return isRunEndType(message.type, closeOnIdle) && isRootRunMessage(message, rootRunId);
}

export function shouldCloseCompactRunStream(message: CompactMessage, rootRunId: string, closeOnIdle = false): boolean {
    return (
        isRunEndType(message.t, closeOnIdle) &&
        (message.w ?? 'main') === 'main' &&
        isRootProcessMessage(message.d, rootRunId)
    );
}

/**
 * Whether a message belongs to the run itself, rather than to a sub-agent's workstream or a child process run. Only
 * these say whether a run went on after a terminal message: a child can still post after its parent has ended.
 */
export function isRootRunMessage(message: AgentMessage, rootRunId: string): boolean {
    return (message.workstream_id ?? 'main') === 'main' && isRootProcessMessage(message.details, rootRunId);
}
