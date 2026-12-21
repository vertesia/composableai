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
    return (
        isRunEndType(message.type, closeOnIdle) &&
        (message.workstream_id ?? 'main') === 'main' &&
        isRootProcessMessage(message.details, rootRunId)
    );
}

export function shouldCloseCompactRunStream(message: CompactMessage, rootRunId: string, closeOnIdle = false): boolean {
    return (
        isRunEndType(message.t, closeOnIdle) &&
        (message.w ?? 'main') === 'main' &&
        isRootProcessMessage(message.d, rootRunId)
    );
}

/** Whether the message is the RESTARTING marker a server stores on a run's main stream before a new attempt starts. */
export function isRunRestartMarker(message: AgentMessage): boolean {
    return message.type === AgentMessageType.RESTARTING && (message.workstream_id ?? 'main') === 'main';
}

/**
 * Whether the message is the summary of a dollar budget that a conversation stores after its COMPLETE, when its run
 * accounts by dollar: an UPDATE with `budget_mode: 'dollar'` and the reported spend. It says how much the run spent,
 * not that it went on, so a read that ends on one ends on the COMPLETE before it.
 */
export function isRunBudgetSummary(message: AgentMessage): boolean {
    if (message.type !== AgentMessageType.UPDATE) return false;
    const details = message.details as { budget_mode?: unknown; budget_reported_usd?: unknown } | undefined;
    return (
        !!details &&
        typeof details === 'object' &&
        details.budget_mode === 'dollar' &&
        typeof details.budget_reported_usd === 'number'
    );
}
