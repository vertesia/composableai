import {
    type AgentMessage,
    AgentMessageType,
    type AskUserMessageDetails,
    type AskUserUxConfig,
    closedAgentRequestId,
    parseResponseSchema,
    type ResponseField,
    readAgentMessageEvent,
    type StructuredResponse,
} from '@vertesia/common';
import type { useUITranslation } from '@vertesia/ui/i18n';
import { isAskUserOptions } from '../AskUserWidget.js';
import { isUnsentMessage } from '../runFailure.js';
import { getWorkstreamId } from './utils';

type Translate = ReturnType<typeof useUITranslation>['t'];

/** A prompt with controls of its own: options, a connect button, or the form its response schema describes. */
export type RequestInputMessageWithUx = AgentMessage & { details: AskUserMessageDetails };

/** The form of a question, or `undefined` when it has none this client can show: its text then lists the fields. */
export function getRequestInputFields(message: AgentMessage): ResponseField[] | undefined {
    const schema = (message.details as AskUserMessageDetails | undefined)?.response_schema;
    return schema ? parseResponseSchema(schema).fields : undefined;
}

export function getAgentMessageText(message: AgentMessage): string {
    if (!message.message) return '';
    if (typeof message.message === 'object') return JSON.stringify(message.message, null, 2);
    return String(message.message).trim();
}

export function getRequestInputDisplayText(message: AgentMessage, t: Translate): string {
    const toolApproval = getRecord((message.details as Record<string, unknown> | undefined)?.tool_approval);
    if (!toolApproval) {
        const prompt = getString((message.details as AskUserMessageDetails | undefined)?.prompt);
        return prompt && getRequestInputFields(message) ? prompt : getAgentMessageText(message);
    }

    const title = getString(toolApproval.tool_title) ?? getString(toolApproval.tool_name);
    // What the tool itself says the call will do, when it declares a summary.
    const summary = getString(toolApproval.summary);
    if (title && summary) return t('agent.approveTool', { title, target: summary });
    const target = formatToolApprovalTargetForDisplay(getString(toolApproval.target), t);
    if (title && target) return t('agent.approveTool', { title, target });

    const actionSummary = getString(toolApproval.action_summary);
    if (actionSummary) {
        return t('agent.approveAction', { action: formatToolApprovalActionSummaryForDisplay(actionSummary) });
    }

    return getAgentMessageText(message);
}

function getRecord(value: unknown): Record<string, unknown> | undefined {
    return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;
}

function getString(value: unknown): string | undefined {
    return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function formatToolApprovalActionSummaryForDisplay(actionSummary: string): string {
    // Prompts posted before the workflow stopped writing it end with a placeholder that says nothing.
    return actionSummary.replace(/:\s*name(?::|\s+)/i, ': ').replace(/:\s*tool action$/i, '');
}

function formatToolApprovalTargetForDisplay(target: string | undefined, t: Translate): string | undefined {
    if (!target) return undefined;

    const separatorIndex = target.indexOf(':');
    if (separatorIndex < 0) return target;

    const key = target.slice(0, separatorIndex);
    const value = target.slice(separatorIndex + 1).trim();
    if (!value) return target;

    switch (key) {
        case 'document_id':
            return t('agent.approvalTarget.document', { id: value });
        case 'object_id':
            return t('agent.approvalTarget.object', { id: value });
        case 'collection_id':
            return t('agent.approvalTarget.collection', { id: value });
        case 'process_id':
            return t('agent.approvalTarget.process', { id: value });
        case 'process_definition_id':
            return t('agent.approvalTarget.processDefinition', { id: value });
        case 'interaction_id':
            return t('agent.approvalTarget.interaction', { id: value });
        case 'prompt_id':
            return t('agent.approvalTarget.prompt', { id: value });
        case 'dashboard_id':
            return t('agent.approvalTarget.dashboard', { id: value });
        case 'database_id':
            return t('agent.approvalTarget.database', { id: value });
        case 'table_id':
            return t('agent.approvalTarget.table', { id: value });
        default:
            return value;
    }
}

export function hasRequestInputUx(message: AgentMessage): message is RequestInputMessageWithUx {
    const details = message.details as AskUserMessageDetails | undefined;
    return message.type === AgentMessageType.REQUEST_INPUT && (!!details?.ux || !!getRequestInputFields(message));
}

export function getRequestInputMessageKey(message: AgentMessage): string {
    const details = message.details as Record<string, unknown> | undefined;
    const keyParts = [
        details?.request_id,
        details?.requestId,
        details?.activity_id,
        details?.activityId,
        details?.tool_run_id,
        details?.toolRunId,
        message.timestamp,
        getAgentMessageText(message),
    ];
    return keyParts
        .filter((value): value is string | number => typeof value === 'string' || typeof value === 'number')
        .map(String)
        .join('|');
}

export function getRequestInputId(message: AgentMessage): string | undefined {
    const details = message.details as Record<string, unknown> | undefined;
    const requestId = details?.request_id ?? details?.tool_use_id;
    return typeof requestId === 'string' && requestId ? requestId : undefined;
}

export function getRequestInputResolutionKey(message: AgentMessage): string {
    return getRequestInputId(message) ?? getRequestInputMessageKey(message);
}

/**
 * What identifies a prompt among those answered in this browser session. The connection prompt of an approved call has
 * the id of its approval, so it is told apart.
 */
export function getRequestInputSessionId(message: AgentMessage): string | undefined {
    const requestId = getRequestInputId(message);
    return requestId && isConnectionPrompt(message) ? `${requestId}:connect` : requestId;
}

const ANSWERED_REQUEST_INPUT_STORAGE_PREFIX = 'vertesia:answered-request-input:';

function getAnsweredRequestInputStorageKey(agentRunId: string, requestId: string): string {
    return `${ANSWERED_REQUEST_INPUT_STORAGE_PREFIX}${agentRunId}:${requestId}`;
}

export function markRequestInputIdAnsweredForSession(agentRunId: string, requestId: string): void {
    if (typeof window === 'undefined') return;

    try {
        window.sessionStorage.setItem(getAnsweredRequestInputStorageKey(agentRunId, requestId), '1');
    } catch {
        // Session storage can be unavailable in privacy-restricted browser contexts.
    }
}

export function clearRequestInputIdAnsweredForSession(agentRunId: string, requestId: string): void {
    if (typeof window === 'undefined') return;

    try {
        window.sessionStorage.removeItem(getAnsweredRequestInputStorageKey(agentRunId, requestId));
    } catch {
        // Session storage can be unavailable in privacy-restricted browser contexts.
    }
}

export function isRequestInputAnsweredForSession(agentRunId: string, message: AgentMessage): boolean {
    if (message.type !== AgentMessageType.REQUEST_INPUT) return false;

    const requestId = getRequestInputSessionId(message);
    if (!requestId || typeof window === 'undefined') return false;

    try {
        return window.sessionStorage.getItem(getAnsweredRequestInputStorageKey(agentRunId, requestId)) === '1';
    } catch {
        return false;
    }
}

function getRequestInputResponseId(message: AgentMessage): string | undefined {
    if (message.type !== AgentMessageType.QUESTION) return undefined;

    const details = getRecord(message.details);
    const metadata = getRecord(details?.metadata);
    const response = getRecord(details?.request_input_response) ?? getRecord(metadata?.request_input_response);
    const requestId = response?.request_id;
    return typeof requestId === 'string' && requestId ? requestId : undefined;
}

export function getRequestInputAnswerMessageKey(message: AgentMessage): string {
    const details = message.details as Record<string, unknown> | undefined;
    const keyParts = [
        details?.ack,
        details?._messageId,
        details?._deliveryStatus,
        message.timestamp,
        getWorkstreamId(message),
        getAgentMessageText(message),
    ];
    return keyParts
        .filter((value): value is string | number => typeof value === 'string' || typeof value === 'number')
        .map(String)
        .join('|');
}

/** The call that this message ends. Its prompt is closed too, unless it is a connection prompt, which stays open. */
export function getEndedToolUseId(message: AgentMessage): string | undefined {
    const event = readAgentMessageEvent(message);
    return event?.type === 'tool.completed' || event?.type === 'tool.failed' ? event.tool_use_id : undefined;
}

/** The question or connection prompt that this message closes. A decision closes an approval, which can share its id. */
function getClosedQuestionId(message: AgentMessage): string | undefined {
    return readAgentMessageEvent(message)?.type === 'approval.decided' ? undefined : closedAgentRequestId(message);
}

function isConnectionPrompt(message: AgentMessage): boolean {
    const event = readAgentMessageEvent(message);
    return event?.type === 'input.requested' && event.kind === 'mcp_connect';
}

/** The prompts that are answered or closed. An answer that could not be sent leaves its prompt open. */
export function getAnsweredRequestInputKeys(allMessages: AgentMessage[]): Set<string> {
    const messages = allMessages.filter((message) => !isUnsentMessage(message));
    const answered = new Set<string>();
    const latestResponseIndexByRequestId = new Map<string, number>();
    const endIndexByToolUseId = new Map<string, number>();
    const requestIdByAnswerAck = new Map<string, string>();
    const answersWithoutAck: { requestId: string; index: number }[] = [];
    messages.forEach((message, index) => {
        const requestId = getRequestInputResponseId(message) ?? getClosedQuestionId(message);
        if (requestId) latestResponseIndexByRequestId.set(requestId, index);
        const event = readAgentMessageEvent(message);
        if (event?.type === 'input.answered') {
            for (const ack of event.answer_acks ?? []) requestIdByAnswerAck.set(ack, event.request_id);
            if (!event.answer_acks?.length) answersWithoutAck.push({ requestId: event.request_id, index });
        }
        const toolUseId = getEndedToolUseId(message);
        if (toolUseId) endIndexByToolUseId.set(toolUseId, index);
    });

    messages.forEach((message, index) => {
        if (message.type !== AgentMessageType.REQUEST_INPUT) return;

        const requestId = getRequestInputId(message);
        const correlatedResponseIndex = requestId ? latestResponseIndexByRequestId.get(requestId) : undefined;
        if (correlatedResponseIndex !== undefined && correlatedResponseIndex > index) {
            answered.add(getRequestInputMessageKey(message));
            return;
        }
        const callEndIndex = requestId ? endIndexByToolUseId.get(requestId) : undefined;
        if (callEndIndex !== undefined && callEndIndex > index && !isConnectionPrompt(message)) {
            answered.add(getRequestInputMessageKey(message));
            return;
        }

        const workstreamId = getWorkstreamId(message);
        for (let nextIndex = index + 1; nextIndex < messages.length; nextIndex += 1) {
            const nextMessage = messages[nextIndex];
            if (getWorkstreamId(nextMessage) !== workstreamId) continue;

            if (nextMessage.type === AgentMessageType.REQUEST_INPUT) break;
            if (nextMessage.type === AgentMessageType.QUESTION) {
                const ack = nextMessage.details?.ack;
                const answeredRequestId =
                    typeof ack === 'string'
                        ? requestIdByAnswerAck.get(ack)
                        : answersWithoutAck.find((answer) => answer.index > index)?.requestId;
                const answersAnother = answeredRequestId !== undefined && answeredRequestId !== requestId;
                if (!getRequestInputResponseId(nextMessage) && !answersAnother) {
                    answered.add(getRequestInputMessageKey(message));
                }
                break;
            }
        }
    });

    return answered;
}

export function getRequestInputResponseMetadata(
    message: AgentMessage,
    metadata?: Record<string, unknown>,
    response?: StructuredResponse,
): Record<string, unknown> | undefined {
    const requestId = getRequestInputId(message);
    if (!requestId) return metadata;

    return {
        ...metadata,
        request_input_response: { request_id: requestId, ...response },
    };
}

export function sendRequestInputResponse(
    onSendMessage: ((message: string, metadata?: Record<string, unknown>) => void) | undefined,
    requestMessage: AgentMessage,
    response: string,
    metadata?: Record<string, unknown>,
    structured?: StructuredResponse,
): void {
    if (!onSendMessage) return;

    const responseMetadata = getRequestInputResponseMetadata(requestMessage, metadata, structured);
    if (responseMetadata) {
        onSendMessage(response, responseMetadata);
    } else {
        onSendMessage(response);
    }
}

/**
 * Sends the answer to a question the agent wrote in its text, as an `askuser` or `proposal` code block.
 *
 * An answer without a request id is taken for the answer of whichever prompt is waiting. The text of a prompt answers
 * that prompt; no prompt is behind any other text, so its answer names the message instead, and the run delivers it
 * as an ordinary message.
 */
export function sendProposalResponse(
    onSendMessage: ((message: string, metadata?: Record<string, unknown>) => void) | undefined,
    message: AgentMessage,
    response: string,
): void {
    if (message.type === AgentMessageType.REQUEST_INPUT) {
        sendRequestInputResponse(onSendMessage, message, response);
        return;
    }
    onSendMessage?.(response, { request_input_response: { request_id: `proposal:${message.timestamp}` } });
}

export function getRequestInputResponseIdFromMetadata(metadata?: Record<string, unknown>): string | undefined {
    const response = getRecord(metadata?.request_input_response);
    const requestId = response?.request_id;
    return typeof requestId === 'string' && requestId ? requestId : undefined;
}

const TOOL_APPROVAL_DENIAL_DECISIONS = new Set([
    'denied',
    'denied_with_feedback',
    'timeout',
    'reviewer_denied',
    'cancelled_after_denial',
]);

/**
 * The message keys of the tool-approval prompts that the workflow says it closed, by a decision event or by the older
 * messages (see {@link isRequestInputResolvedByToolApprovalEvent}).
 *
 * Every resolution closes prompts posted before it, never a later one: after a denial (with feedback in particular)
 * the agent often retries the same action, and the connection prompt of an approved call takes the id of its
 * approval. That new prompt must still be shown, or the run waits for an answer with nothing on screen. A denial also
 * closes the earlier prompts for the same approval key.
 */
export function getResolvedToolApprovalKeys(messages: AgentMessage[]): Set<string> {
    const resolved = new Set<string>();
    const promptKeysByRequestId = new Map<string, string[]>();
    const promptKeysByApprovalKey = new Map<string, string[]>();
    const add = (map: Map<string, string[]>, id: string, key: string) => map.set(id, [...(map.get(id) ?? []), key]);
    const resolve = (keys: string[] | undefined) => {
        for (const key of keys ?? []) resolved.add(key);
    };

    for (const message of messages) {
        const promptApprovalKey = getToolApprovalKey(message);
        if (message.type === AgentMessageType.REQUEST_INPUT && promptApprovalKey !== undefined) {
            const key = getRequestInputMessageKey(message);
            const requestId = getRequestInputId(message);
            if (requestId) add(promptKeysByRequestId, requestId, key);
            add(promptKeysByApprovalKey, promptApprovalKey, key);
            continue;
        }

        // The decision names its prompt, whatever it was: an answer, an expiry, or a release without the user.
        const closedRequestId = closedAgentRequestId(message);
        if (closedRequestId) {
            resolve(promptKeysByRequestId.get(closedRequestId));
            continue;
        }

        const details = getRecord(message.details);
        const approvalKey = getRecord(details?.approval_request)?.approval_key;
        const decision = details?.approval_decision;
        if (
            typeof approvalKey === 'string' &&
            typeof decision === 'string' &&
            TOOL_APPROVAL_DENIAL_DECISIONS.has(decision)
        ) {
            // The denial's tool lifecycle event carries the denied call's id, which is the prompt's request id.
            const toolUseId = details?.tool_use_id ?? details?.request_id;
            if (typeof toolUseId === 'string') resolve(promptKeysByRequestId.get(toolUseId));
            resolve(promptKeysByApprovalKey.get(approvalKey));
        }
    }

    return resolved;
}

function getToolApprovalKey(message: AgentMessage): string | undefined {
    const details = getRecord(message.details);
    const toolApproval = getRecord(details?.tool_approval);
    const approvalKey = toolApproval?.approval_key;
    return typeof approvalKey === 'string' ? approvalKey : undefined;
}

export function isToolApprovalRequestInput(message: AgentMessage): boolean {
    return message.type === AgentMessageType.REQUEST_INPUT && getToolApprovalKey(message) !== undefined;
}

const TOOL_APPROVAL_OPTION_DECISIONS = new Set(['allow_once', 'allow_for_run', 'deny']);

/**
 * The controls of a prompt. The decisions on a tool are the same for each tool, so they are in the language of the
 * interface. The agent wrote the texts of the other prompts.
 */
export function getRequestInputUx(message: RequestInputMessageWithUx, t: Translate): AskUserUxConfig {
    const ux = message.details.ux ?? {};
    if (!isToolApprovalRequestInput(message) || !isAskUserOptions(ux.options)) return ux;
    return {
        ...ux,
        options: ux.options.map((option) =>
            TOOL_APPROVAL_OPTION_DECISIONS.has(option.id)
                ? {
                      ...option,
                      label: t(`agent.toolApproval.${option.id}`),
                      description: option.description && t(`agent.toolApproval.${option.id}.description`),
                  }
                : option,
        ),
        free_response: ux.free_response && {
            ...ux.free_response,
            placeholder: t('agent.toolApproval.feedback'),
            submit_label: t('responseForm.submit'),
        },
    };
}

/**
 * Metadata to attach when the user picks an option on a tool-approval prompt, so the workflow
 * reads the decision structurally instead of from the message text (which clients may decorate,
 * e.g. with an attachments footer). Returns undefined for non-approval prompts or unknown options.
 */
export function getToolApprovalResponseMetadata(
    message: AgentMessage,
    optionId: string,
): Record<string, unknown> | undefined {
    const approvalKey = getToolApprovalKey(message);
    if (!approvalKey || !TOOL_APPROVAL_OPTION_DECISIONS.has(optionId)) return undefined;
    return { tool_approval_response: { decision: optionId, approval_key: approvalKey } };
}

/** The structured decision of "Edit and run": run the call once with the reviewer's arguments. */
export const TOOL_APPROVAL_EDIT_DECISION = 'allow_edited';

/** What the workflow shows in place of a secret; the reviewer edits around it, never through it. */
export const TOOL_APPROVAL_REDACTED_PLACEHOLDER = '[REDACTED]';

// Keep credential names aligned with workflows/src/tools/approval.ts, which owns the dispatch guard.
const SECRET_INPUT_KEY = /(api[_-]?key|authorization|cookie|credential|password|private[_-]?key|secret|session|token)/i;

export interface ToolApprovalEditConfig {
    /** The call's arguments as the prompt shows them, secrets already redacted. */
    input: Record<string, unknown>;
    /** Paths of the redacted values (`headers.authorization`, `items[0].token`); they cannot be changed. */
    redactedPaths: string[];
}

function holdsPlaceholder(value: unknown): boolean {
    if (value === TOOL_APPROVAL_REDACTED_PLACEHOLDER) return true;
    if (typeof value === 'string') {
        // JSON text: the workflow redacts the secrets inside it.
        const decoded = decodeJsonText(value);
        return decoded !== value && holdsPlaceholder(decoded);
    }
    if (Array.isArray(value)) return value.some(holdsPlaceholder);
    const record = getRecord(value);
    return !!record && Object.values(record).some(holdsPlaceholder);
}

function collectRedactedPaths(value: unknown, path: string, out: string[]): void {
    if (value === TOOL_APPROVAL_REDACTED_PLACEHOLDER) {
        out.push(path);
        return;
    }
    if (typeof value === 'string') {
        const decoded = decodeJsonText(value);
        if (decoded !== value) collectRedactedPaths(decoded, path, out);
        return;
    }
    if (Array.isArray(value)) {
        for (const [index, item] of value.entries()) collectRedactedPaths(item, `${path}[${index}]`, out);
        return;
    }
    const record = getRecord(value);
    if (!record) return;
    for (const [key, child] of Object.entries(record)) {
        collectRedactedPaths(child, path ? `${path}.${key}` : key, out);
    }
}

/**
 * The arguments a reviewer can edit, when the prompt offers "Edit and run". Only a worker that can run an edited call
 * sets `tool_approval.supports_edit`, so a prompt from an older worker never shows the action.
 */
export function getToolApprovalEditConfig(message: AgentMessage): ToolApprovalEditConfig | undefined {
    if (message.type !== AgentMessageType.REQUEST_INPUT) return undefined;
    const toolApproval = getRecord(getRecord(message.details)?.tool_approval);
    if (toolApproval?.supports_edit !== true || typeof toolApproval.approval_key !== 'string') return undefined;
    const input = getRecord(toolApproval.input);
    if (!input) return undefined;
    const redactedPaths: string[] = [];
    collectRedactedPaths(input, '', redactedPaths);
    return { input, redactedPaths };
}

/** Metadata of an "Edit and run" answer: the decision, the prompt it answers, and the edited arguments. */
export function getToolApprovalEditResponseMetadata(
    message: AgentMessage,
    input: Record<string, unknown>,
): Record<string, unknown> | undefined {
    const approvalKey = getToolApprovalKey(message);
    if (!approvalKey) return undefined;
    const requestId = getRequestInputId(message);
    return {
        tool_approval_response: {
            decision: TOOL_APPROVAL_EDIT_DECISION,
            approval_key: approvalKey,
            ...(requestId ? { request_id: requestId } : {}),
            input,
        },
    };
}

export type ToolApprovalEditProblem =
    | { code: 'invalid_json' }
    | { code: 'not_object' }
    | { code: 'redacted_changed'; path: string }
    | { code: 'secret_added'; path: string }
    | { code: 'secret_changed'; path: string }
    | { code: 'locked_array_changed'; path: string }
    | { code: 'placeholder_added'; path: string };

/**
 * JSON text the workflow would read as an object or array. Its schema check decodes such a string before the tool
 * runs, so the client checks what the string decodes to as well.
 */
function decodeJsonText(value: unknown): unknown {
    if (typeof value !== 'string') return value;
    const trimmed = value.trim();
    if (!((trimmed.startsWith('{') && trimmed.endsWith('}')) || (trimmed.startsWith('[') && trimmed.endsWith(']')))) {
        return value;
    }
    try {
        return JSON.parse(trimmed) as unknown;
    } catch {
        return value;
    }
}

function canonicalJson(value: unknown): string {
    if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
    const record = getRecord(value);
    if (record) {
        return `{${Object.keys(record)
            .sort()
            .map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`)
            .join(',')}}`;
    }
    return JSON.stringify(value) ?? 'undefined';
}

function findLockedEditProblem(shown: unknown, edited: unknown, path: string): ToolApprovalEditProblem | undefined {
    if (shown === TOOL_APPROVAL_REDACTED_PLACEHOLDER) {
        return edited === shown ? undefined : { code: 'redacted_changed', path };
    }
    // Either side may be JSON text: the workflow redacts inside it and merges the secrets back once decoded.
    const shownValue = decodeJsonText(shown);
    const decoded = decodeJsonText(edited);
    if (Array.isArray(shownValue)) {
        if (holdsPlaceholder(shownValue) && canonicalJson(decoded) !== canonicalJson(shownValue)) {
            return { code: 'locked_array_changed', path };
        }
        if (!Array.isArray(decoded)) return undefined;
        for (const [index, item] of shownValue.entries()) {
            if (index >= decoded.length) continue;
            const problem = findLockedEditProblem(item, decoded[index], `${path}[${index}]`);
            if (problem) return problem;
        }
        return undefined;
    }
    const originalRecord = getRecord(shownValue);
    const editedRecord = getRecord(decoded);
    if (!originalRecord || !editedRecord) return undefined;
    for (const [key, child] of Object.entries(originalRecord)) {
        if (!Object.hasOwn(editedRecord, key)) continue;
        const problem = findLockedEditProblem(child, editedRecord[key], path ? `${path}.${key}` : key);
        if (problem) return problem;
    }
    return undefined;
}

/** Same comparison as the workflow: a primitive the schema may coerce (`123` and `'123'`) is the same credential. */
function sameSecretValue(shown: unknown, edited: unknown): boolean {
    const a = decodeJsonText(shown);
    const b = decodeJsonText(edited);
    if ((a !== null && typeof a === 'object') || (b !== null && typeof b === 'object')) {
        return canonicalJson(a) === canonicalJson(b);
    }
    return String(a) === String(b);
}

/**
 * Credentials the edit adds or changes. A credential inside JSON text reaches the client unredacted (redaction works
 * on keys, not on string contents), so its value is compared here too: the workflow refuses a changed one, but only
 * after the new value has been sent.
 */
function findAddedSecret(original: unknown, edited: unknown, path: string): ToolApprovalEditProblem | undefined {
    const shown = decodeJsonText(original);
    const decoded = decodeJsonText(edited);
    if (Array.isArray(decoded)) {
        const originalItems = Array.isArray(shown) ? shown : [];
        for (const [index, item] of decoded.entries()) {
            const problem = findAddedSecret(originalItems[index], item, `${path}[${index}]`);
            if (problem) return problem;
        }
        return undefined;
    }
    const record = getRecord(decoded);
    if (!record) return undefined;
    const originalRecord = getRecord(shown);
    for (const [key, child] of Object.entries(record)) {
        const childPath = path ? `${path}.${key}` : key;
        if (SECRET_INPUT_KEY.test(key)) {
            if (!originalRecord || !Object.hasOwn(originalRecord, key)) {
                return { code: 'secret_added', path: childPath };
            }
            if (!sameSecretValue(originalRecord[key], child)) {
                return { code: 'secret_changed', path: childPath };
            }
            continue;
        }
        const problem = findAddedSecret(originalRecord?.[key], child, childPath);
        if (problem) return problem;
    }
    return undefined;
}

function findAddedPlaceholder(original: unknown, edited: unknown, path: string): string | undefined {
    if (typeof edited === 'string') {
        if (original === edited) return undefined;
        const decoded = decodeJsonText(edited);
        // An escaped placeholder (`\u005BREDACTED]`) only shows once the JSON text is decoded.
        if (decoded !== edited) return findAddedPlaceholder(decodeJsonText(original), decoded, path);
        return edited.includes(TOOL_APPROVAL_REDACTED_PLACEHOLDER) ? path || '$' : undefined;
    }
    // The prompt may show JSON text that the reviewer rewrote as an object or array.
    const shownValue = decodeJsonText(original);
    if (Array.isArray(edited)) {
        const originalItems = Array.isArray(shownValue) ? shownValue : [];
        for (const [index, item] of edited.entries()) {
            const found = findAddedPlaceholder(originalItems[index], item, `${path}[${index}]`);
            if (found) return found;
        }
        return undefined;
    }
    const record = getRecord(edited);
    if (!record) return undefined;
    const originalRecord = getRecord(shownValue);
    for (const [key, child] of Object.entries(record)) {
        const childPath = path ? `${path}.${key}` : key;
        if (
            key.includes(TOOL_APPROVAL_REDACTED_PLACEHOLDER) &&
            !(originalRecord && Object.hasOwn(originalRecord, key))
        ) {
            return childPath;
        }
        const found = findAddedPlaceholder(originalRecord?.[key], child, childPath);
        if (found) return found;
    }
    return undefined;
}

/**
 * Check an edit before sending it, so the reviewer sees the problem at once. The workflow checks again and is the
 * authority: it merges the secrets back and refuses anything that would let a placeholder reach the tool.
 */
export function validateToolApprovalEdit(
    config: ToolApprovalEditConfig,
    text: string,
): { input: Record<string, unknown> } | { problem: ToolApprovalEditProblem } {
    let parsed: unknown;
    try {
        parsed = JSON.parse(text);
    } catch {
        return { problem: { code: 'invalid_json' } };
    }
    const input = getRecord(parsed);
    if (!input) return { problem: { code: 'not_object' } };
    // Walk the original keys directly: tool arguments can contain literal dots and brackets in their names.
    const lockedProblem = findLockedEditProblem(config.input, input, '');
    if (lockedProblem) return { problem: lockedProblem };
    const secretProblem = findAddedSecret(config.input, input, '');
    if (secretProblem) return { problem: secretProblem };
    const added = findAddedPlaceholder(config.input, input, '');
    if (added) return { problem: { code: 'placeholder_added', path: added } };
    return { input };
}

function isToolApprovalOptionResponse(message: AgentMessage): boolean {
    if (message.type !== AgentMessageType.QUESTION) return false;
    const normalized = getAgentMessageText(message).trim().toLowerCase();
    return normalized === 'allow_once' || normalized === 'allow_for_run' || normalized === 'deny';
}

function isToolApprovalMetadataResponse(message: AgentMessage): boolean {
    if (message.type !== AgentMessageType.QUESTION) return false;
    const details = getRecord(message.details);
    const metadata = getRecord(details?.metadata);
    const toolApprovalResponse =
        getRecord(details?.tool_approval_response) ?? getRecord(metadata?.tool_approval_response);
    const decision = toolApprovalResponse?.decision;
    return (
        decision === 'deny_with_feedback' ||
        decision === TOOL_APPROVAL_EDIT_DECISION ||
        (typeof decision === 'string' && TOOL_APPROVAL_OPTION_DECISIONS.has(decision))
    );
}

function isToolApprovalResponse(message: AgentMessage): boolean {
    return isToolApprovalOptionResponse(message) || isToolApprovalMetadataResponse(message);
}

export function isRequestInputResolvedByToolApprovalEvent(
    message: AgentMessage,
    resolvedToolApprovalKeys: Set<string>,
): boolean {
    if (message.type !== AgentMessageType.REQUEST_INPUT) return false;
    return resolvedToolApprovalKeys.has(getRequestInputMessageKey(message));
}

export function getAnsweredToolApprovalRequestInputKeys(allMessages: AgentMessage[]): Set<string> {
    const messages = allMessages.filter((message) => !isUnsentMessage(message));
    const answered = new Set<string>();

    messages.forEach((message, index) => {
        if (!isToolApprovalRequestInput(message)) return;

        const workstreamId = getWorkstreamId(message);
        for (let nextIndex = index + 1; nextIndex < messages.length; nextIndex += 1) {
            const nextMessage = messages[nextIndex];
            if (getWorkstreamId(nextMessage) !== workstreamId) continue;
            if (nextMessage.type === AgentMessageType.REQUEST_INPUT) break;
            if (nextMessage.type === AgentMessageType.QUESTION) {
                if (isToolApprovalResponse(nextMessage)) {
                    answered.add(getRequestInputMessageKey(message));
                }
                break;
            }
        }
    });

    return answered;
}

export function isToolApprovalRequestInputHidden(
    message: AgentMessage,
    answeredToolApprovalRequestInputKeys: Set<string>,
    resolvedToolApprovalKeys: Set<string>,
): boolean {
    return (
        isToolApprovalRequestInput(message) &&
        (answeredToolApprovalRequestInputKeys.has(getRequestInputMessageKey(message)) ||
            isRequestInputResolvedByToolApprovalEvent(message, resolvedToolApprovalKeys))
    );
}

export function getHiddenToolApprovalAnswerKeys(
    allMessages: AgentMessage[],
    resolvedToolApprovalKeys?: Set<string>,
): Set<string> {
    const messages = allMessages.filter((message) => !isUnsentMessage(message));
    const hidden = new Set<string>();

    messages.forEach((message, index) => {
        if (
            !isToolApprovalRequestInput(message) ||
            (resolvedToolApprovalKeys && !isRequestInputResolvedByToolApprovalEvent(message, resolvedToolApprovalKeys))
        ) {
            return;
        }

        const workstreamId = getWorkstreamId(message);
        for (let nextIndex = index + 1; nextIndex < messages.length; nextIndex += 1) {
            const nextMessage = messages[nextIndex];
            if (getWorkstreamId(nextMessage) !== workstreamId) continue;
            if (nextMessage.type === AgentMessageType.REQUEST_INPUT) break;
            if (nextMessage.type === AgentMessageType.QUESTION) {
                if (isToolApprovalOptionResponse(nextMessage)) {
                    hidden.add(getRequestInputAnswerMessageKey(nextMessage));
                }
                break;
            }
        }
    });

    return hidden;
}

export function isToolApprovalAnswerHidden(message: AgentMessage, hiddenToolApprovalAnswerKeys: Set<string>): boolean {
    return (
        message.type === AgentMessageType.QUESTION &&
        hiddenToolApprovalAnswerKeys.has(getRequestInputAnswerMessageKey(message))
    );
}

export function isRequestInputAnswered(message: AgentMessage, answeredRequestInputKeys: Set<string>): boolean {
    return (
        message.type === AgentMessageType.REQUEST_INPUT &&
        answeredRequestInputKeys.has(getRequestInputMessageKey(message))
    );
}

/** The last prompt that waits for an answer, with choices to show or without. */
function findPendingRequestInput(
    messages: AgentMessage[],
    workstreamId: string,
    isCandidate: (message: AgentMessage) => boolean,
): AgentMessage | undefined {
    const answeredRequestInputKeys = getAnsweredRequestInputKeys(messages);
    const resolvedToolApprovalKeys = getResolvedToolApprovalKeys(messages);

    return messages.findLast(
        (message) =>
            message.type === AgentMessageType.REQUEST_INPUT &&
            isCandidate(message) &&
            getWorkstreamId(message) === workstreamId &&
            !isRequestInputAnswered(message, answeredRequestInputKeys) &&
            !isRequestInputResolvedByToolApprovalEvent(message, resolvedToolApprovalKeys),
    );
}

/** When the agent stops waiting for an answer to this prompt (ms since epoch), if it ever does. */
export function getRequestInputExpiry(message: AgentMessage): number | undefined {
    if (message.type !== AgentMessageType.REQUEST_INPUT) return undefined;
    const expiresAt = getRecord(message.details)?.expires_at;
    const time = typeof expiresAt === 'string' ? Date.parse(expiresAt) : Number.NaN;
    return Number.isNaN(time) ? undefined : time;
}

export function getPendingRequestInputMessage(
    messages: AgentMessage[],
    workstreamId = 'main',
    locallyAnsweredRequestInputKeys?: ReadonlySet<string>,
): RequestInputMessageWithUx | undefined {
    return findPendingRequestInput(
        messages,
        workstreamId,
        (message) =>
            hasRequestInputUx(message) && !locallyAnsweredRequestInputKeys?.has(getRequestInputMessageKey(message)),
    ) as RequestInputMessageWithUx | undefined;
}

/** When the prompt that waits for an answer was posted, if one does. */
export function getPendingPromptTimestamp(messages: AgentMessage[]): AgentMessage['timestamp'] | undefined {
    return findPendingRequestInput(messages, 'main', () => true)?.timestamp;
}
