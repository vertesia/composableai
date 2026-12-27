import type * as Wire from '../wire-types.generated.js';
import type { ToolApprovalOrigin } from '../workflow-analytics.js';
import { type AgentMessage, AgentMessageType } from './workflow.js';

/**
 * What an agent message means, read from `details.event`, or from the older `details` fields when the message has no
 * event. Read every message through {@link readAgentMessageEvent}, so that stored and new messages look the same.
 *
 * To add an event type, follow the rules above the event schemas in `api-schemas/agent-runs.ts`. Then here: its type
 * alias, its entry in {@link EVENT_CHECKS}, and a builder when it is written by more than one producer. A reader
 * ignores the types it does not know and shows the text of the message instead. The events are for display: the
 * workflow alone decides whether a tool call is approved or a prompt answered.
 */
export type AgentMessageEvent = Wire.AgentMessageEvent;
export type AgentMessageEventType = AgentMessageEvent['type'];
export type ApprovalRequestedEvent = Wire.ApprovalRequestedEvent;
export type ApprovalDecidedEvent = Wire.ApprovalDecidedEvent;
export type ApprovalDecisionOutcome = Wire.ApprovalDecisionOutcome;
export type InputRequestedEvent = Wire.InputRequestedEvent;
export type InputAnsweredEvent = Wire.InputAnsweredEvent;
export type InputAnswerOutcome = Wire.InputAnswerOutcome;
export type InputClosedEvent = Wire.InputClosedEvent;
export type ToolStartedEvent = Wire.ToolStartedEvent;
export type ToolProgressEvent = Wire.ToolProgressEvent;
export type ToolCompletedEvent = Wire.ToolCompletedEvent;
export type ToolFailedEvent = Wire.ToolFailedEvent;
export type PlanUpdatedEvent = Wire.PlanUpdatedEvent;
export type BatchProgressEvent = Wire.BatchProgressEvent;
export type FilesUpdatedEvent = Wire.FilesUpdatedEvent;
export type WorkstreamCancelingEvent = Wire.WorkstreamCancelingEvent;
export type PostAgentRunUpdateDetails = Wire.PostAgentRunUpdateDetails;

type EventMessage = Pick<AgentMessage, 'type' | 'details'>;
type Fields = Record<string, unknown>;

function asFields(value: unknown): Fields | undefined {
    return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Fields) : undefined;
}

function text(value: unknown): string | undefined {
    return typeof value === 'string' && value ? value : undefined;
}

const hasTexts =
    (...names: string[]) =>
    (event: Fields) =>
        names.every((name) => text(event[name]) !== undefined);

/** The known types, each with the check of the fields that a reader of this type relies on. */
const EVENT_CHECKS: Record<AgentMessageEventType, (event: Fields) => boolean> = {
    'approval.requested': hasTexts('request_id', 'tool_use_id', 'tool_name', 'approval_key'),
    'approval.decided': hasTexts('request_id', 'tool_use_id', 'outcome', 'origin'),
    'input.requested': hasTexts('request_id', 'kind'),
    'input.answered': hasTexts('request_id', 'outcome'),
    'input.closed': hasTexts('request_id', 'reason'),
    'tool.started': hasTexts('tool_name'),
    'tool.progress': hasTexts('tool_name'),
    'tool.completed': hasTexts('tool_name'),
    'tool.failed': hasTexts('tool_name'),
    'plan.updated': (event) => Array.isArray(event.plan),
    'batch.progress': (event) => hasTexts('batch_id', 'tool_name')(event) && Array.isArray(event.items),
    'files.updated': (event) => hasTexts('batch_id')(event) && Array.isArray(event.files),
    'workstream.canceling': hasTexts('launch_id', 'workstream_id'),
};

/** What the message means, or undefined when it carries only text or an event type this version does not know. */
export function readAgentMessageEvent(message: EventMessage): AgentMessageEvent | undefined {
    const details = asFields(message.details);
    if (!details) return undefined;
    const event = asFields(details.event);
    const type = text(event?.type);
    if (event && type && Object.hasOwn(EVENT_CHECKS, type) && EVENT_CHECKS[type as AgentMessageEventType](event)) {
        return event as AgentMessageEvent;
    }
    return readLegacyEvent(message.type, details);
}

/** The event that a message without `details.event` stands for. */
function readLegacyEvent(type: AgentMessageType, details: Fields): AgentMessageEvent | undefined {
    // Before the tool fields: a question asked by a tool carries both.
    if (type === AgentMessageType.REQUEST_INPUT) return readLegacyRequest(details);
    if (type === AgentMessageType.PLAN) {
        return Array.isArray(details.plan) ? { type: 'plan.updated', plan: details.plan } : undefined;
    }
    if (type === AgentMessageType.BATCH_PROGRESS) {
        const event = { ...details, type: 'batch.progress' };
        return EVENT_CHECKS['batch.progress'](event) ? (event as unknown as BatchProgressEvent) : undefined;
    }
    if (details.system_type === 'file_processing') {
        const { system_type: _, ...fields } = details;
        const event = { ...fields, type: 'files.updated' };
        return EVENT_CHECKS['files.updated'](event) ? (event as unknown as FilesUpdatedEvent) : undefined;
    }
    return readLegacyApprovalRelease(details) ?? readLegacyToolEvent(details);
}

function readLegacyRequest(details: Fields): AgentMessageEvent | undefined {
    const request_id = text(details.request_id);
    if (!request_id) return undefined;
    const ux = asFields(details.ux);
    const approval = asFields(details.tool_approval);
    const tool_name = text(approval?.tool_name);
    const approval_key = text(approval?.approval_key);
    if (approval && tool_name && approval_key) {
        const tool_title = text(approval.tool_title);
        const summary = text(approval.summary) ?? text(approval.action_summary);
        const target = text(approval.target);
        const input = asFields(approval.input);
        return {
            type: 'approval.requested',
            request_id,
            // An approval prompt takes the id of its tool call.
            tool_use_id: request_id,
            tool_name,
            approval_key,
            ...(tool_title && { tool_title }),
            ...(summary && { summary }),
            ...(target && { target }),
            ...(input && { input }),
            ...(approval.supports_edit === true && { supports_edit: true }),
            ...(ux && { ux }),
        };
    }
    const tool_use_id = text(details.tool_use_id);
    return {
        type: 'input.requested',
        request_id,
        kind: ux?.mcp_connect ? 'mcp_connect' : 'question',
        ...(tool_use_id && { tool_use_id }),
        ...(ux && { ux }),
    };
}

/** An approval prompt that was closed without the user, before decisions had an event. */
function readLegacyApprovalRelease(details: Fields): ApprovalDecidedEvent | undefined {
    const request_id = text(details.request_id);
    if (details.approval_decision !== 'auto_approved' || !request_id) return undefined;
    return approvalDecidedEvent({
        request_id,
        tool_use_id: request_id,
        origin: details.approval_release_reason === 'reviewer_allowed' ? 'reviewer_allowed' : 'mode_change',
    });
}

function readLegacyToolEvent(details: Fields): AgentMessageEvent | undefined {
    const tool_name = text(details.tool);
    // A preamble is what the agent said before its calls, not a step of one.
    if (!tool_name || details.display_role === 'tool_preamble') return undefined;
    const type = legacyToolEventType(details);
    if (!type) return undefined;
    const tool_use_id = text(details.tool_use_id);
    const tool_run_id = text(details.tool_run_id);
    return {
        type,
        tool_name,
        ...(tool_use_id && { tool_use_id }),
        ...(tool_run_id && { tool_run_id }),
        ...(typeof details.tool_iteration === 'number' && { iteration: details.tool_iteration }),
        ...(typeof details.duration_ms === 'number' && { duration_ms: details.duration_ms }),
    };
}

function legacyToolEventType(details: Fields) {
    switch (details.tool_event) {
        case 'started':
            return 'tool.started';
        case 'progress':
            return 'tool.progress';
        case 'completed':
            return 'tool.completed';
        case 'failed':
            return 'tool.failed';
    }
    switch (details.tool_status) {
        case 'running':
        // A tool warns while it runs; its end is a message of its own.
        case 'warning':
            return 'tool.progress';
        case 'completed':
            return 'tool.completed';
        case 'error':
            return 'tool.failed';
        default:
            return undefined;
    }
}

const OUTCOME_BY_ORIGIN: Record<ToolApprovalOrigin, ApprovalDecisionOutcome> = {
    not_required: 'allowed',
    unattended: 'allowed',
    run_grant: 'allowed',
    reviewer_allowed: 'allowed',
    user_allowed: 'allowed',
    user_allowed_for_run: 'allowed',
    mode_change: 'allowed',
    reviewer_denied: 'denied',
    user_denied: 'denied',
    user_denied_with_feedback: 'denied',
    unattended_denied: 'denied',
    user_interrupted: 'interrupted',
    timeout: 'expired',
};

/** An approval prompt was closed; the outcome and the scope follow from the origin. */
export function approvalDecidedEvent(
    fields: Omit<ApprovalDecidedEvent, 'type' | 'outcome' | 'scope'>,
): ApprovalDecidedEvent {
    const { origin } = fields;
    return {
        type: 'approval.decided',
        ...fields,
        outcome: OUTCOME_BY_ORIGIN[origin],
        ...(origin === 'user_allowed' && { scope: 'once' }),
        ...(origin === 'user_allowed_for_run' && { scope: 'run' }),
    };
}

/** The user replied to a question, with an answer or by declining it. */
export function inputAnsweredEvent(fields: Omit<InputAnsweredEvent, 'type'>): InputAnsweredEvent {
    return { type: 'input.answered', ...fields };
}

/** A question expired without a reply. */
export function inputClosedEvent(fields: Omit<InputClosedEvent, 'type'>): InputClosedEvent {
    return { type: 'input.closed', ...fields };
}

/** The `request_id` of the prompt that this message closes: a decision, a reply or an expiry. */
export function closedAgentRequestId(message: EventMessage): string | undefined {
    const event = readAgentMessageEvent(message);
    switch (event?.type) {
        case 'approval.decided':
        case 'input.answered':
        case 'input.closed':
            return event.request_id;
        default:
            return undefined;
    }
}
