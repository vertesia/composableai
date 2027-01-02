import {
    type AgentMessage,
    AgentMessageType,
    type AgentResourceReference,
    agentMessageIdentity,
    type BatchProgressDetails,
    getResourcesFromMessage,
    isRunBudgetUsageUpdate,
    type JSONSchema,
    type Plan,
} from '@vertesia/common';
import { Badge, Button, cn, VTooltip } from '@vertesia/ui/core';
import { i18nInstance, type LocaleFormat, NAMESPACE, useLocaleFormat, useUITranslation } from '@vertesia/ui/i18n';
import { useRouterContext } from '@vertesia/ui/router';
import { MarkdownRenderer, type MarkdownRendererProps } from '@vertesia/ui/widgets';
import {
    AlertTriangle,
    ArrowLeft,
    Bot,
    Brain,
    CheckCircle,
    ChevronDown,
    ChevronRight,
    CopyIcon,
    FileText,
    Pencil,
    Search,
    Terminal,
    Wrench,
} from 'lucide-react';
import React, { Component, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AcknowledgeOnRender } from '../../../notifications/NotificationAcknowledgement.js';
import { AgentRunFeedback, agentMessageFeedbackId, isAgentMessageRatable } from '../AgentRunFeedback';
import { AnimatedThinkingDots, PulsatingCircle } from '../AnimatedThinkingDots';
import { AskUserWidget, isAskUserOptions } from '../AskUserWidget';
import { DocumentEditingActionCard, parseMarkdownEditingAction } from '../DocumentEditingActionCard.js';
import { PendingPromptContext, useIsProposalPaused } from '../proposalContext';
import { requestInputFormFor } from '../RequestInputForm';
import { isUnsentMessage } from '../runFailure.js';
import { toolApprovalArgumentsFor } from '../ToolApprovalArguments';
import { toolApprovalEditActionFor } from '../ToolApprovalEditAction';
import { THINKING_MESSAGE_KEYS } from '../WaitingMessages';
import {
    formatWorkstreamName,
    getWorkstreamActivityDetails,
    getWorkstreamDisplayName,
    getWorkstreamLaunchDetails,
    getWorkstreamStatuses,
    getWorkstreamsByToolCall,
    type WorkstreamLaunchDetails,
} from '../workstreams.js';
import { createAgentMarkdownAnchor } from './AgentMarkdownAnchor';
import { AttachmentPreviewList, parseUserMessageAttachments } from './AttachmentPreview';
import { agentMarkdownStyles } from './agentMarkdownStyles.js';
import BatchProgressPanel, { type BatchProgressPanelClassNames } from './BatchProgressPanel';
import { withCitationChips } from './CitationChip';
import {
    AGENT_LINE_CLAMP_CLASS,
    AGENT_PROSE_CLASS as SUMMARY_PROSE_CLASS,
    AGENT_COLLAPSE_LINES as SUMMARY_THOUGHT_COLLAPSE_LINES,
    AGENT_COLLAPSE_THRESHOLD as SUMMARY_THOUGHT_COLLAPSE_THRESHOLD,
} from './CollapsibleAgentMarkdown.js';
import { answerCitationsOf, linkCitationMarkers } from './citationMarkers';
import { withoutRepeatedClosingEvents } from './closingEventRows.js';
import { LaunchedWorkstreamLink, LaunchedWorkstreamsContext } from './LaunchedWorkstreamLink.js';
import { getMessageDeliveryStatus, MessageDeliveryStatus } from './MessageDeliveryStatus';
import MessageItem, { type MessageItemClassNames, type MessageItemProps } from './MessageItem';
import { mergeToolCallDetails } from './mergeToolCallDetails';
import {
    findLatestAnswerMessage,
    getAgentMessageAcknowledgement,
    hasAgentRunEnded,
    isAcknowledgeableAgentMessage,
} from './notificationAcknowledgement.js';
import { ResourceChangeSummary } from './ResourceChangeSummary';
import { ResourceActivityLinkList } from './ResourceChip';
import {
    getAgentMessageText,
    getAnsweredRequestInputKeys,
    getAnsweredToolApprovalRequestInputKeys,
    getHiddenToolApprovalAnswerKeys,
    getPendingPromptTimestamp,
    getPendingRequestInputMessage,
    getRequestInputDisplayText,
    getRequestInputFields,
    getRequestInputMessageKey,
    getRequestInputUx,
    getResolvedToolApprovalKeys,
    getToolApprovalResponseMetadata,
    hasRequestInputUx,
    isRequestInputAnswered,
    isRequestInputResolvedByToolApprovalEvent,
    isToolApprovalAnswerHidden,
    isToolApprovalRequestInput,
    isToolApprovalRequestInputHidden,
    type RequestInputMessageWithUx,
    sendProposalResponse,
    sendRequestInputResponse,
} from './requestInputMessages';
import {
    interleaveTurnSummaries,
    isResourceSummaryReady,
    type ResourceSummaryRenderItem,
    segmentTurnResources,
} from './resourceSummary';
import StreamingMessage, { type StreamingMessageClassNames } from './StreamingMessage';
import {
    buildSummaryConversationItems,
    buildSummaryDisplayMessages,
    getSummaryActivityAnchorTimestamp,
    isInitialSummaryActivityFallback,
    isTransientThinkingMessage,
    isTransientWorkStatusMessage,
    shouldShowSummaryActivityFallback,
} from './SummaryConversation';
import { splitStreamingMarkdownBlocks } from './streamingMarkdownBlocks';
import { ThinkingBlock, ThinkingChoicesContext } from './ThinkingBlock';
import ToolCallGroup, { type ToolCallGroupClassNames } from './ToolCallGroup';
import { getListedToolDetails } from './toolDetailFields.js';
import {
    getToolNotRunLabel,
    getToolNotRunReason,
    isToolOutcomeUnknown,
    isToolRefused,
    type ToolNotRunReason,
} from './toolOutcome.js';
import {
    DONE_STATES,
    filterMessagesForActiveWorkstream,
    formatDuration,
    getReasoningStreamingId,
    getWorkstreamId,
    groupMessagesWithStreaming,
    isInProgress,
    isReasoningMessage,
    isStreamingDataVisibleInWorkstream,
    isToolActivityMessage,
    isToolPreambleMessage,
    isUserStoppedMessage,
    mergeConsecutiveToolGroups,
    type RenderableGroup,
    type StreamingData,
    shouldCollapseAdjacentRenderedMessage,
    type ToolExecutionStatus,
} from './utils';
import WorkstreamTabs, { extractWorkstreams, filterMessagesByWorkstream } from './WorkstreamTabs';

type Translate = ReturnType<typeof useUITranslation>['t'];

export type AgentConversationViewMode = 'stacked' | 'sliding';

export interface AgentInitialRequestTemplateContext {
    data: unknown;
    schema?: JSONSchema | null;
    title?: string;
}

export type AgentInitialRequestTemplate = (context: AgentInitialRequestTemplateContext) => React.ReactNode;

// Check if message is a batch progress message
const isBatchProgressMessage = (message: AgentMessage): message is AgentMessage & { details: BatchProgressDetails } => {
    return message.type === AgentMessageType.BATCH_PROGRESS && !!message.details?.batch_id;
};

function getTimestampMs(timestamp: number | string | undefined): number {
    if (timestamp === undefined || timestamp === null || timestamp === '') return Date.now();
    const value = typeof timestamp === 'number' ? timestamp : new Date(timestamp).getTime();
    return Number.isFinite(value) ? value : Date.now();
}

function getElapsedSeconds(timestamp: number | string | undefined): number {
    const elapsed = Date.now() - getTimestampMs(timestamp);
    return Math.max(0, Math.round(elapsed / 1000));
}

function getDurationSeconds(start: number | string | undefined, end: number | string | undefined): number {
    const elapsed = getTimestampMs(end) - getTimestampMs(start);
    return Math.max(0, Math.round(elapsed / 1000));
}

function parseTimestampMs(timestamp: number | string | undefined): number | undefined {
    if (timestamp === undefined || timestamp === null || timestamp === '') return undefined;
    const value = typeof timestamp === 'number' ? timestamp : new Date(timestamp).getTime();
    return Number.isFinite(value) ? value : undefined;
}

function formatToolDetailTimestamp(
    timestamp: number | string | undefined,
    formatTime: LocaleFormat['formatTime'],
): string | undefined {
    const value = parseTimestampMs(timestamp);
    if (value === undefined) return undefined;

    return formatTime(value, { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

function getReadableToolLabel(message: AgentMessage, t: Translate): string {
    const details = message.details as
        | {
              display_role?: string;
              tool?: string;
              tools?: Array<string | { name?: string; tool?: string }>;
          }
        | undefined;
    const rawTool = details?.tool || '';
    const relatedTools = Array.isArray(details?.tools)
        ? details.tools.map((tool) => (typeof tool === 'string' ? tool : tool.name || tool.tool || '')).filter(Boolean)
        : [];
    const toolNames = [rawTool, ...relatedTools].join(' ').toLowerCase();
    const tool = rawTool.toLowerCase();
    const text = typeof message.message === 'string' ? message.message.trim() : '';

    if (details?.display_role === 'tool_preamble') {
        if (toolNames.includes('search') || toolNames.includes('web') || toolNames.includes('fetch')) {
            return t('agent.toolActivity.preparingSearch');
        }
        return relatedTools.length > 0 ? t('agent.toolActivity.preparingTools') : t('agent.thinkingTitle');
    }

    if (tool.includes('search')) return t('agent.toolActivity.searching');
    if (tool.includes('fetch') || tool.includes('web')) return t('agent.toolActivity.searchingWeb');
    if (tool.includes('read') || tool.includes('document')) return t('agent.toolActivity.reading');
    if (tool.includes('edit') || tool.includes('write') || tool.includes('create'))
        return t('agent.toolActivity.editing');
    if (tool.includes('bash') || tool.includes('shell') || tool.includes('command')) {
        return t('agent.toolActivity.runningCommand');
    }
    if (text) return text;
    return t('agent.toolActivity.usingTool');
}

function isTransientThinkingWork(messages: AgentMessage[]): boolean {
    return messages.length > 0 && messages.every(isTransientWorkStatusMessage);
}

function getSummaryActivityLabel(isActive: boolean, t: Translate): string {
    return isActive ? t('agent.workLabel.active') : t('agent.workLabel.done');
}

function hasOpenUserTurn(messages: AgentMessage[]): boolean {
    const mainMessages = messages.filter((message) => getWorkstreamId(message) === 'main');
    const latestMessage = mainMessages[mainMessages.length - 1] ?? messages[messages.length - 1];
    return latestMessage?.type === AgentMessageType.QUESTION;
}

function hasLatestToolApprovalAllowTurn(messages: AgentMessage[], hiddenToolApprovalAnswerKeys: Set<string>): boolean {
    const mainMessages = messages.filter((message) => getWorkstreamId(message) === 'main');
    const latestMessage = mainMessages[mainMessages.length - 1] ?? messages[messages.length - 1];
    if (!latestMessage || !isToolApprovalAnswerHidden(latestMessage, hiddenToolApprovalAnswerKeys)) return false;

    const response = getToolApprovalResponse(latestMessage);
    return response === 'allow_once' || response === 'allow_for_run';
}

function getWriteArtifactCompletionPath(message: AgentMessage): string | undefined {
    if (message.type !== AgentMessageType.UPDATE) return undefined;
    const details = getDetailsRecord(message);
    if (details.tool !== undefined || details.activity_group_id !== undefined) return undefined;
    const path = typeof details.path === 'string' && details.path.trim() ? details.path.trim() : undefined;
    if (!path) return undefined;

    return getMessageText(message) === `Prepared and saved artifact to ${path}` ? path : undefined;
}

function findPreviousWriteArtifactToolMessage(messages: AgentMessage[], index: number): AgentMessage | undefined {
    const workstreamId = getWorkstreamId(messages[index]);

    for (let prevIndex = index - 1; prevIndex >= 0; prevIndex -= 1) {
        const previous = messages[prevIndex];
        if (getWorkstreamId(previous) !== workstreamId) continue;

        const details = getDetailsRecord(previous);
        if (details.tool === 'write_artifact' && typeof details.activity_group_id === 'string') return previous;

        if (previous.type === AgentMessageType.REQUEST_INPUT) continue;
        if (getToolApprovalResponse(previous)) continue;
        if (details.display_role === 'thinking') continue;

        if (typeof details.tool === 'string' && details.tool !== 'write_artifact') return undefined;
        if (
            previous.type === AgentMessageType.ANSWER ||
            previous.type === AgentMessageType.COMPLETE ||
            previous.type === AgentMessageType.IDLE ||
            previous.type === AgentMessageType.TERMINATED
        ) {
            return undefined;
        }
    }

    return undefined;
}

function attachWriteArtifactCompletionMessages(messages: AgentMessage[]): AgentMessage[] {
    return messages.map((message, index) => {
        const path = getWriteArtifactCompletionPath(message);
        if (!path) return message;

        const previousToolMessage = findPreviousWriteArtifactToolMessage(messages, index);
        const previousDetails = previousToolMessage ? getDetailsRecord(previousToolMessage) : undefined;
        if (!previousDetails) return message;

        const activityGroupId =
            typeof previousDetails.activity_group_id === 'string' ? previousDetails.activity_group_id : undefined;
        const toolRunId = typeof previousDetails.tool_run_id === 'string' ? previousDetails.tool_run_id : undefined;
        const toolUseId = typeof previousDetails.tool_use_id === 'string' ? previousDetails.tool_use_id : undefined;
        const toolIteration =
            typeof previousDetails.tool_iteration === 'number' ? previousDetails.tool_iteration : undefined;

        if (!activityGroupId) return message;

        return {
            ...message,
            details: {
                ...message.details,
                event_class: 'activity',
                tool: 'write_artifact',
                tool_run_id: toolRunId ?? 'write_artifact',
                tool_use_id: toolUseId ?? toolRunId ?? 'write_artifact',
                tool_iteration: toolIteration,
                tool_status: 'completed',
                tool_event: 'progress',
                activity_group_id: activityGroupId,
                output: getMessageText(message),
                path,
            },
        };
    });
}

function getMessageText(message: AgentMessage): string {
    if (!message.message) return '';
    if (typeof message.message === 'object') return JSON.stringify(message.message, null, 2);
    return String(message.message).trim();
}

interface SummaryMessageProps {
    message: AgentMessage;
    onSendMessage?: (message: string, metadata?: Record<string, unknown>) => void;
    onOpenArtifact?: (path: string) => void;
    onSelectWorkstream?: (workstreamId: string) => void;
    requestInputAnswered?: boolean;
    StoreLinkComponent?: React.ComponentType<{ href: string; documentId: string; children: React.ReactNode }>;
    CollectionLinkComponent?: React.ComponentType<{ href: string; collectionId: string; children: React.ReactNode }>;
    /** When set, answers carry a thumbs up / down rating control scoped to the message. */
    feedbackAgentRunId?: string;
}

function SummaryWorkstreamLaunchMessage({
    message,
    details,
    onSelectWorkstream,
}: {
    message: AgentMessage;
    details: WorkstreamLaunchDetails;
    onSelectWorkstream?: (workstreamId: string) => void;
}) {
    const { t } = useUITranslation();
    const workstreamName = getWorkstreamDisplayName(details.workstreamId, details.interaction);
    const interactionName = details.interaction ? formatWorkstreamName(details.interaction) : '';
    const secondaryName = interactionName && interactionName !== workstreamName ? interactionName : undefined;

    return (
        <div className="mx-auto w-full max-w-3xl px-1" data-workstream-id={details.workstreamId}>
            <button
                type="button"
                className={cn(
                    'group flex w-full items-start gap-3 border-b border-border/70 py-2 text-start text-sm text-muted',
                    'transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2',
                    'focus-visible:ring-focus focus-visible:ring-offset-2 focus-visible:ring-offset-background',
                )}
                onClick={() => onSelectWorkstream?.(details.workstreamId)}
            >
                <Bot className="mt-0.5 size-4 shrink-0 text-muted" aria-hidden="true" />
                <div className="min-w-0 flex-1">
                    <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                        <span className="font-medium text-muted">{t('agent.workstreams')}</span>
                        <span className="min-w-0 truncate text-foreground/85">{workstreamName}</span>
                    </div>
                    {secondaryName && <div className="mt-0.5 truncate text-xs text-muted">{secondaryName}</div>}
                    <span className="sr-only">{getMessageText(message)}</span>
                </div>
                {/* rtl-ok: chevron points and nudges toward inline-end in both directions. */}
                <ChevronRight className="mt-0.5 size-4 shrink-0 text-muted transition-transform group-hover:translate-x-0.5 rtl:rotate-180 rtl:group-hover:-translate-x-0.5" />
            </button>
        </div>
    );
}

const USER_BUBBLE_COLLAPSE_THRESHOLD = 520;
const STORE_LINK_MARKDOWN_RE =
    /\[[^\]]+\]\((?:\/store\/(?:objects|collections)\/|store:|document:|document:\/\/|collection:)[^)]+\)/;
function getReactNodeTextLength(node: React.ReactNode): number {
    if (node === null || node === undefined || typeof node === 'boolean') return 0;
    if (typeof node === 'string' || typeof node === 'number') return String(node).length;
    if (Array.isArray(node)) {
        return node.reduce((total, child) => total + getReactNodeTextLength(child), 0);
    }
    if (React.isValidElement(node)) {
        const props = node.props as { children?: React.ReactNode };
        return getReactNodeTextLength(props.children);
    }
    return 0;
}

function useLiveElapsedSeconds(timestamp?: number | string, enabled?: boolean): number {
    const [elapsed, setElapsed] = useState(() => getElapsedSeconds(timestamp));

    useEffect(() => {
        if (!enabled) {
            setElapsed(getElapsedSeconds(timestamp));
            return;
        }

        const updateElapsed = () => setElapsed(getElapsedSeconds(timestamp));
        updateElapsed();
        const intervalId = window.setInterval(updateElapsed, 1000);
        return () => window.clearInterval(intervalId);
    }, [enabled, timestamp]);

    return elapsed;
}

function useRotatingThinkingMessageIndex(enabled = true): number {
    const [thinkingMessageIndex, setThinkingMessageIndex] = useState(0);

    useEffect(() => {
        if (!enabled) return;

        const intervalId = window.setInterval(() => {
            setThinkingMessageIndex(() => Math.floor(Math.random() * THINKING_MESSAGE_KEYS.length));
        }, 4000);
        return () => window.clearInterval(intervalId);
    }, [enabled]);

    return thinkingMessageIndex;
}

function SummaryUserBubble({
    children,
    message,
    workstreamId,
    className,
    artifactRunId,
    onOpenArtifact,
    markdownComponents,
}: {
    children: React.ReactNode;
    message?: AgentMessage;
    workstreamId?: string;
    className?: string;
    artifactRunId?: string;
    onOpenArtifact?: (path: string) => void;
    markdownComponents?: MarkdownRendererProps['components'];
}) {
    const { t } = useUITranslation();
    const [isExpanded, setIsExpanded] = useState(false);
    const contentLength = useMemo(() => getReactNodeTextLength(children), [children]);
    const shouldCollapse = contentLength > USER_BUBBLE_COLLAPSE_THRESHOLD;
    const isPlainText = typeof children === 'string' || typeof children === 'number';
    const textContent = isPlainText ? String(children) : '';
    const shouldRenderMarkdown = typeof children === 'string' && STORE_LINK_MARKDOWN_RE.test(children);
    const deliveryStatus = message ? getMessageDeliveryStatus(message) : undefined;

    useEffect(() => {
        if (!shouldCollapse && isExpanded) {
            setIsExpanded(false);
        }
    }, [isExpanded, shouldCollapse]);

    return (
        <div className="mx-auto flex w-full max-w-3xl justify-end px-1">
            <div
                className={cn(
                    'max-w-[min(44rem,82%)] rounded-[1.35rem] bg-mixer-muted/35 px-4 py-2.5 compact:rounded-lg compact:px-3 compact:py-2',
                    'text-sm font-normal leading-6 compact:leading-5 text-foreground/90 bg-mixer-muted/35 shadow-sm',
                    'wrap-break-word [overflow-wrap:anywhere]',
                    className,
                )}
                data-workstream-id={workstreamId}
            >
                <div
                    className={cn(
                        isPlainText && !shouldRenderMarkdown && 'whitespace-pre-wrap',
                        shouldCollapse &&
                            !isExpanded &&
                            'max-h-72 overflow-hidden [mask-image:linear-gradient(to_bottom,black_76%,transparent_100%)]',
                    )}
                >
                    {shouldRenderMarkdown ? (
                        <MarkdownRenderer
                            artifactRunId={artifactRunId}
                            onArtifactOpen={onOpenArtifact}
                            components={markdownComponents}
                            className={cn(
                                'agent-markdown vprose prose max-w-none wrap-break-word text-sm leading-6 compact:leading-5 text-foreground/90',
                                'prose-p:my-0 prose-p:leading-6 prose-a:text-foreground prose-a:underline prose-a:decoration-muted prose-a:underline-offset-4',
                                '[&_p+_p]:mt-2 compact:[&_p]:leading-5',
                            )}
                        >
                            {textContent}
                        </MarkdownRenderer>
                    ) : (
                        children
                    )}
                </div>
                {shouldCollapse && (
                    <button
                        type="button"
                        aria-expanded={isExpanded}
                        className="mt-2 inline-flex items-center gap-1 text-sm font-medium text-muted transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        onClick={() => setIsExpanded((current) => !current)}
                    >
                        {isExpanded ? t('agent.showLess') : t('agent.showMore')}
                        <ChevronDown
                            className={cn('size-4 transition-transform', isExpanded && 'rotate-180')}
                            aria-hidden="true"
                        />
                    </button>
                )}
                {message && deliveryStatus ? (
                    <div className="mt-1.5 flex justify-end">
                        <MessageDeliveryStatus message={message} className="h-4 w-4" />
                    </div>
                ) : null}
            </div>
        </div>
    );
}

const SummaryMessage = React.memo(function SummaryMessage({
    message,
    onSendMessage,
    onOpenArtifact,
    onSelectWorkstream,
    requestInputAnswered = false,
    StoreLinkComponent,
    CollectionLinkComponent,
    feedbackAgentRunId,
}: SummaryMessageProps) {
    const { t } = useUITranslation();
    const { router } = useRouterContext();
    const isProposalPaused = useIsProposalPaused(message);
    const respondToProposal = useMemo(
        () =>
            onSendMessage && !isProposalPaused
                ? (response: string) => sendProposalResponse(onSendMessage, message, response)
                : undefined,
        [onSendMessage, isProposalPaused, message],
    );
    const content =
        message.type === AgentMessageType.REQUEST_INPUT
            ? getRequestInputDisplayText(message, t)
            : getMessageText(message);
    const workstreamLaunchDetails = getWorkstreamLaunchDetails(message) ?? getWorkstreamActivityDetails(message);
    const workstreamId = getWorkstreamId(message);
    const runId = (message as { workflow_run_id?: string }).workflow_run_id;
    const parsedQuestion = useMemo(
        () => (message.type === AgentMessageType.QUESTION ? parseUserMessageAttachments(content) : null),
        [content, message.type],
    );
    const editingAction = useMemo(
        () =>
            message.type === AgentMessageType.QUESTION
                ? parseMarkdownEditingAction(message.details?.editing_action)
                : undefined,
        [message.details, message.type],
    );

    // An answer's located citations (the citation finaliser attaches them to its details) become numbered chips.
    const answerCitations = answerCitationsOf(message);
    const displayContent = useMemo(
        () => (answerCitations && content ? linkCitationMarkers(content, answerCitations) : content),
        [answerCitations, content],
    );
    const markdownComponents = useMemo(
        () => ({
            a: withCitationChips(
                createAgentMarkdownAnchor({
                    StoreLinkComponent,
                    CollectionLinkComponent,
                    addStickyParams: (href: string) => router.getTopRouter().navigator.addStickyParams(href),
                }),
                answerCitations,
            ),
        }),
        [StoreLinkComponent, CollectionLinkComponent, router, answerCitations],
    );

    if (workstreamLaunchDetails) {
        return (
            <SummaryWorkstreamLaunchMessage
                message={message}
                details={workstreamLaunchDetails}
                onSelectWorkstream={onSelectWorkstream}
            />
        );
    }

    if (message.type === AgentMessageType.QUESTION) {
        const questionBody = parsedQuestion?.body ?? content;
        const attachments = parsedQuestion?.attachments ?? [];

        return (
            <>
                {attachments.length > 0 && (
                    <div className="mx-auto flex w-full max-w-3xl justify-end px-1">
                        <AttachmentPreviewList
                            items={attachments}
                            artifactRunId={runId}
                            onOpenArtifact={onOpenArtifact}
                            align="end"
                            variant="message"
                            StoreLinkComponent={StoreLinkComponent}
                            CollectionLinkComponent={CollectionLinkComponent}
                        />
                    </div>
                )}
                {questionBody && (
                    <SummaryUserBubble
                        message={message}
                        workstreamId={workstreamId}
                        artifactRunId={runId}
                        onOpenArtifact={onOpenArtifact}
                        markdownComponents={markdownComponents}
                        // Comments/edits are user actions: keep the user-message background and end
                        // alignment, just give the card a little more room for tables and diffs.
                        className={editingAction ? 'max-w-[min(44rem,90%)]' : undefined}
                    >
                        {editingAction ? <DocumentEditingActionCard action={editingAction} /> : questionBody}
                    </SummaryUserBubble>
                )}
            </>
        );
    }

    if (isReasoningMessage(message)) {
        return (
            <div className="mx-auto w-full max-w-3xl px-1" data-workstream-id={workstreamId}>
                <ThinkingBlock text={content} streamingId={getReasoningStreamingId(message)} artifactRunId={runId} />
            </div>
        );
    }

    if (hasRequestInputUx(message)) {
        const uxConfig = getRequestInputUx(message, t);
        const form = requestInputFormFor(
            message,
            onSendMessage &&
                ((text, response) => sendRequestInputResponse(onSendMessage, message, text, undefined, response)),
        );
        // Where nothing can be sent, a question that has a form shows its whole text, which lists the fields.
        const isReadOnlyForm = !form && !requestInputAnswered && getRequestInputFields(message) !== undefined;
        const hasSelectableOptions = isAskUserOptions(uxConfig.options) && uxConfig.options.length > 0;
        return (
            <div className="mx-auto w-full max-w-3xl px-1">
                <AskUserWidget
                    question={isReadOnlyForm ? getAgentMessageText(message) : content}
                    options={hasSelectableOptions ? uxConfig.options : undefined}
                    variant={uxConfig.variant}
                    multiSelect={uxConfig.multiSelect}
                    onSelect={(optionId) =>
                        sendRequestInputResponse(
                            onSendMessage,
                            message,
                            optionId,
                            getToolApprovalResponseMetadata(message, optionId),
                        )
                    }
                    onMultiSelect={(optionIds) =>
                        sendRequestInputResponse(onSendMessage, message, optionIds.join(', '))
                    }
                    allowFreeResponse={!isReadOnlyForm && (!hasSelectableOptions || !!uxConfig.free_response)}
                    placeholder={
                        uxConfig.free_response?.placeholder ?? (form ? t('agent.typeDifferentResponse') : undefined)
                    }
                    submitLabel={uxConfig.free_response?.submit_label}
                    onSubmit={(value) =>
                        sendRequestInputResponse(onSendMessage, message, value, uxConfig.free_response?.metadata)
                    }
                    body={form ?? toolApprovalArgumentsFor(message)}
                    extraActions={toolApprovalEditActionFor(
                        message,
                        onSendMessage
                            ? (text, metadata) => sendRequestInputResponse(onSendMessage, message, text, metadata)
                            : undefined,
                    )}
                    hideBorder
                    compact
                    answered={requestInputAnswered}
                />
            </div>
        );
    }

    const isError = message.type === AgentMessageType.ERROR || message.type === AgentMessageType.WARNING;

    return (
        <div className="group mx-auto w-full max-w-3xl px-1" data-workstream-id={workstreamId}>
            {isError && (
                <div className="mb-2 text-xs font-medium text-destructive">
                    {message.type === AgentMessageType.WARNING ? t('markdown.callout.warning') : t('agent.error')}
                </div>
            )}
            {content && (
                <div
                    className={cn(
                        SUMMARY_PROSE_CLASS,
                        isError && 'rounded-lg border border-destructive/20 bg-destructive/5 px-3 py-2',
                    )}
                    style={{ overflowWrap: 'anywhere' }}
                >
                    <MarkdownRenderer
                        artifactRunId={runId}
                        onArtifactOpen={onOpenArtifact}
                        onProposalSelect={respondToProposal}
                        onProposalSubmit={respondToProposal}
                        components={markdownComponents}
                    >
                        {displayContent}
                    </MarkdownRenderer>
                </div>
            )}
            {feedbackAgentRunId && isAgentMessageRatable(message) && (
                <AgentRunFeedback
                    agentRunId={feedbackAgentRunId}
                    messageId={agentMessageFeedbackId(message)}
                    tone="inline"
                    className="mt-1 -ms-1.5 print:hidden"
                />
            )}
        </div>
    );
});

function isRecordValue(value: unknown): value is Record<string, unknown> {
    return !!value && typeof value === 'object' && !Array.isArray(value);
}

function hasInitialRequestValue(value: unknown): boolean {
    if (value === null || value === undefined) return false;
    if (typeof value === 'string') return value.trim().length > 0;
    if (Array.isArray(value)) return value.length > 0;
    if (typeof value === 'object') return Object.keys(value as Record<string, unknown>).length > 0;
    return true;
}

function isRenderableNode(node: React.ReactNode): boolean {
    if (node === null || node === undefined || node === false) return false;
    if (typeof node === 'string') return node.trim().length > 0;
    return true;
}

function getSchemaProperties(schema: JSONSchema | null | undefined): Record<string, JSONSchema> {
    if (!schema || !isRecordValue(schema)) return {};
    const properties = (schema as Record<string, unknown>).properties;
    if (!isRecordValue(properties)) return {};
    return properties as Record<string, JSONSchema>;
}

function getSchemaLabel(schema: JSONSchema | undefined, fallback: string): string {
    const title = schema && isRecordValue(schema) ? schema.title : undefined;
    if (typeof title === 'string' && title.trim()) return title;

    return fallback
        .replace(/[_-]+/g, ' ')
        .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
        .replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function stringifyRequestValue(value: unknown): string {
    if (typeof value === 'string') return value;
    if (typeof value === 'number' || typeof value === 'boolean') return String(value);
    try {
        return JSON.stringify(value, null, 2);
    } catch {
        return String(value);
    }
}

function renderRequestValue(value: unknown, t: Translate): React.ReactNode {
    if (value === null || value === undefined || value === '') {
        return <span className="text-muted">{t('agent.notProvided')}</span>;
    }
    if (typeof value === 'boolean') return value ? t('agent.yes') : t('agent.no');
    if (typeof value === 'number') return String(value);
    if (typeof value === 'string') return <span className="whitespace-pre-wrap">{value}</span>;
    if (Array.isArray(value) && value.every((item) => typeof item !== 'object' || item === null)) {
        return value.map((item) => stringifyRequestValue(item)).join(', ');
    }

    return (
        <pre className="max-h-40 overflow-auto whitespace-pre-wrap rounded-md bg-background/55 px-2 py-1.5 font-mono text-[12px] leading-relaxed text-foreground/80">
            {stringifyRequestValue(value)}
        </pre>
    );
}

function renderDefaultInitialRequest(
    data: unknown,
    schema: JSONSchema | null | undefined,
    title: string | undefined,
    t: Translate,
): React.ReactNode {
    if (!hasInitialRequestValue(data)) return null;
    if (!isRecordValue(data)) return renderRequestValue(data, t);

    const properties = getSchemaProperties(schema);
    const fieldKeys = [...Object.keys(properties), ...Object.keys(data).filter((key) => !(key in properties))];
    const fields = fieldKeys
        .map((key) => ({
            key,
            label: getSchemaLabel(properties[key], key),
            value: data[key],
        }))
        .filter((field) => hasInitialRequestValue(field.value));

    if (fields.length === 0) return null;

    return (
        <div className="space-y-2 text-start">
            {title ? <div className="text-xs font-medium uppercase tracking-normal text-muted">{title}</div> : null}
            <dl className="space-y-2">
                {fields.map((field) => (
                    <div key={field.key} className="grid gap-1 sm:grid-cols-[minmax(7rem,32%)_1fr] sm:gap-3">
                        <dt className="text-xs font-medium text-muted">{field.label}</dt>
                        <dd className="min-w-0 wrap-break-word text-sm text-foreground">
                            {renderRequestValue(field.value, t)}
                        </dd>
                    </div>
                ))}
            </dl>
        </div>
    );
}

interface InitialRequestMessageProps {
    data?: unknown;
    schema?: JSONSchema | null;
    title?: string;
    template?: AgentInitialRequestTemplate;
    prependFriendlyMessage?: string;
    timestamp?: number | string;
    isSummaryView: boolean;
    messageItemClassNames?: MessageItemClassNames;
    messageStyleOverrides?: MessageItemProps['messageStyleOverrides'];
    StoreLinkComponent?: React.ComponentType<{ href: string; documentId: string; children: React.ReactNode }>;
    CollectionLinkComponent?: React.ComponentType<{ href: string; collectionId: string; children: React.ReactNode }>;
}

function InitialRequestMessage({
    data,
    schema,
    title,
    template,
    prependFriendlyMessage,
    timestamp,
    isSummaryView,
    messageItemClassNames,
    messageStyleOverrides,
    StoreLinkComponent,
    CollectionLinkComponent,
}: InitialRequestMessageProps) {
    const { t } = useUITranslation();
    const plainText = prependFriendlyMessage?.trim() || (typeof data === 'string' ? data.trim() : '');
    const templateContent = template?.({
        data: data ?? prependFriendlyMessage,
        schema,
        title,
    });

    if (!isRenderableNode(templateContent) && plainText) {
        const message = {
            type: AgentMessageType.QUESTION,
            message: plainText,
            timestamp: getTimestampMs(timestamp),
            workflow_run_id: '',
            workstream_id: 'main',
        };

        return isSummaryView ? (
            <SummaryMessage
                message={message}
                StoreLinkComponent={StoreLinkComponent}
                CollectionLinkComponent={CollectionLinkComponent}
            />
        ) : (
            <MessageItem {...messageItemClassNames} messageStyleOverrides={messageStyleOverrides} message={message} />
        );
    }

    const content = isRenderableNode(templateContent)
        ? templateContent
        : renderDefaultInitialRequest(data, schema, title, t);
    if (!isRenderableNode(content)) return null;

    return <SummaryUserBubble className="py-3">{content}</SummaryUserBubble>;
}

function InitialRequestWaitingCard({
    label,
    timestamp,
    className,
}: {
    label: string;
    timestamp?: number | string;
    className?: string;
}) {
    const { t } = useUITranslation();
    const thinkingMessageIndex = useRotatingThinkingMessageIndex();
    const elapsed = useLiveElapsedSeconds(timestamp, true);

    return (
        <div className={cn('mx-auto w-full max-w-3xl px-1', className)}>
            <div className="border-b border-border/70 pb-4 text-sm text-muted">
                <div className="flex items-center gap-3">
                    <PulsatingCircle size="sm" color="blue" />
                    <div className="min-w-0">
                        <div>
                            <span className="font-medium">{label}</span>
                            <span className="ms-2 text-muted">
                                {t('agent.runningForDuration', { duration: formatDuration(elapsed, t) })}
                            </span>
                        </div>
                        <div className="mt-1 truncate text-muted">{t(THINKING_MESSAGE_KEYS[thinkingMessageIndex])}</div>
                    </div>
                </div>
                <div className="mt-3 ps-6">
                    <AnimatedThinkingDots color="blue" />
                </div>
            </div>
        </div>
    );
}

type SummaryToolDetailKind = 'search' | 'read' | 'edit' | 'command' | 'skill' | 'discover' | 'think' | 'tool';

type SummaryToolDetailSectionKind = 'query' | 'input' | 'output' | 'files' | 'error' | 'details';

const TOOL_SECTION_LABEL_KEYS: Record<SummaryToolDetailSectionKind, string> = {
    query: 'store.query',
    input: 'agent.toolDetail.input',
    output: 'agent.toolDetail.output',
    files: 'agent.toolDetail.files',
    error: 'agent.error',
    details: 'agent.details',
};

interface SummaryToolDetailSection {
    key: string;
    kind: SummaryToolDetailSectionKind;
    value: unknown;
    tone?: 'default' | 'error';
    /** The arguments of a call as the project shows them. The server bounds them, and says so when it shortened them. */
    isShownInput?: boolean;
}

interface SummaryToolDetailItem {
    key: string;
    kind: SummaryToolDetailKind;
    title: string;
    isPreamble?: boolean;
    isReasoning?: boolean;
    streamingId?: string;
    command?: string;
    text?: string;
    toolName?: string;
    toolUseId?: string;
    startedAt?: number | string;
    finishedAt?: number | string;
    status?: ToolExecutionStatus;
    notRunReason?: ToolNotRunReason;
    /** The agent stopped waiting for the approval of a call, which then ran. */
    approvalReleased: boolean;
    outcomeUnknown: boolean;
    inputTruncated: boolean;
    resources: AgentResourceReference[];
    workflowRunId?: string;
    sections: SummaryToolDetailSection[];
}

const SUMMARY_TOOL_STARTED_AT_DETAIL_KEY = '_summary_started_at';
const SUMMARY_TOOL_FINISHED_AT_DETAIL_KEY = '_summary_finished_at';
const SUMMARY_TOOL_INPUT_SHOWN_DETAIL_KEY = '_summary_input_shown';
const SYNTHETIC_TOOL_APPROVAL_EVENT_SOURCE = 'synthetic_tool_approval_decision';

/** Listed in the stacked view, but not in the details of the summary view, which shows them in its own way. */
const SUMMARY_UNLISTED_DETAIL_KEYS = new Set([
    'approval_decision',
    'cancellation_reason',
    'collection_id',
    'document_id',
    'object_id',
]);

function getDetailsRecord(message: AgentMessage): Record<string, unknown> {
    return isRecordValue(message.details) ? message.details : {};
}

function isDocumentPanelEventMessage(message: AgentMessage): boolean {
    if (message.type !== AgentMessageType.UPDATE) return false;
    const eventClass = getDetailsRecord(message).event_class;
    return eventClass === 'document_created' || eventClass === 'document_updated';
}

function humanizeIdentifier(value: string): string {
    return value
        .replace(/[_-]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function getToolNames(details: Record<string, unknown>): string[] {
    const names: string[] = [];
    if (typeof details.tool === 'string' && details.tool.trim()) names.push(details.tool.trim());
    if (Array.isArray(details.tools)) {
        for (const tool of details.tools) {
            if (typeof tool === 'string' && tool.trim()) {
                names.push(tool.trim());
            } else if (isRecordValue(tool)) {
                const name = typeof tool.name === 'string' ? tool.name : tool.tool;
                if (typeof name === 'string' && name.trim()) names.push(name.trim());
            }
        }
    }
    return names;
}

function getUniqueToolName(details: Record<string, unknown>): string | undefined {
    const names = Array.from(new Set(getToolNames(details)));
    return names.length > 0 ? names.join(', ') : undefined;
}

function getTimestampDetail(value: unknown): number | string | undefined {
    return typeof value === 'number' || typeof value === 'string' ? value : undefined;
}

const TOOL_TARGET_KEYS = [
    'query',
    'path',
    'file',
    'file_name',
    'fileName',
    'filename',
    'name',
    'title',
    'artifact',
    'artifact_path',
    'url',
    'command',
];

function getToolTargetEntry(details: Record<string, unknown>): { key: string; value: string } | undefined {
    for (const key of TOOL_TARGET_KEYS) {
        const value = details[key];
        if (typeof value === 'string' && value.trim()) return { key, value: value.trim() };
        if (typeof value === 'number' || typeof value === 'boolean') return { key, value: String(value) };
    }
    return undefined;
}

function getToolDetailKind(message: AgentMessage): SummaryToolDetailKind {
    const details = getDetailsRecord(message);
    const toolNames = getToolNames(details).join(' ').toLowerCase();
    const concreteTool = typeof details.tool === 'string' ? details.tool.toLowerCase() : '';
    const classifierText = concreteTool || toolNames;

    if (isToolPreambleMessage(message)) return 'think';
    if (concreteTool.startsWith('learn_') || toolNames.includes('learn_')) return 'skill';
    if (concreteTool === 'discover_tools') return 'discover';
    if (message.type === AgentMessageType.THOUGHT && !concreteTool) return 'think';

    if (classifierText.includes('search') || classifierText.includes('web') || classifierText.includes('fetch'))
        return 'search';
    if (classifierText.includes('read') || classifierText.includes('document') || classifierText.includes('file'))
        return 'read';
    if (
        classifierText.includes('edit') ||
        classifierText.includes('write') ||
        classifierText.includes('patch') ||
        classifierText.includes('create')
    )
        return 'edit';
    if (
        classifierText.includes('bash') ||
        classifierText.includes('shell') ||
        classifierText.includes('command') ||
        classifierText.includes('terminal')
    )
        return 'command';
    if (message.type === AgentMessageType.THOUGHT && toolNames.length === 0) return 'think';
    return 'tool';
}

function getToolTarget(details: Record<string, unknown>): string | undefined {
    const directTarget = getToolTargetEntry(details);
    if (directTarget) return directTarget.value;

    const files = details.files ?? details.outputFiles;
    if (Array.isArray(files) && files.length > 0) {
        return files.map((file) => stringifyRequestValue(file)).join(', ');
    }

    return undefined;
}

function getToolApprovalRecord(message: AgentMessage): Record<string, unknown> | undefined {
    const details = getDetailsRecord(message);
    const toolApproval = details.tool_approval;
    return isRecordValue(toolApproval) ? toolApproval : undefined;
}

function getApprovalKeyFromToolApproval(toolApproval: Record<string, unknown> | undefined): string | undefined {
    const approvalKey = toolApproval?.approval_key;
    return typeof approvalKey === 'string' && approvalKey.trim() ? approvalKey.trim() : undefined;
}

function getToolApprovalResponse(message: AgentMessage): 'allow_once' | 'allow_for_run' | 'deny' | undefined {
    if (message.type !== AgentMessageType.QUESTION) return undefined;
    const normalized = getMessageText(message).trim().toLowerCase();
    if (normalized === 'allow_once' || normalized === 'allow_for_run' || normalized === 'deny') return normalized;
    return undefined;
}

function getToolApprovalDisplayName(toolApproval: Record<string, unknown>): string | undefined {
    const title = toolApproval.tool_title;
    if (typeof title === 'string' && title.trim()) return title.trim();
    const name = toolApproval.tool_name;
    if (typeof name === 'string' && name.trim()) return humanizeIdentifier(name.trim());
    return undefined;
}

function buildSyntheticToolApprovalDecisionMessages(
    messages: AgentMessage[],
    resolvedToolApprovalKeys: Set<string>,
    t: Translate,
): AgentMessage[] {
    const syntheticMessages: AgentMessage[] = [];

    messages.forEach((message, index) => {
        if (message.type !== AgentMessageType.REQUEST_INPUT) return;

        const toolApproval = getToolApprovalRecord(message);
        const approvalKey = getApprovalKeyFromToolApproval(toolApproval);
        if (
            !toolApproval ||
            !approvalKey ||
            isRequestInputResolvedByToolApprovalEvent(message, resolvedToolApprovalKeys)
        ) {
            return;
        }

        const workstreamId = getWorkstreamId(message);
        let responseMessage: AgentMessage | undefined;
        for (let nextIndex = index + 1; nextIndex < messages.length; nextIndex += 1) {
            const nextMessage = messages[nextIndex];
            if (getWorkstreamId(nextMessage) !== workstreamId || isUnsentMessage(nextMessage)) continue;
            if (nextMessage.type === AgentMessageType.REQUEST_INPUT) break;
            if (nextMessage.type === AgentMessageType.QUESTION) {
                responseMessage = nextMessage;
                break;
            }
        }

        if (!responseMessage || getToolApprovalResponse(responseMessage) !== 'deny') return;

        const toolName =
            typeof toolApproval.tool_name === 'string' && toolApproval.tool_name.trim()
                ? toolApproval.tool_name.trim()
                : 'tool_action';
        const toolLabel = getToolApprovalDisplayName(toolApproval);
        const target = typeof toolApproval.target === 'string' && toolApproval.target.trim() ? toolApproval.target : '';
        const approvalRequest = {
            tool_name: toolName,
            tool_title: toolApproval.tool_title,
            action_summary: toolApproval.action_summary,
            target: toolApproval.target,
            approval_key: approvalKey,
        };

        syntheticMessages.push({
            timestamp: responseMessage.timestamp ?? message.timestamp,
            workflow_run_id: responseMessage.workflow_run_id || message.workflow_run_id,
            type: AgentMessageType.THOUGHT,
            message: toolLabel ? t('agent.toolDeclined', { tool: toolLabel }) : t('agent.toolDeclinedUnnamed'),
            workstream_id: workstreamId,
            details: {
                event_class: 'activity',
                tool: toolName,
                tool_run_id: `approval:${approvalKey}`,
                tool_use_id: `approval:${approvalKey}`,
                tool_status: 'error',
                tool_event: 'failed',
                activity_group_id: `approval:${approvalKey}`,
                approval_decision: 'denied',
                approval_request: approvalRequest,
                input: toolApproval.input,
                target,
                observation: t('agent.toolDeclinedObservation'),
                source: SYNTHETIC_TOOL_APPROVAL_EVENT_SOURCE,
            },
        });
    });

    if (syntheticMessages.length === 0) return messages;
    return [...messages, ...syntheticMessages].sort(
        (a, b) => getTimestampMs(a.timestamp) - getTimestampMs(b.timestamp),
    );
}

function compactInlineText(value: string, maxLength = 160): string {
    const normalized = value.replace(/\s+/g, ' ').trim();
    return normalized.length > maxLength ? `${normalized.slice(0, maxLength - 1)}...` : normalized;
}

const MESSAGE_RENDER_ID_DETAIL_KEYS = [
    'batch_id',
    'activity_group_id',
    'activity_id',
    'tool_run_id',
    'tool_use_id',
    'streaming_id',
    'chunk_index',
    'tool_iteration',
    'tool_event',
];

function getStableDetailIdentity(details: Record<string, unknown>): string | undefined {
    for (const key of MESSAGE_RENDER_ID_DETAIL_KEYS) {
        const value = details[key];
        if (typeof value === 'string' && value.trim()) return `${key}:${value.trim()}`;
        if (typeof value === 'number' || typeof value === 'boolean') return `${key}:${value}`;
    }
    return undefined;
}

function getAgentMessageRenderKey(message: AgentMessage, prefix = 'message'): string {
    // The identity the stream de-duplicates by: every message it delivers once has a row of its own, even against
    // another of the same millisecond.
    const identity = agentMessageIdentity(message);
    if (identity !== undefined) return [prefix, message.workflow_run_id, identity].join(':');
    const details = getDetailsRecord(message);
    const detailIdentity = getStableDetailIdentity(details);
    // The whole text, not a display excerpt: two messages of one millisecond whose texts share a prefix stay apart.
    const contentIdentity = getMessageText(message);

    return [
        prefix,
        message.workstream_id || 'main',
        message.workflow_run_id,
        message.timestamp,
        message.type,
        detailIdentity,
        contentIdentity,
    ]
        .filter(Boolean)
        .join(':');
}

function getRenderableGroupKey(group: RenderableGroup): string {
    if (group.type === 'single') {
        return getAgentMessageRenderKey(group.message);
    }

    if (group.type === 'streaming') {
        return `streaming:${group.streamingId}:${group.startTimestamp}:${group.workstreamId || 'main'}`;
    }

    const firstMessage = group.messages[0];
    const lastMessage = group.messages[group.messages.length - 1];
    const firstKey = firstMessage ? getAgentMessageRenderKey(firstMessage, 'first') : group.firstTimestamp;
    const lastKey = lastMessage ? getAgentMessageRenderKey(lastMessage, 'last') : group.firstTimestamp;

    return ['group', group.toolRunId, group.firstTimestamp, firstKey, lastKey].filter(Boolean).join(':');
}

// Accepts the augmented render list (which may contain interleaved resource_summary items); those
// are skipped so the previous *group* timestamp is found regardless of inserted summaries.
function getPreviousRenderableGroupTimestamp(
    groups: Array<RenderableGroup | ResourceSummaryRenderItem>,
    index: number,
): number | string | undefined {
    for (let previousIndex = index - 1; previousIndex >= 0; previousIndex--) {
        const group = groups[previousIndex];
        if (group.type === 'single') return group.message.timestamp;
        if (group.type === 'tool_group') return group.firstTimestamp;
        if (group.type === 'streaming') return group.startTimestamp;
    }
    return undefined;
}

function formatToolSectionValue({ value, isShownInput }: SummaryToolDetailSection): string {
    const text = stringifyRequestValue(value).trim();
    if (isShownInput) return text;
    return text.length > 2400 ? `${text.slice(0, 2400)}\n...` : text;
}

function createToolSection(
    key: string,
    kind: SummaryToolDetailSectionKind,
    value: unknown,
    tone?: SummaryToolDetailSection['tone'],
): SummaryToolDetailSection | undefined {
    if (value === null || value === undefined || value === '') return undefined;
    if (Array.isArray(value) && value.length === 0) return undefined;
    if (isRecordValue(value) && Object.keys(value).length === 0) return undefined;
    return { key, kind, value, tone };
}

function getRemainingDetailFields(
    details: Record<string, unknown>,
    consumedKeys: Set<string>,
): Record<string, unknown> | undefined {
    const remaining = getListedToolDetails(details).filter(
        ([key]) => !SUMMARY_UNLISTED_DETAIL_KEYS.has(key) && !consumedKeys.has(key),
    );
    return remaining.length > 0 ? Object.fromEntries(remaining) : undefined;
}

function getToolDetailSections(message: AgentMessage): SummaryToolDetailSection[] {
    const details = getDetailsRecord(message);
    const consumedKeys = new Set<string>();
    const sections: SummaryToolDetailSection[] = [];
    const targetEntry = getToolTargetEntry(details);

    const addSection = (
        kind: SummaryToolDetailSectionKind,
        keys: string[],
        tone?: SummaryToolDetailSection['tone'],
    ) => {
        for (const key of keys) {
            const section = createToolSection(key, kind, details[key], tone);
            if (section) {
                consumedKeys.add(key);
                sections.push(section);
                return;
            }
        }
    };

    addSection('query', ['query']);
    addSection('input', ['input', 'params', 'arguments', 'args']);
    const inputSection = sections.find((section) => section.key === 'input');
    if (inputSection && details[SUMMARY_TOOL_INPUT_SHOWN_DETAIL_KEY]) inputSection.isShownInput = true;
    addSection(
        'output',
        ['output', 'stdout', 'result', 'results', 'content', 'result_summary', 'observation', 'display_message'],
        getToolNotRunReason(details) ? 'error' : undefined,
    );
    addSection('files', ['files', 'outputFiles']);
    addSection('error', ['error', 'stderr'], 'error');
    if (targetEntry) consumedKeys.add(targetEntry.key);

    const remainingDetails = getRemainingDetailFields(details, consumedKeys);
    // Shown arguments do not stand in for what the call did.
    if (sections.every((section) => section.isShownInput) && remainingDetails) {
        sections.push({ key: 'details', kind: 'details', value: remainingDetails });
    }

    return sections;
}

function buildSummaryToolDetailItem(
    message: AgentMessage,
    index: number,
    t: Translate,
): SummaryToolDetailItem | undefined {
    if (message.type === AgentMessageType.REQUEST_INPUT) return undefined;

    const text = getMessageText(message);
    const details = getDetailsRecord(message);
    const isPreamble = isToolPreambleMessage(message);
    const kind = getToolDetailKind(message);
    const toolNames = getToolNames(details);
    const target = getToolTarget(details);
    const command = typeof details.command === 'string' && details.command.trim() ? details.command.trim() : undefined;
    const fallbackTitle = toolNames[0] ? humanizeIdentifier(toolNames[0]) : getReadableToolLabel(message, t);
    const notRunReason = getToolNotRunReason(details);
    const approvalReleased = details.approval_decision === 'auto_approved';
    // The badge says it all, except for a call that was not allowed: the text says why.
    const isTextInBadge = approvalReleased || (notRunReason !== undefined && notRunReason !== 'not_allowed');
    const messageToHuman =
        typeof details.message_to_human === 'string' && details.message_to_human.trim()
            ? details.message_to_human.trim()
            : undefined;
    const title =
        kind === 'think'
            ? text || fallbackTitle
            : kind === 'command'
              ? compactInlineText(messageToHuman || (!isTextInBadge ? text : '') || command || fallbackTitle)
              : compactInlineText(messageToHuman || target || (!isTextInBadge ? text : '') || fallbackTitle);
    const normalizedText = text ? (kind === 'think' ? text : compactInlineText(text, 420)) : undefined;
    const shouldShowText = normalizedText && normalizedText !== title && !isTextInBadge;

    if (!title && !shouldShowText) return undefined;

    return {
        key: `${message.timestamp}-${details.activity_id || details.tool_run_id || index}`,
        kind,
        title,
        isPreamble,
        isReasoning: isReasoningMessage(message),
        streamingId: getReasoningStreamingId(message),
        command,
        text: shouldShowText ? normalizedText : undefined,
        toolName: getUniqueToolName(details),
        toolUseId: typeof details.tool_use_id === 'string' ? details.tool_use_id : undefined,
        startedAt: getTimestampDetail(details[SUMMARY_TOOL_STARTED_AT_DETAIL_KEY]) ?? message.timestamp,
        finishedAt: getTimestampDetail(details[SUMMARY_TOOL_FINISHED_AT_DETAIL_KEY]) ?? message.timestamp,
        status: details.tool_status as ToolExecutionStatus | undefined,
        notRunReason,
        approvalReleased,
        outcomeUnknown: isToolOutcomeUnknown(details),
        inputTruncated: details.input_truncated === true,
        resources: getResourcesFromMessage(message),
        workflowRunId: message.workflow_run_id,
        sections: getToolDetailSections(message),
    };
}

function isPlanToolMessage(message: AgentMessage): boolean {
    const details = getDetailsRecord(message);
    return details.tool === 'plan' || details.tool === 'update_plan';
}

function isPlanLifecycleMessage(message: AgentMessage): boolean {
    const details = getDetailsRecord(message);
    if (message.type === AgentMessageType.UPDATE && Array.isArray(details.updates)) return true;
    return message.type === AgentMessageType.PLAN && Array.isArray(details.plan);
}

function getActivityGroupIdentity(details: Record<string, unknown>): string | undefined {
    return typeof details.activity_group_id === 'string' && details.activity_group_id.trim()
        ? details.activity_group_id.trim()
        : undefined;
}

function getToolIdentity(details: Record<string, unknown>): string | undefined {
    if (typeof details.tool_use_id === 'string' && details.tool_use_id.trim()) return details.tool_use_id.trim();
    if (typeof details.tool_run_id === 'string' && details.tool_run_id.trim()) return details.tool_run_id.trim();
    if (typeof details.tool === 'string' && details.tool.trim()) return details.tool.trim();
    return undefined;
}

/** The activity groups that hold several calls: each one gets its own row. */
function getSplitActivityGroups(messages: AgentMessage[]): Set<string> {
    const toolIdentitiesByGroup = new Map<string, Set<string>>();

    for (const message of messages) {
        const details = getDetailsRecord(message);
        const activityGroupId = getActivityGroupIdentity(details);
        const toolIdentity = getToolIdentity(details);
        if (!activityGroupId || !toolIdentity) continue;

        // A call that was refused, or that sent no progress text, shows no start.
        if (typeof details.tool_event === 'string' || typeof details.approval_decision === 'string') {
            const identities = toolIdentitiesByGroup.get(activityGroupId) ?? new Set<string>();
            identities.add(toolIdentity);
            toolIdentitiesByGroup.set(activityGroupId, identities);
        }
    }

    return new Set(
        [...toolIdentitiesByGroup]
            .filter(([, identities]) => identities.size > 1)
            .map(([activityGroupId]) => activityGroupId),
    );
}

function getSummaryToolGroupId(details: Record<string, unknown>, splitActivityGroups: Set<string>): string | undefined {
    const activityGroupId = getActivityGroupIdentity(details);
    const toolIdentity = getToolIdentity(details);

    if (activityGroupId) {
        if (toolIdentity && splitActivityGroups.has(activityGroupId)) {
            return `activity:${activityGroupId}:tool:${toolIdentity}`;
        }
        return `activity:${activityGroupId}`;
    }

    if (typeof details.tool_use_id === 'string' && details.tool_use_id.trim()) {
        return `tool-use:${details.tool_use_id.trim()}`;
    }
    if (typeof details.tool_run_id === 'string' && details.tool_run_id.trim())
        return `run:${details.tool_run_id.trim()}`;
    return undefined;
}

function mergeSummaryToolMessages(messages: AgentMessage[]): AgentMessage[] {
    const byGroupId = new Map<string, { index: number; messages: AgentMessage[] }>();
    const ungrouped: Array<{ index: number; message: AgentMessage }> = [];
    let currentPlanGroupId: string | undefined;
    const splitActivityGroups = getSplitActivityGroups(messages);

    messages.forEach((message, index) => {
        const details = getDetailsRecord(message);
        if (isReasoningMessage(message)) {
            ungrouped.push({ index, message });
            return;
        }
        if (isToolPreambleMessage(message)) {
            ungrouped.push({ index, message });
            currentPlanGroupId = undefined;
            return;
        }

        const groupId = getSummaryToolGroupId(details, splitActivityGroups);
        const legacyPlanGroupId = !groupId && isPlanLifecycleMessage(message) ? currentPlanGroupId : undefined;
        const effectiveGroupId = groupId ?? legacyPlanGroupId;

        if (!effectiveGroupId) {
            ungrouped.push({ index, message });
            return;
        }

        const group = byGroupId.get(effectiveGroupId);
        if (group) {
            group.messages.push(message);
        } else {
            byGroupId.set(effectiveGroupId, { index, messages: [message] });
        }

        if (isPlanToolMessage(message)) {
            currentPlanGroupId = effectiveGroupId;
        } else if (message.type === AgentMessageType.PLAN) {
            currentPlanGroupId = undefined;
        }
    });

    const grouped = Array.from(byGroupId.values()).map(({ index, messages: runMessages }) => {
        const sortedMessages = [...runMessages].sort(
            (a, b) => getTimestampMs(a.timestamp) - getTimestampMs(b.timestamp),
        );
        const baseMessage = sortedMessages[sortedMessages.length - 1];
        const startMessage = sortedMessages.find((message) => getDetailsRecord(message).tool_event === 'started');
        const firstTextMessage = sortedMessages.find((message) => getMessageText(message));
        const latestApprovalDecisionMessage = sortedMessages.findLast((message) => {
            const details = getDetailsRecord(message);
            return typeof details.approval_decision === 'string' && Boolean(getMessageText(message));
        });
        const commandTextMessage = sortedMessages.findLast((message) => getMessageText(message).startsWith('$ '));
        const latestStatusMessage = sortedMessages.findLast(
            (message) =>
                (message.type === AgentMessageType.ERROR || message.type === AgentMessageType.WARNING) &&
                getMessageText(message),
        );
        const mergedDetails = mergeToolCallDetails(sortedMessages);
        if (latestStatusMessage && mergedDetails.error === undefined && mergedDetails.stderr === undefined) {
            mergedDetails.error = getMessageText(latestStatusMessage);
        }
        if (
            !latestStatusMessage &&
            sortedMessages.some(
                (message) => message.type === AgentMessageType.PLAN && Array.isArray(message.details?.plan),
            )
        ) {
            mergedDetails.tool_status = 'completed';
        }
        if (commandTextMessage && mergedDetails.command === undefined) {
            mergedDetails.command = getMessageText(commandTextMessage);
        }
        // An approval message (`approval_request`) carries its arguments whatever the project shows, and unbounded.
        mergedDetails[SUMMARY_TOOL_INPUT_SHOWN_DETAIL_KEY] = sortedMessages.some(
            ({ details }) =>
                details?.input !== undefined && details.input === mergedDetails.input && !details.approval_request,
        );
        mergedDetails[SUMMARY_TOOL_STARTED_AT_DETAIL_KEY] = sortedMessages[0]?.timestamp;
        mergedDetails[SUMMARY_TOOL_FINISHED_AT_DETAIL_KEY] = sortedMessages[sortedMessages.length - 1]?.timestamp;
        const messageToHuman =
            typeof startMessage?.details?.message_to_human === 'string' ? startMessage.details.message_to_human : '';

        return {
            index,
            message: {
                ...baseMessage,
                message:
                    latestApprovalDecisionMessage?.message ||
                    messageToHuman ||
                    (firstTextMessage ? firstTextMessage.message : baseMessage.message),
                details: mergedDetails,
            },
        };
    });

    return [...ungrouped, ...grouped].sort((a, b) => a.index - b.index).map(({ message }) => message);
}

function buildSummaryToolDetailItems(messages: AgentMessage[], t: Translate): SummaryToolDetailItem[] {
    const seen = new Set<string>();
    const items: SummaryToolDetailItem[] = [];

    mergeSummaryToolMessages(messages).forEach((message, index) => {
        const item = buildSummaryToolDetailItem(message, index, t);
        if (!item) return;
        // Each call that shows its arguments keeps its row: calls with the same title can have other arguments.
        const hasArguments = item.inputTruncated || item.sections.some((section) => section.isShownInput);
        const callId = hasArguments ? item.toolUseId : undefined;
        const signature = `${item.kind}:${item.isReasoning}:${item.title}:${item.text ?? ''}:${item.notRunReason ?? ''}:${item.outcomeUnknown}:${callId ?? ''}`;
        if (seen.has(signature)) return;
        seen.add(signature);
        items.push(item);
    });

    return items;
}

function ToolDetailIcon({ kind, status }: { kind: SummaryToolDetailKind; status?: ToolExecutionStatus }) {
    if (status === 'error' || status === 'warning') {
        return <AlertTriangle className="size-3.5" />;
    }

    switch (kind) {
        case 'search':
            return <Search className="size-3.5" />;
        case 'read':
            return <FileText className="size-3.5" />;
        case 'edit':
            return <Pencil className="size-3.5" />;
        case 'command':
            return <Terminal className="size-3.5" />;
        case 'skill':
            return <Brain className="size-3.5" />;
        case 'discover':
            return <Wrench className="size-3.5" />;
        case 'think':
            return <Brain className="size-3.5" />;
        default:
            return <Wrench className="size-3.5" />;
    }
}

interface ToolDetailMetadataEntry {
    label: string;
    value: string;
}

function getToolDetailMetadata(
    item: SummaryToolDetailItem,
    t: Translate,
    formatTime: LocaleFormat['formatTime'],
): ToolDetailMetadataEntry[] {
    const entries: ToolDetailMetadataEntry[] = [];
    const startedMs = parseTimestampMs(item.startedAt);
    const finishedMs = parseTimestampMs(item.finishedAt);
    const startedAt = formatToolDetailTimestamp(item.startedAt, formatTime);
    const finishedAt = formatToolDetailTimestamp(item.finishedAt, formatTime);

    if (item.toolName) {
        entries.push({ label: t('agent.toolKind.tool'), value: item.toolName });
    }

    if (startedAt && finishedAt && startedMs !== undefined && finishedMs !== undefined && startedMs !== finishedMs) {
        entries.push({ label: t('agent.toolDetail.started'), value: startedAt });
        entries.push({ label: t('agent.toolDetail.ended'), value: finishedAt });
        entries.push({
            label: t('agent.toolDetail.duration'),
            value: formatDuration(getDurationSeconds(item.startedAt, item.finishedAt), t),
        });
    } else if (startedAt || finishedAt) {
        entries.push({ label: t('agent.toolDetail.time'), value: startedAt ?? finishedAt ?? '' });
    }

    return entries;
}

function ToolDetailMetadata({ hasDetailContent, item }: { hasDetailContent: boolean; item: SummaryToolDetailItem }) {
    const { t } = useUITranslation();
    const { formatTime } = useLocaleFormat();
    const entries = getToolDetailMetadata(item, t, formatTime);
    if (entries.length === 0) return null;

    return (
        <dl
            className={cn(
                'flex flex-wrap gap-x-4 gap-y-1 text-xs',
                hasDetailContent && 'mb-3 border-b border-border/60 pb-2',
            )}
        >
            {entries.map((entry) => (
                <div key={entry.label} className="flex min-w-0 items-baseline gap-1.5">
                    <dt className="shrink-0 text-muted">{entry.label}</dt>
                    <dd className="min-w-0 wrap-break-word font-medium text-foreground/80">{entry.value}</dd>
                </div>
            ))}
        </dl>
    );
}

function ToolDetailSection({ section }: { section: SummaryToolDetailSection }) {
    const { t } = useUITranslation();
    const value = section.value;
    const isPrimitive = typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean';
    const isFileList = section.kind === 'files' && Array.isArray(value);
    const hideLabel = section.kind === 'output';

    if (isFileList) {
        const fileLabels = Array.from(new Set(value.map((file) => stringifyRequestValue(file))));

        return (
            <div className="mt-2 flex flex-wrap items-center gap-1.5">
                {fileLabels.map((fileLabel) => (
                    <span
                        key={fileLabel}
                        className="rounded-md bg-mixer-muted/15 px-1.5 py-0.5 font-mono text-[11px] text-muted"
                    >
                        {compactInlineText(fileLabel, 64)}
                    </span>
                ))}
            </div>
        );
    }

    const labelClassName = cn('text-xs font-medium', section.tone === 'error' ? 'text-destructive' : 'text-muted');
    const content =
        isPrimitive && !String(value).includes('\n') && String(value).length < 180 ? (
            <div
                className={cn(
                    'wrap-break-word text-xs',
                    section.tone === 'error' ? 'text-destructive' : 'text-foreground/75',
                )}
            >
                {String(value)}
            </div>
        ) : (
            <pre
                className={cn(
                    'max-h-52 overflow-auto whitespace-pre-wrap rounded-lg px-3 py-2 font-mono text-[11px] leading-relaxed',
                    section.tone === 'error'
                        ? 'bg-destructive/5 text-destructive'
                        : 'bg-mixer-muted/10 text-foreground/75',
                )}
            >
                {formatToolSectionValue(section)}
            </pre>
        );

    return (
        <div className="mt-2">
            {!hideLabel ? (
                <div className={cn('mb-1', labelClassName)}>{t(TOOL_SECTION_LABEL_KEYS[section.kind])}</div>
            ) : null}
            {content}
        </div>
    );
}

function getToolPanelTitle(kind: SummaryToolDetailKind, t: Translate): string {
    switch (kind) {
        case 'search':
            return t('agent.toolKind.search');
        case 'read':
            return t('agent.toolKind.read');
        case 'edit':
            return t('agent.toolKind.edit');
        case 'command':
            // i18n-ok: the name of the program
            return 'Shell';
        case 'skill':
            return t('agent.toolKind.skill');
        case 'think':
            return t('agent.toolKind.thought');
        default:
            return t('agent.toolKind.tool');
    }
}

function formatToolPrimaryText(item: SummaryToolDetailItem): string {
    if (item.kind !== 'command') return item.title;
    const command = item.command || item.title;
    return command.trim().startsWith('$') ? command : `$ ${command}`;
}

function formatToolDetailCopyText(
    item: SummaryToolDetailItem,
    t: Translate,
    formatTime: LocaleFormat['formatTime'],
): string {
    const parts = [getToolPanelTitle(item.kind, t), formatToolPrimaryText(item)];
    const metadata = getToolDetailMetadata(item, t, formatTime).map((entry) => `${entry.label}: ${entry.value}`);
    if (metadata.length > 0) parts.push(metadata.join('\n'));
    if (item.text) parts.push(item.text);
    if (item.resources.length > 0) {
        parts.push(
            `${t('agent.toolDetail.resources')}\n${item.resources
                .map((resource) => `${resource.label} (${resource.type}:${resource.id}) — ${resource.action}`)
                .join('\n')}`,
        );
    }

    for (const section of item.sections) {
        parts.push(`${t(TOOL_SECTION_LABEL_KEYS[section.kind])}\n${formatToolSectionValue(section)}`);
    }

    return parts.filter(Boolean).join('\n\n');
}

async function copyTextToClipboard(text: string): Promise<boolean> {
    try {
        if (navigator.clipboard?.writeText) {
            await navigator.clipboard.writeText(text);
            return true;
        }
    } catch {
        // Fall back to the older textarea path below.
    }

    if (typeof document === 'undefined') return false;

    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.insetInlineStart = '-9999px';
    textarea.style.top = '0';
    document.body.appendChild(textarea);

    try {
        textarea.focus();
        textarea.select();
        return document.execCommand('copy');
    } catch {
        return false;
    } finally {
        textarea.remove();
    }
}

function SummaryToolDetailPanel({ item }: { item: SummaryToolDetailItem }) {
    const { t } = useUITranslation();
    const { formatTime } = useLocaleFormat();
    const commandText = item.kind === 'command' && item.command ? formatToolPrimaryText(item) : undefined;
    const fallbackText = !commandText && item.sections.length === 0 ? item.text : undefined;
    const hasDetailContent = Boolean(commandText || fallbackText || item.sections.length);
    const copyText = formatToolDetailCopyText(item, t, formatTime);
    const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>('idle');
    const copyResetRef = useRef<number | undefined>(undefined);

    useEffect(() => {
        return () => {
            if (copyResetRef.current !== undefined) window.clearTimeout(copyResetRef.current);
        };
    }, []);

    const copyDetails = () => {
        void copyTextToClipboard(copyText).then((success) => {
            setCopyState(success ? 'copied' : 'failed');
            if (copyResetRef.current !== undefined) window.clearTimeout(copyResetRef.current);
            copyResetRef.current = window.setTimeout(() => setCopyState('idle'), 2000);
        });
    };

    return (
        <div className="relative mt-2 rounded-lg border border-border/70 bg-mixer-muted/10 p-3 shadow-sm">
            {hasDetailContent ? (
                <div className="absolute inset-e-2 top-2">
                    <button
                        type="button"
                        className={cn(
                            'inline-flex size-7 shrink-0 items-center justify-center rounded-md text-muted opacity-70 transition',
                            'hover:bg-mixer-muted/20 hover:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                            copyState === 'copied' && 'text-success opacity-100',
                            copyState === 'failed' && 'text-destructive opacity-100',
                        )}
                        onClick={copyDetails}
                        aria-label={t('agent.copyToolDetails')}
                        title={t('agent.copyToolDetails')}
                    >
                        {copyState === 'copied' ? <CheckCircle className="size-4" /> : <CopyIcon className="size-4" />}
                    </button>
                </div>
            ) : null}
            <div className={cn(hasDetailContent && 'pe-7')}>
                <ToolDetailMetadata item={item} hasDetailContent={hasDetailContent} />
                <LaunchedWorkstreamLink toolUseId={item.toolUseId} className={hasDetailContent ? 'mb-3' : 'mt-2'} />
                {commandText ? (
                    <pre className="mb-3 whitespace-pre-wrap wrap-break-word font-mono text-sm leading-6 text-foreground/85">
                        {commandText}
                    </pre>
                ) : null}
                {fallbackText ? (
                    <div className="mb-3 wrap-break-word text-sm leading-6 text-foreground/75">{fallbackText}</div>
                ) : null}
                {item.sections.length > 0 ? (
                    <div className="space-y-3">
                        {item.sections.map((section) => (
                            <ToolDetailSection key={section.key} section={section} />
                        ))}
                    </div>
                ) : null}
                {item.inputTruncated ? (
                    <div className="mt-2 text-xs text-muted">{t('agent.toolArgumentsShortened')}</div>
                ) : null}
            </div>
            {copyState === 'failed' && hasDetailContent ? (
                <div className="mt-3 text-xs text-destructive">{t('store.copyFailed')}</div>
            ) : null}
        </div>
    );
}

function SummaryToolTimelineItem({ item }: { item: SummaryToolDetailItem }) {
    const { t } = useUITranslation();
    const { formatTime } = useLocaleFormat();
    const isDecision = item.notRunReason !== undefined;
    const isAttention = !isDecision && (item.status === 'error' || item.status === 'warning');
    const hasMetadata = getToolDetailMetadata(item, t, formatTime).length > 0;
    const hasDetails = Boolean(item.command || item.text || item.sections.length || item.inputTruncated || hasMetadata);
    const hasResources = item.resources.length > 0;
    const [isExpanded, setIsExpanded] = useState(false);
    const iconStatus = isDecision ? undefined : item.status;
    const toggleDetailsLabel = isExpanded ? t('agent.hideDetails') : t('agent.showDetails');
    const detailsSubject = hasResources ? item.resources.map((resource) => resource.label).join(', ') : item.title;

    const icon = (
        <span
            className={cn(
                'flex size-5 items-center justify-center pt-0.5',
                isAttention ? 'text-attention' : 'text-muted',
            )}
        >
            <ToolDetailIcon kind={item.kind} status={iconStatus} />
        </span>
    );

    const chevron = (
        <ChevronDown
            className={cn('size-4 shrink-0 text-muted opacity-50 transition-transform', !isExpanded && '-rotate-90')}
            aria-hidden="true"
        />
    );

    let outcomeBadge: React.ReactNode = null;
    if (item.outcomeUnknown) {
        outcomeBadge = (
            <Badge variant="attention" className="ms-2 rounded-full">
                {t('agent.toolOutcome.unknown')}
            </Badge>
        );
    } else if (item.notRunReason) {
        outcomeBadge = (
            <Badge variant={isToolRefused(item.notRunReason) ? 'destructive' : 'default'} className="ms-2 rounded-full">
                {getToolNotRunLabel(item.notRunReason, t)}
            </Badge>
        );
    } else if (item.approvalReleased) {
        outcomeBadge = <Badge className="ms-2 rounded-full">{t('agent.toolOutcome.approvalReleased')}</Badge>;
    }

    return (
        <div className="min-w-0">
            {hasResources ? (
                <div className="grid w-full grid-cols-[1.5rem_1fr_auto] items-center gap-2 text-start">
                    {icon}
                    <ResourceActivityLinkList resources={item.resources} workflowRunId={item.workflowRunId} />
                    {hasDetails ? (
                        <VTooltip description={toggleDetailsLabel} asChild>
                            <Button
                                variant="ghost"
                                size="xs"
                                className="size-6 p-0 text-muted"
                                onClick={() => setIsExpanded((current) => !current)}
                                aria-expanded={isExpanded}
                                aria-label={`${toggleDetailsLabel}: ${detailsSubject}`}
                            >
                                {chevron}
                            </Button>
                        </VTooltip>
                    ) : null}
                </div>
            ) : (
                <button
                    type="button"
                    className={cn(
                        'grid w-full grid-cols-[1.5rem_1fr_auto] gap-2 text-start outline-none transition-colors',
                        'focus-visible:text-foreground focus-visible:underline focus-visible:underline-offset-4',
                        hasDetails ? 'cursor-pointer hover:text-foreground' : 'cursor-default',
                    )}
                    onClick={() => hasDetails && setIsExpanded((current) => !current)}
                    aria-expanded={hasDetails ? isExpanded : undefined}
                    disabled={!hasDetails}
                >
                    {icon}
                    <span className="min-w-0 text-sm text-muted">
                        <span className="wrap-break-word">{item.title}</span>
                        {outcomeBadge}
                    </span>
                    {hasDetails ? chevron : null}
                </button>
            )}
            {item.outcomeUnknown ? (
                <div className="ms-8 mt-1 text-xs text-attention">{t('agent.toolOutcome.unknownHelp')}</div>
            ) : null}
            {hasDetails && isExpanded ? (
                <div className="mt-1">
                    <SummaryToolDetailPanel item={item} />
                </div>
            ) : null}
        </div>
    );
}

function SummaryThoughtProseItem({
    item,
    artifactRunId,
    disableCollapse,
}: {
    item: SummaryToolDetailItem;
    artifactRunId?: string;
    disableCollapse?: boolean;
}) {
    const { t } = useUITranslation();
    const text = item.text ?? item.title;
    const normalizedText = text.trim();
    const [isExpanded, setIsExpanded] = useState(false);
    const explicitLineCount = normalizedText ? normalizedText.split(/\r?\n/).length : 0;
    const isLong =
        normalizedText.length > SUMMARY_THOUGHT_COLLAPSE_THRESHOLD ||
        explicitLineCount > SUMMARY_THOUGHT_COLLAPSE_LINES;
    const toggleLabel = isExpanded ? t('agent.showLess') : t('agent.showMore');

    return (
        <div className="min-w-0 py-1">
            <div
                data-testid="summary-thought-prose"
                className={cn(SUMMARY_PROSE_CLASS, isLong && !disableCollapse && !isExpanded && AGENT_LINE_CLAMP_CLASS)}
                style={{ overflowWrap: 'anywhere' }}
            >
                <MarkdownRenderer artifactRunId={artifactRunId}>{text}</MarkdownRenderer>
            </div>
            {isLong && !disableCollapse ? (
                <div className="mt-1.5 flex justify-end">
                    <button
                        type="button"
                        aria-expanded={isExpanded}
                        className={cn(
                            'inline-flex items-center gap-1 text-sm font-medium text-muted transition-colors',
                            '[text-decoration:none] hover:text-foreground hover:[text-decoration:none]',
                            'focus-visible:text-foreground focus-visible:[text-decoration:none]',
                            'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                        )}
                        onClick={() => setIsExpanded((current) => !current)}
                    >
                        {toggleLabel}
                        <ChevronDown
                            className={cn('size-4 transition-transform', isExpanded && 'rotate-180')}
                            aria-hidden="true"
                        />
                    </button>
                </div>
            ) : null}
        </div>
    );
}

function SummaryToolTimeline({
    items,
    artifactRunId,
    disablePreambleCollapse,
}: {
    items: SummaryToolDetailItem[];
    artifactRunId?: string;
    disablePreambleCollapse?: boolean;
}) {
    return (
        <div className="mt-3">
            <div className="space-y-3">
                {items.map((item) =>
                    item.isReasoning ? (
                        <ThinkingBlock
                            key={item.key}
                            text={item.title}
                            streamingId={item.streamingId}
                            artifactRunId={artifactRunId}
                        />
                    ) : item.isPreamble || item.kind === 'think' ? (
                        <SummaryThoughtProseItem
                            key={item.key}
                            item={item}
                            artifactRunId={artifactRunId}
                            disableCollapse={disablePreambleCollapse}
                        />
                    ) : (
                        <SummaryToolTimelineItem key={item.key} item={item} />
                    ),
                )}
            </div>
        </div>
    );
}

const EMPTY_AGENT_MESSAGES: AgentMessage[] = [];
const EMPTY_STRING_SET = new Set<string>();
const EMPTY_STREAMING_MAP = new Map<string, StreamingData>();

const SummaryStreamingMessage = React.memo(function SummaryStreamingMessage({
    text,
    reasoning,
    streamingId,
    isComplete,
    artifactRunId,
    workstreamId,
}: {
    text: string;
    reasoning?: string;
    streamingId: string;
    isComplete?: boolean;
    artifactRunId?: string;
    workstreamId?: string;
}) {
    const blocks = useMemo(() => splitStreamingMarkdownBlocks(text), [text]);
    return (
        <div className="mx-auto w-full max-w-3xl px-1" data-workstream-id={workstreamId}>
            {reasoning && (
                <ThinkingBlock
                    text={reasoning}
                    streamingId={streamingId}
                    isThinking={!text && !isComplete}
                    artifactRunId={artifactRunId}
                />
            )}
            {text && (
                <div className={cn(SUMMARY_PROSE_CLASS, reasoning && 'mt-3')} style={{ overflowWrap: 'anywhere' }}>
                    {blocks.map((block, index) => (
                        <MarkdownRenderer key={index} artifactRunId={artifactRunId}>
                            {block}
                        </MarkdownRenderer>
                    ))}
                </div>
            )}
        </div>
    );
});

const SummaryStoppedMessage = React.memo(function SummaryStoppedMessage({
    message,
    startTimestamp,
    endTimestamp,
    className,
}: {
    message: AgentMessage;
    startTimestamp?: number | string;
    endTimestamp?: number | string;
    className?: string;
}) {
    const { t } = useUITranslation();
    const duration = formatDuration(
        getDurationSeconds(startTimestamp ?? message.timestamp, endTimestamp ?? message.timestamp),
        t,
    );

    return (
        <div className={cn('mx-auto w-full max-w-3xl px-1', className)} data-testid="summary-stopped-message">
            <div className="flex items-center justify-end gap-2 text-sm font-medium text-muted">
                <span>{t('agent.youStoppedAfter', { duration })}</span>
                <MessageDeliveryStatus message={message} className="h-4 w-4" />
            </div>
            <div className="mt-5 border-b border-border/70" />
        </div>
    );
});

const SummaryActivityRow = React.memo(function SummaryActivityRow({
    label,
    timestamp,
    durationSeconds,
    showElapsed,
    details,
    emptyDetailsLabel,
    defaultExpanded = false,
    disablePreambleCollapse = false,
    className,
    artifactRunId,
    onSendMessage,
    answeredToolApprovalRequestInputKeys,
    resolvedToolApprovalKeys,
}: {
    label: string;
    status?: ToolExecutionStatus;
    timestamp?: number | string;
    durationSeconds?: number;
    showElapsed?: boolean;
    details?: AgentMessage[];
    emptyDetailsLabel?: string;
    defaultExpanded?: boolean;
    disablePreambleCollapse?: boolean;
    className?: string;
    artifactRunId?: string;
    onSendMessage?: (message: string, metadata?: Record<string, unknown>) => void;
    answeredToolApprovalRequestInputKeys?: Set<string>;
    resolvedToolApprovalKeys?: Set<string>;
}) {
    const { t } = useUITranslation();
    const [isExpanded, setIsExpanded] = useState(defaultExpanded);
    const isLiveElapsed = showElapsed && durationSeconds === undefined;
    const liveElapsed = useLiveElapsedSeconds(timestamp, isLiveElapsed);
    const elapsed = durationSeconds ?? liveElapsed;
    const shouldShowElapsed = showElapsed && timestamp !== undefined;
    const detailItems = useMemo(() => buildSummaryToolDetailItems(details ?? EMPTY_AGENT_MESSAGES, t), [details, t]);
    const requestInputMessages = useMemo(
        () =>
            (details ?? EMPTY_AGENT_MESSAGES).filter(
                (message): message is RequestInputMessageWithUx =>
                    hasRequestInputUx(message) &&
                    !isToolApprovalRequestInputHidden(
                        message,
                        answeredToolApprovalRequestInputKeys ?? EMPTY_STRING_SET,
                        resolvedToolApprovalKeys ?? EMPTY_STRING_SET,
                    ),
            ),
        [answeredToolApprovalRequestInputKeys, details, resolvedToolApprovalKeys],
    );
    const canExpand = detailItems.length > 0 || requestInputMessages.length > 0 || Boolean(emptyDetailsLabel);

    return (
        <div className={cn('mx-auto w-full max-w-3xl px-1', className)}>
            <div className="border-b border-border/70 pb-3 text-sm text-muted">
                <button
                    type="button"
                    className={cn(
                        'inline-flex max-w-full items-center gap-2 text-start outline-none',
                        'focus-visible:text-foreground focus-visible:underline focus-visible:underline-offset-4',
                        canExpand ? 'cursor-pointer hover:text-foreground' : 'cursor-default',
                    )}
                    onClick={() => canExpand && setIsExpanded((current) => !current)}
                    aria-expanded={canExpand ? isExpanded : undefined}
                    disabled={!canExpand}
                >
                    <span className="min-w-0 truncate font-medium">{label}</span>
                    {shouldShowElapsed ? (
                        <span className="shrink-0 text-muted">
                            {isLiveElapsed
                                ? t('agent.runningForDuration', { duration: formatDuration(elapsed, t) })
                                : t('agent.ranForDuration', { duration: formatDuration(elapsed, t) })}
                        </span>
                    ) : null}
                    {canExpand ? (
                        isExpanded ? (
                            <ChevronDown className="size-4 shrink-0 opacity-50" />
                        ) : (
                            <ChevronRight className="size-4 shrink-0 opacity-50" />
                        )
                    ) : null}
                </button>
                {canExpand && isExpanded ? (
                    detailItems.length > 0 || requestInputMessages.length > 0 ? (
                        <>
                            {detailItems.length > 0 ? (
                                <SummaryToolTimeline
                                    items={detailItems}
                                    artifactRunId={artifactRunId}
                                    disablePreambleCollapse={disablePreambleCollapse}
                                />
                            ) : null}
                            {requestInputMessages.length > 0 ? (
                                <div className="mt-3 space-y-3">
                                    {requestInputMessages.map((message) => {
                                        const uxConfig = getRequestInputUx(message, t);
                                        const hasSelectableOptions =
                                            isAskUserOptions(uxConfig.options) && uxConfig.options.length > 0;
                                        return (
                                            <AskUserWidget
                                                key={getAgentMessageRenderKey(message, 'work-request-input')}
                                                question={getRequestInputDisplayText(message, t)}
                                                options={hasSelectableOptions ? uxConfig.options : undefined}
                                                variant={uxConfig.variant}
                                                multiSelect={uxConfig.multiSelect}
                                                onSelect={(optionId) =>
                                                    sendRequestInputResponse(
                                                        onSendMessage,
                                                        message,
                                                        optionId,
                                                        getToolApprovalResponseMetadata(message, optionId),
                                                    )
                                                }
                                                onMultiSelect={(optionIds) =>
                                                    sendRequestInputResponse(
                                                        onSendMessage,
                                                        message,
                                                        optionIds.join(', '),
                                                    )
                                                }
                                                allowFreeResponse={!hasSelectableOptions || !!uxConfig.free_response}
                                                placeholder={uxConfig.free_response?.placeholder}
                                                submitLabel={uxConfig.free_response?.submit_label}
                                                onSubmit={(value) =>
                                                    sendRequestInputResponse(
                                                        onSendMessage,
                                                        message,
                                                        value,
                                                        uxConfig.free_response?.metadata,
                                                    )
                                                }
                                                body={toolApprovalArgumentsFor(message)}
                                                extraActions={toolApprovalEditActionFor(
                                                    message,
                                                    onSendMessage
                                                        ? (text, metadata) =>
                                                              sendRequestInputResponse(
                                                                  onSendMessage,
                                                                  message,
                                                                  text,
                                                                  metadata,
                                                              )
                                                        : undefined,
                                                )}
                                                hideBorder
                                                compact
                                                className="my-0"
                                                cardClassName="bg-background/60 shadow-none"
                                            />
                                        );
                                    })}
                                </div>
                            ) : null}
                        </>
                    ) : (
                        <div className="mt-3 flex items-center gap-2 text-sm text-muted">
                            <Terminal className="size-4 opacity-70" aria-hidden="true" />
                            <span>{emptyDetailsLabel}</span>
                        </div>
                    )
                ) : null}
            </div>
        </div>
    );
});

/** Observes requests and answers for notification acknowledgement; other messages render unwrapped. */
function MaybeAcknowledge({
    message,
    getAcknowledgement,
    children,
}: {
    message: AgentMessage;
    getAcknowledgement: (message: AgentMessage) => ReturnType<typeof getAgentMessageAcknowledgement>;
    children: ReactNode;
}) {
    if (!isAcknowledgeableAgentMessage(message)) return <>{children}</>;
    return <AcknowledgeOnRender occurrence={getAcknowledgement(message)}>{children}</AcknowledgeOnRender>;
}

function TimelineEntry({ children, status }: { children: React.ReactNode; status?: ToolExecutionStatus | 'message' }) {
    const dotClass =
        status === 'error'
            ? 'bg-destructive'
            : status === 'warning'
              ? 'bg-attention'
              : status === 'completed'
                ? 'bg-success'
                : 'bg-muted';

    return (
        <div className="relative ps-7">
            <div className="absolute inset-s-2 top-0 bottom-0 w-px bg-border" />
            <div
                className={cn('absolute inset-s-[5px] top-4 size-2.5 rounded-full ring-4 ring-background', dotClass)}
            />
            {children}
        </div>
    );
}

// Error boundary to catch and isolate errors in individual message components
// Note: Markdown parsing errors are handled internally by MarkdownRenderer,
// so this mainly catches other component errors (e.g., artifact loading, charts)
class MessageErrorBoundary extends Component<{ children: ReactNode }, { hasError: boolean; error?: Error }> {
    constructor(props: { children: ReactNode }) {
        super(props);
        this.state = { hasError: false };
    }

    static getDerivedStateFromError(error: Error) {
        console.error('Message render error:', error);
        return { hasError: true, error };
    }

    componentDidUpdate(prevProps: { children: ReactNode }) {
        // Auto-reset error state when children change
        // This allows recovery from transient errors during streaming
        if (this.state.hasError && prevProps.children !== this.props.children) {
            this.setState({ hasError: false, error: undefined });
        }
    }

    render() {
        if (this.state.hasError) {
            const t = i18nInstance.getFixedT(null, NAMESPACE);
            return (
                <div className="border-s-4 border-s-destructive bg-destructive/10 px-4 py-2 my-2 rounded-e">
                    <p className="text-sm text-destructive font-medium">{t('agent.failedToRenderMessage')}</p>
                    <p className="text-xs text-muted mt-1 truncate">
                        {this.state.error?.message || t('agent.unknownError')}
                    </p>
                </div>
            );
        }
        return this.props.children;
    }
}

// Sort chronologically, drop document-panel events + hidden types, and dedupe adjacent
// identical messages. Shared by the rendered transcript and the workstream tab derivation.
function sortAndDedupeMessages(messages: AgentMessage[], hiddenMessageTypes?: AgentMessageType[]): AgentMessage[] {
    const filtered = messages.filter(
        (message) =>
            !isDocumentPanelEventMessage(message) &&
            !isRunBudgetUsageUpdate(message) &&
            !hiddenMessageTypes?.includes(message.type),
    );

    const sorted = [...filtered].sort((a, b) => {
        const timeA = typeof a.timestamp === 'number' ? a.timestamp : new Date(a.timestamp).getTime();
        const timeB = typeof b.timestamp === 'number' ? b.timestamp : new Date(b.timestamp).getTime();
        return timeA - timeB;
    });

    const deduped: AgentMessage[] = [];
    for (const msg of sorted) {
        const previous = deduped[deduped.length - 1];
        if (previous && shouldCollapseAdjacentRenderedMessage(previous, msg)) {
            continue;
        }

        if (previous && shouldDedupeAdjacentCompletedToolMessage(previous, msg)) {
            continue;
        }
        deduped.push(msg);
    }
    return deduped;
}

interface AllMessagesMixedProps {
    messages: AgentMessage[];
    /**
     * Full, workstream-unfiltered message set used to derive the workstream tab list, per-tab
     * counts, and completion status. Falls back to `messages` when omitted. The parent filters
     * `messages` down to the active workstream, so deriving the tab list from `messages` alone
     * makes the tabs collapse (and vanish once `main` is selected) as you navigate between them.
     */
    workstreamSourceMessages?: AgentMessage[];
    bottomRef: React.RefObject<HTMLDivElement>;
    viewMode?: 'stacked' | 'sliding';
    isCompleted?: boolean;
    /** The run itself ended, which its status can tell before, or without, a message. */
    isRunEnded?: boolean;
    /** The stored messages are still on their way, so a workstream missing from `messages` may still appear. */
    isHistoryLoading?: boolean;
    plan?: Plan;
    workstreamStatus?: Map<string, 'pending' | 'in_progress' | 'completed'>;
    showPlanPanel?: boolean;
    onTogglePlanPanel?: () => void;
    plans?: Array<{ plan: Plan; timestamp: number }>;
    activePlanIndex?: number;
    onChangePlan?: (index: number) => void;
    taskLabels?: Map<string, string>; // Maps task IDs to more descriptive labels
    streamingMessages?: Map<string, StreamingData>; // Real-time streaming chunks
    /** Callback when user sends a message (e.g., from proposal selection) */
    onSendMessage?: (message: string, metadata?: Record<string, unknown>) => void;
    /** Open a Markdown artifact in the surrounding agent panel. */
    onOpenArtifact?: (path: string) => void;
    /** Stable index for thinking messages (changes on 4s interval) */
    thinkingMessageIndex?: number;
    /** className overrides passed to every MessageItem */
    messageItemClassNames?: MessageItemClassNames;
    /** Sparse MESSAGE_STYLES overrides passed to every MessageItem */
    messageStyleOverrides?: MessageItemProps['messageStyleOverrides'];
    toolCallGroupClassNames?: ToolCallGroupClassNames;
    /** Hide ToolCallGroup in this view mode */
    hideToolCallsInViewMode?: AgentConversationViewMode[];
    streamingMessageClassNames?: StreamingMessageClassNames;
    batchProgressPanelClassNames?: BatchProgressPanelClassNames;
    /** Run ID used to resolve artifact references in streaming chart specs */
    artifactRunId?: string;
    /** Agent run to record answer ratings against. Omit to render answers without a rating control. */
    agentRunId?: string;
    /** Hide the workstream tabs entirely */
    hideWorkstreamTabs?: boolean;
    /** className override for the working indicator container */
    workingIndicatorClassName?: string;
    /** className override for the message list container (spacing/layout) */
    messageListClassName?: string;
    /** Custom component to render store/document links instead of default NavLink navigation */
    StoreLinkComponent?: React.ComponentType<{ href: string; documentId: string; children: React.ReactNode }>;
    /** Custom component to render store/collection links instead of default NavLink navigation */
    CollectionLinkComponent?: React.ComponentType<{ href: string; collectionId: string; children: React.ReactNode }>;
    /** Optional message to display as the first user message in the conversation.
     *  Purely visual/UI — not sent to temporal. Renders as a QUESTION MessageItem before real messages. */
    prependFriendlyMessage?: string;
    /** Optional structured request data to render as the first user entry in Summary/Details. */
    initialRequestData?: unknown;
    /** Optional schema used to turn structured request data into a readable first entry. */
    initialRequestSchema?: JSONSchema | null;
    /** Optional title for the structured request renderer. */
    initialRequestTitle?: string;
    /** Optional caller-provided renderer for agent-specific request shapes. */
    initialRequestTemplate?: AgentInitialRequestTemplate;
    /** Whether the synthetic initial request fallback should render when no persisted question is present. */
    showInitialRequest?: boolean;
    /** Message types to exclude from the conversation view */
    hiddenMessageTypes?: AgentMessageType[];
    /** Test/playback mode: keep the current scroll position while the rendered message slice changes. */
    disableAutoScroll?: boolean;
    /** Whether REQUEST_INPUT messages render their active controls in the transcript. */
    renderRequestInputControls?: boolean;
    /** Active workstream selected by the parent conversation shell. */
    activeWorkstream?: string;
    /** Called when the user selects a different workstream from the conversation. */
    onActiveWorkstreamChange?: (workstreamId: string) => void;
}

// PERFORMANCE: Throttle interval for auto-scroll (ms)
const SCROLL_THROTTLE_MS = 100; // Max 10 scrolls per second

function AllMessagesMixedComponent({
    messages,
    workstreamSourceMessages,
    bottomRef,
    viewMode = 'stacked',
    isCompleted = false,
    isRunEnded = false,
    isHistoryLoading = false,
    streamingMessages = EMPTY_STREAMING_MAP,
    onSendMessage,
    onOpenArtifact,
    messageItemClassNames,
    messageStyleOverrides,
    toolCallGroupClassNames,
    hideToolCallsInViewMode,
    streamingMessageClassNames,
    batchProgressPanelClassNames,
    artifactRunId,
    agentRunId,
    hideWorkstreamTabs,
    workingIndicatorClassName,
    messageListClassName,
    StoreLinkComponent,
    CollectionLinkComponent,
    prependFriendlyMessage,
    initialRequestData,
    initialRequestSchema,
    initialRequestTitle,
    initialRequestTemplate,
    showInitialRequest,
    hiddenMessageTypes,
    disableAutoScroll = false,
    renderRequestInputControls = true,
    activeWorkstream: controlledActiveWorkstream,
    onActiveWorkstreamChange,
}: AllMessagesMixedProps) {
    if (!artifactRunId) {
        console.warn('[AllMessagesMixed] artifactRunId prop is missing!');
    }

    const { t } = useUITranslation();
    const containerRef = useRef<HTMLDivElement | null>(null);
    const [internalActiveWorkstream, setInternalActiveWorkstream] = useState<string>('all');
    const activeWorkstream = controlledActiveWorkstream ?? internalActiveWorkstream;
    const setActiveWorkstream = useCallback(
        (workstreamId: string) => {
            if (controlledActiveWorkstream === undefined) {
                setInternalActiveWorkstream(workstreamId);
            }
            onActiveWorkstreamChange?.(workstreamId);
        },
        [controlledActiveWorkstream, onActiveWorkstreamChange],
    );

    // PERFORMANCE: Throttle auto-scroll to prevent layout thrashing
    // During streaming, scrollIntoView was being called 30+ times/sec
    const lastScrollTimeRef = useRef<number>(0);
    const scrollScheduledRef = useRef<number | null>(null);
    // Track whether the user has manually scrolled away from the bottom.
    // When true, auto-scroll is suppressed so the user can read earlier content.
    const userScrolledUpRef = useRef<boolean>(false);
    // Guard to distinguish programmatic scrolls from user-initiated ones
    const programmaticScrollRef = useRef<boolean>(false);

    const isStreaming = streamingMessages.size > 0;
    const isSummaryView = viewMode === 'sliding';

    // Detect user scroll: if they scroll away from the bottom, stop auto-scrolling.
    // Re-enable auto-scroll when they scroll back near the bottom.
    useEffect(() => {
        const container = containerRef.current;
        if (!container) return;

        const NEAR_BOTTOM_THRESHOLD = 80; // px from bottom to consider "at bottom"

        const handleScroll = () => {
            // Ignore scrolls triggered by our own performScroll
            if (programmaticScrollRef.current) return;

            const { scrollTop, scrollHeight, clientHeight } = container;
            const distanceFromBottom = scrollHeight - scrollTop - clientHeight;
            userScrolledUpRef.current = distanceFromBottom > NEAR_BOTTOM_THRESHOLD;
        };

        container.addEventListener('scroll', handleScroll, { passive: true });
        return () => container.removeEventListener('scroll', handleScroll);
    }, []);

    // Compute bucketed streaming content length for scroll dependency
    // Changes every ~200 chars to trigger scroll without excessive updates
    const streamingContentBucket = useMemo(() => {
        let total = 0;
        streamingMessages.forEach((data) => {
            // Not the reasoning, which is folded away.
            total += data.text?.length || 0;
        });
        return Math.floor(total / 200); // Bucket by 200 chars
    }, [streamingMessages]);

    // Throttled scroll function
    const performScroll = useCallback(() => {
        const container = containerRef.current;
        if (typeof container?.scrollTo === 'function') {
            programmaticScrollRef.current = true;
            // Not `scrollIntoView`, which also scrolls what the conversation is in.
            container.scrollTo({ top: container.scrollHeight, behavior: isStreaming ? 'instant' : 'smooth' });
            lastScrollTimeRef.current = Date.now();
            // Reset the programmatic flag after the browser processes the scroll
            requestAnimationFrame(() => {
                programmaticScrollRef.current = false;
            });
        }
        scrollScheduledRef.current = null;
    }, [isStreaming]);

    // Auto-scroll to bottom when messages or streaming messages change
    // Throttled to max 10 scrolls/sec to prevent layout thrashing
    // Skipped when the user has manually scrolled up to read earlier content
    useEffect(() => {
        void messages.length;
        void streamingMessages.size;
        void streamingContentBucket;
        if (disableAutoScroll) return;
        // Respect user's scroll position — don't yank them back to the bottom
        if (userScrolledUpRef.current) return;

        const now = Date.now();
        const timeSinceLastScroll = now - lastScrollTimeRef.current;

        // If we haven't scrolled recently, scroll immediately
        if (timeSinceLastScroll >= SCROLL_THROTTLE_MS) {
            performScroll();
        } else if (scrollScheduledRef.current === null) {
            // Schedule a scroll for later if not already scheduled
            const delay = SCROLL_THROTTLE_MS - timeSinceLastScroll;
            scrollScheduledRef.current = window.setTimeout(performScroll, delay);
        }

        // Cleanup scheduled scroll on unmount or before next effect
        return () => {
            if (scrollScheduledRef.current !== null) {
                clearTimeout(scrollScheduledRef.current);
                scrollScheduledRef.current = null;
            }
        };
    }, [messages.length, streamingMessages.size, streamingContentBucket, performScroll, disableAutoScroll]);

    // What arrives while the conversation is hidden, as in another tab, cannot scroll it: go to the end once it is shown.
    useEffect(() => {
        const container = containerRef.current;
        if (!container || disableAutoScroll) return;
        let wasHidden = container.clientHeight === 0;
        const observer = new ResizeObserver(() => {
            const isHidden = container.clientHeight === 0;
            if (wasHidden && !isHidden && !userScrolledUpRef.current) container.scrollTop = container.scrollHeight;
            wasHidden = isHidden;
        });
        observer.observe(container);
        return () => observer.disconnect();
    }, [disableAutoScroll]);

    // Sort all messages chronologically and dedupe adjacent identical messages
    // Low-signal messages are suppressed at the source (server-side) via shouldSuppressLowSignalMessage
    const sortedMessages = React.useMemo(
        () => sortAndDedupeMessages(messages, hiddenMessageTypes),
        [messages, hiddenMessageTypes],
    );

    // The workstream tabs are navigation over the WHOLE conversation, so derive them from the
    // unfiltered source rather than `messages` (which the parent filters to the active workstream).
    // Falling back to `sortedMessages` keeps callers that don't pass the source working unchanged.
    const workstreamSourceSorted = React.useMemo(
        () =>
            workstreamSourceMessages
                ? sortAndDedupeMessages(workstreamSourceMessages, hiddenMessageTypes)
                : sortedMessages,
        [workstreamSourceMessages, hiddenMessageTypes, sortedMessages],
    );

    const workstreams = React.useMemo(() => {
        const extractedWorkstreams = extractWorkstreams(workstreamSourceSorted, t);

        workstreamSourceSorted.forEach((message) => {
            const details = getWorkstreamLaunchDetails(message) ?? getWorkstreamActivityDetails(message);
            if (!details) return;
            extractedWorkstreams.set(
                details.workstreamId,
                getWorkstreamDisplayName(details.workstreamId, details.interaction),
            );
        });

        return extractedWorkstreams;
    }, [workstreamSourceSorted, t]);

    const activeWorkstreamName = React.useMemo(() => {
        if (activeWorkstream === 'all') return undefined;
        return workstreams.get(activeWorkstream) ?? formatWorkstreamName(activeWorkstream);
    }, [activeWorkstream, workstreams]);

    const scrollToTop = useCallback(() => {
        const container = containerRef.current;
        if (!container) return;

        programmaticScrollRef.current = true;
        if (typeof container.scrollTo === 'function') {
            container.scrollTo({ top: 0, behavior: 'smooth' });
        } else {
            container.scrollTop = 0;
        }
        requestAnimationFrame(() => {
            programmaticScrollRef.current = false;
        });
    }, []);

    const previousActiveWorkstreamRef = useRef(activeWorkstream);
    useEffect(() => {
        if (previousActiveWorkstreamRef.current === activeWorkstream) return;
        previousActiveWorkstreamRef.current = activeWorkstream;
        requestAnimationFrame(scrollToTop);
    }, [activeWorkstream, scrollToTop]);

    const handleSelectWorkstream = useCallback(
        (workstreamId: string) => {
            setActiveWorkstream(workstreamId);
        },
        [setActiveWorkstream],
    );

    const handleShowMainAgentChat = useCallback(() => {
        setActiveWorkstream('all');
    }, [setActiveWorkstream]);

    useEffect(() => {
        if (!isHistoryLoading && activeWorkstream !== 'all' && !workstreams.has(activeWorkstream)) {
            setActiveWorkstream('all');
        }
    }, [activeWorkstream, isHistoryLoading, workstreams, setActiveWorkstream]);

    // Count messages per workstream (from the full source so counts don't shrink to the active tab)
    const workstreamCounts = React.useMemo(() => {
        const counts = new Map<string, number>();
        counts.set('all', workstreamSourceSorted.length);

        // Count main messages
        const mainMessages = filterMessagesByWorkstream(workstreamSourceSorted, 'main');
        counts.set('main', mainMessages.length);

        // Count other workstreams
        workstreamSourceSorted.forEach((msg) => {
            const workstreamId = getWorkstreamId(msg);
            if (workstreamId !== 'main') {
                counts.set(workstreamId, (counts.get(workstreamId) || 0) + 1);
            }
        });

        return counts;
    }, [workstreamSourceSorted]);

    // Filter messages based on active workstream
    const workstreamMessages = React.useMemo(
        () => filterMessagesForActiveWorkstream(sortedMessages, activeWorkstream),
        [sortedMessages, activeWorkstream],
    );
    const displayMessages = React.useMemo(
        () => attachWriteArtifactCompletionMessages(withoutRepeatedClosingEvents(workstreamMessages)),
        [workstreamMessages],
    );

    // From every message: the event that closes a prompt may have no row of its own.
    const answeredRequestInputKeys = React.useMemo(
        () => getAnsweredRequestInputKeys(workstreamMessages),
        [workstreamMessages],
    );
    const resolvedToolApprovalKeys = React.useMemo(
        () => getResolvedToolApprovalKeys(workstreamMessages),
        [workstreamMessages],
    );
    const answeredToolApprovalRequestInputKeys = React.useMemo(
        () => getAnsweredToolApprovalRequestInputKeys(displayMessages),
        [displayMessages],
    );
    const hiddenToolApprovalAnswerKeys = React.useMemo(
        () => getHiddenToolApprovalAnswerKeys(displayMessages),
        [displayMessages],
    );
    const externallyRenderedRequestInputKey = React.useMemo(() => {
        if (renderRequestInputControls) return undefined;
        const pendingRequestInput = getPendingRequestInputMessage(workstreamMessages);
        return pendingRequestInput ? getRequestInputMessageKey(pendingRequestInput) : undefined;
    }, [workstreamMessages, renderRequestInputControls]);
    const pendingPromptTimestamp = React.useMemo(
        () => getPendingPromptTimestamp(workstreamMessages),
        [workstreamMessages],
    );
    const shouldHideRequestInputMessage = React.useCallback(
        (message: AgentMessage) =>
            message.type === AgentMessageType.REQUEST_INPUT &&
            (externallyRenderedRequestInputKey === getRequestInputMessageKey(message) ||
                isToolApprovalRequestInputHidden(
                    message,
                    answeredToolApprovalRequestInputKeys,
                    resolvedToolApprovalKeys,
                )),
        [answeredToolApprovalRequestInputKeys, externallyRenderedRequestInputKey, resolvedToolApprovalKeys],
    );
    const shouldHideToolApprovalAnswerMessage = React.useCallback(
        (message: AgentMessage) => isToolApprovalAnswerHidden(message, hiddenToolApprovalAnswerKeys),
        [hiddenToolApprovalAnswerKeys],
    );
    const completionDisplayMessages = React.useMemo(
        () => displayMessages.filter((message) => !shouldHideToolApprovalAnswerMessage(message)),
        [displayMessages, shouldHideToolApprovalAnswerMessage],
    );

    const fallbackWorkingStartedAtRef = useRef(Date.now());
    const hasInitialRequest =
        Boolean(prependFriendlyMessage?.trim()) ||
        hasInitialRequestValue(initialRequestData) ||
        initialRequestTemplate !== undefined;
    const canRenderInitialRequest = showInitialRequest ?? true;
    const hasRenderableInitialRequest = hasInitialRequest && canRenderInitialRequest;
    const hasPersistedUserQuestion = useMemo(
        () => displayMessages.some((message) => message.type === AgentMessageType.QUESTION),
        [displayMessages],
    );
    const shouldRenderInitialRequest =
        activeWorkstream === 'all' && hasRenderableInitialRequest && !hasPersistedUserQuestion;

    const latestDisplayMessageTimestamp = useMemo(() => {
        return displayMessages.reduce((latest, msg) => Math.max(latest, getTimestampMs(msg.timestamp)), -Infinity);
    }, [displayMessages]);

    const latestNonTransientDisplayMessageTimestamp = useMemo(() => {
        return displayMessages.reduce((latest, msg) => {
            if (isTransientThinkingMessage(msg)) return latest;
            return Math.max(latest, getTimestampMs(msg.timestamp));
        }, -Infinity);
    }, [displayMessages]);
    const hasPendingToolApprovalRequest = useMemo(
        () =>
            displayMessages.some(
                (message) =>
                    isToolApprovalRequestInput(message) &&
                    !isToolApprovalRequestInputHidden(
                        message,
                        answeredToolApprovalRequestInputKeys,
                        resolvedToolApprovalKeys,
                    ),
            ),
        [answeredToolApprovalRequestInputKeys, displayMessages, resolvedToolApprovalKeys],
    );
    const hasLatestToolApprovalAllow = useMemo(
        () => hasLatestToolApprovalAllowTurn(displayMessages, hiddenToolApprovalAnswerKeys),
        [displayMessages, hiddenToolApprovalAnswerKeys],
    );

    const isDisplayCompleted = useMemo(() => {
        if (hasPendingToolApprovalRequest) return false;
        if (hasLatestToolApprovalAllow) return false;
        if (hasOpenUserTurn(completionDisplayMessages)) return false;
        return isCompleted || !isInProgress(completionDisplayMessages);
    }, [completionDisplayMessages, hasLatestToolApprovalAllow, hasPendingToolApprovalRequest, isCompleted]);

    // Per-turn resource summaries. Derived from the full source stream (not the active-tab view) so
    // child-workstream resources are included, but CLIPPED to the playback cursor so scrubbing back
    // never reveals resources created later in the turn. Gated on the MAIN workstream reaching either
    // a terminal state or its final ANSWER, so a completed child tab can't surface a summary early while
    // reusable interactive workflows can summarize a completed turn. Built from structured tool metadata
    // (details.resources), never parsed from prose.
    //
    // Clip by the cursor message's POSITION in the ordered source, not by `timestamp <= cursor`:
    // millisecond timestamps are not unique, so a later message sharing the cursor's timestamp would
    // otherwise leak. indexOf works because sortAndDedupeMessages preserves message references; a
    // timestamp compare is the fallback if the cursor can't be located (e.g. collapsed by dedup).
    const clippedResourceSource = useMemo(() => {
        if (workstreamSourceSorted.length === 0) return workstreamSourceSorted;
        const cursorMessage = messages[messages.length - 1];
        if (!cursorMessage) return [];
        const cursorIndex = workstreamSourceSorted.indexOf(cursorMessage);
        if (cursorIndex >= 0) {
            return cursorIndex >= workstreamSourceSorted.length - 1
                ? workstreamSourceSorted
                : workstreamSourceSorted.slice(0, cursorIndex + 1);
        }
        const cursorTs = getTimestampMs(cursorMessage.timestamp);
        return workstreamSourceSorted.filter((m) => getTimestampMs(m.timestamp) <= cursorTs);
    }, [workstreamSourceSorted, messages]);
    const isLatestResourceTurnComplete = useMemo(
        () => isCompleted || isResourceSummaryReady(clippedResourceSource),
        [isCompleted, clippedResourceSource],
    );
    const turnResourceSummaries = useMemo(() => segmentTurnResources(clippedResourceSource), [clippedResourceSource]);

    // Split streaming messages:
    // - complete (or stale incomplete) ones are interleaved chronologically
    // - actively incomplete ones render at the end
    // This keeps live streaming performant while preventing old incomplete streams
    // from being pinned forever at the bottom.
    // Reuse the previous completeStreaming Map reference (or EMPTY_STREAMING_MAP) whenever its
    // entries are unchanged so downstream memos and memoized history rows do not recompute on
    // every streaming chunk flush.
    const prevCompleteStreamingRef = useRef<Map<string, StreamingData>>(EMPTY_STREAMING_MAP);
    const { completeStreaming, incompleteStreaming } = React.useMemo(() => {
        let complete: Map<string, StreamingData> | null = null;
        const incomplete: Array<{ id: string; data: StreamingData }> = [];
        for (const [id, data] of streamingMessages) {
            if (!isStreamingDataVisibleInWorkstream(data, activeWorkstream)) continue;

            // If a newer persisted message exists, this stream is stale and should be
            // treated as complete for ordering purposes.
            const isStale = data.startTimestamp <= latestNonTransientDisplayMessageTimestamp;
            if (isStale) {
                // Only interleave chronologically when a newer persisted message
                // already exists — the streaming message is truly historical.
                complete ??= new Map<string, StreamingData>();
                complete.set(id, data);
            } else if (data.text || data.reasoning) {
                // Keep at the bottom (including isComplete streams) until
                // the persisted ANSWER/THOUGHT arrives and replaces it.
                incomplete.push({ id, data });
            }
        }

        let stableComplete: Map<string, StreamingData>;
        if (!complete) {
            stableComplete = EMPTY_STREAMING_MAP;
        } else {
            const prev = prevCompleteStreamingRef.current;
            let same = prev.size === complete.size;
            if (same) {
                for (const [key, value] of complete) {
                    if (prev.get(key) !== value) {
                        same = false;
                        break;
                    }
                }
            }
            stableComplete = same ? prev : complete;
        }
        prevCompleteStreamingRef.current = stableComplete;

        return { completeStreaming: stableComplete, incompleteStreaming: incomplete };
    }, [streamingMessages, activeWorkstream, latestNonTransientDisplayMessageTimestamp]);

    const summaryDisplayMessages = React.useMemo(
        () =>
            buildSyntheticToolApprovalDecisionMessages(
                buildSummaryDisplayMessages(displayMessages, completeStreaming),
                resolvedToolApprovalKeys,
                t,
            ),
        [displayMessages, completeStreaming, resolvedToolApprovalKeys, t],
    );
    const visibleSummaryDisplayMessages = React.useMemo(
        () =>
            summaryDisplayMessages.filter(
                (message) => !shouldHideRequestInputMessage(message) && !shouldHideToolApprovalAnswerMessage(message),
            ),
        [summaryDisplayMessages, shouldHideRequestInputMessage, shouldHideToolApprovalAnswerMessage],
    );

    const latestSummaryObservedTimestamp = useMemo(() => {
        const hasVisibleLiveStream = incompleteStreaming.some(({ data }) => (data.text || data.reasoning || '').trim());
        if (hasVisibleLiveStream) return Number.POSITIVE_INFINITY;

        const latestStreamingTimestamp = incompleteStreaming.reduce(
            (latest, { data }) => Math.max(latest, data.startTimestamp),
            -Infinity,
        );
        return Math.max(latestDisplayMessageTimestamp, latestStreamingTimestamp);
    }, [incompleteStreaming, latestDisplayMessageTimestamp]);

    const summaryConversationItems = React.useMemo(
        () =>
            buildSummaryConversationItems(
                visibleSummaryDisplayMessages,
                isDisplayCompleted,
                latestSummaryObservedTimestamp,
            ),
        [visibleSummaryDisplayMessages, isDisplayCompleted, latestSummaryObservedTimestamp],
    );

    // Interleave per-turn resource summaries into the sliding (summary) timeline, mirroring the
    // stacked view. Turn boundaries are user QUESTION message items.
    const slidingRenderItems = React.useMemo(
        () =>
            interleaveTurnSummaries(
                summaryConversationItems,
                (item) => item.type === 'message' && item.message.type === AgentMessageType.QUESTION,
                turnResourceSummaries,
                isLatestResourceTurnComplete,
            ),
        [summaryConversationItems, turnResourceSummaries, isLatestResourceTurnComplete],
    );

    // Group messages with ONLY complete streaming interleaved for stacked view.
    // Incomplete streaming is rendered separately at the end (avoids re-grouping on every chunk).
    // Assistant prose stays as its own timeline item so thoughts remain visible between tool calls.
    const groupedMessages = React.useMemo(
        () =>
            mergeConsecutiveToolGroups(
                groupMessagesWithStreaming(displayMessages, completeStreaming, activeWorkstream),
            ),
        [displayMessages, completeStreaming, activeWorkstream],
    );

    // Interleave per-turn resource summaries into the stacked timeline. Turn boundaries are user
    // QUESTION groups; turn N's resources come from the full-stream segmentation.
    const stackedRenderItems = React.useMemo(
        () =>
            interleaveTurnSummaries(
                groupedMessages,
                (group) => group.type === 'single' && group.message.type === AgentMessageType.QUESTION,
                turnResourceSummaries,
                isLatestResourceTurnComplete,
            ),
        [groupedMessages, turnResourceSummaries, isLatestResourceTurnComplete],
    );

    // Show an activity indicator when the latest visible conversation state is not terminal.
    // Older idle/complete messages from previous turns must not suppress the new turn.
    const isAgentWorking = useMemo(() => {
        // Also treat an open user turn (the latest message is the user's, awaiting the agent's
        // first output) as "working" — otherwise nothing animates in the gap between sending a
        // message and the first streamed token, especially after a stop where the run reads as
        // completed until the agent posts its next message.
        return !isDisplayCompleted || hasOpenUserTurn(completionDisplayMessages);
    }, [completionDisplayMessages, isDisplayCompleted]);

    // Notification acknowledgement: a rendered request acknowledges its question or approval, and the
    // latest answer of a run that is no longer working acknowledges its end or its turn.
    const latestAnswerMessage = useMemo(
        () => findLatestAnswerMessage(completionDisplayMessages),
        [completionDisplayMessages],
    );
    const hasRunEnded = useMemo(() => hasAgentRunEnded(completionDisplayMessages), [completionDisplayMessages]);
    const getAcknowledgement = useCallback(
        (message: AgentMessage) =>
            getAgentMessageAcknowledgement(message, {
                agentRunId,
                latestAnswer: latestAnswerMessage,
                isRunCompleted: hasRunEnded,
                isAgentWorking,
            }),
        [agentRunId, hasRunEnded, isAgentWorking, latestAnswerMessage],
    );

    const showPostToolThinking = useMemo(() => {
        if (!isAgentWorking || incompleteStreaming.length > 0) return false;

        const latestSummaryItem = summaryConversationItems[summaryConversationItems.length - 1];
        const latestMessage = completionDisplayMessages[completionDisplayMessages.length - 1];
        const latestMessageShowsThinking =
            latestMessage !== undefined &&
            (latestMessage.details?.display_role === 'thinking' ||
                (isToolActivityMessage(latestMessage) && latestMessage.details?.tool_status === 'completed'));
        return latestSummaryItem?.type === 'work' && latestSummaryItem.isActive && latestMessageShowsThinking;
    }, [completionDisplayMessages, incompleteStreaming.length, isAgentWorking, summaryConversationItems]);

    const showActivityFallback = shouldShowSummaryActivityFallback(
        summaryConversationItems,
        isAgentWorking,
        incompleteStreaming.length > 0,
    );
    const summaryActivityFallbackLabel = isInitialSummaryActivityFallback(summaryConversationItems)
        ? t('agent.preparing')
        : t('agent.working');
    const showInitialRequestWaitingCard =
        displayMessages.length === 0 &&
        hasRenderableInitialRequest &&
        isAgentWorking &&
        incompleteStreaming.length === 0;
    const activityAnchorCandidate = useMemo(
        () =>
            getSummaryActivityAnchorTimestamp(
                summaryConversationItems,
                visibleSummaryDisplayMessages,
                fallbackWorkingStartedAtRef.current,
            ),
        [summaryConversationItems, visibleSummaryDisplayMessages],
    );
    const activityStartedTimestampRef = useRef<number | string>(activityAnchorCandidate);
    const wasActivityFallbackVisibleRef = useRef(false);
    const activityStartedTimestamp = useMemo(() => {
        if (!showActivityFallback) return activityAnchorCandidate;
        const candidateMs = getTimestampMs(activityAnchorCandidate);
        const currentMs = getTimestampMs(activityStartedTimestampRef.current);
        if (!wasActivityFallbackVisibleRef.current || candidateMs < currentMs) {
            return activityAnchorCandidate;
        }
        return activityStartedTimestampRef.current;
    }, [activityAnchorCandidate, showActivityFallback]);

    useEffect(() => {
        activityStartedTimestampRef.current = activityStartedTimestamp;
        wasActivityFallbackVisibleRef.current = showActivityFallback;
    }, [activityStartedTimestamp, showActivityFallback]);

    // From every message in order of time: the transcript leaves out some that tell a status, such as an end that
    // repeats the answer before it.
    const workstreamStatuses = useMemo(
        () =>
            getWorkstreamStatuses(
                [...(workstreamSourceMessages ?? messages)].sort(
                    (a, b) => getTimestampMs(a.timestamp) - getTimestampMs(b.timestamp),
                ),
                // A replayed conversation has no `agentRunId`, which would let the user rate its answers.
                { runId: agentRunId ?? artifactRunId, isRunEnded },
            ),
        [workstreamSourceMessages, messages, agentRunId, artifactRunId, isRunEnded],
    );

    // Memoize rendered historical timeline items separately from incompleteStreaming so live
    // streaming chunk flushes skip iterating, key-building, and reconciling historical rows.
    const stackedHistoryNodes = useMemo(() => {
        if (viewMode !== 'stacked') return null;
        return stackedRenderItems.map((group, groupIndex) => {
            const isLastGroup = groupIndex === stackedRenderItems.length - 1;

            if (group.type === 'resource_summary') {
                return (
                    <ResourceChangeSummary
                        key={group.key}
                        resources={group.resources}
                        workflowRunId={artifactRunId}
                        className="my-2"
                    />
                );
            }

            if (group.type === 'tool_group') {
                // Render grouped tool calls
                const lastMessage = group.messages[group.messages.length - 1];
                const isTerminalToolStatus =
                    group.toolStatus === 'completed' || group.toolStatus === 'error' || group.toolStatus === 'warning';
                const isLatest =
                    !isCompleted && isLastGroup && !DONE_STATES.includes(lastMessage.type) && !isTerminalToolStatus;

                if (hideToolCallsInViewMode?.includes(viewMode)) return null;
                return (
                    <TimelineEntry key={getRenderableGroupKey(group)} status={group.toolStatus}>
                        <MessageErrorBoundary>
                            <ToolCallGroup
                                {...toolCallGroupClassNames}
                                messages={group.messages}
                                showPulsatingCircle={isLatest}
                                toolRunId={group.toolRunId}
                                toolStatus={group.toolStatus}
                                preambleText={group.preambleText}
                                preambleMessage={group.preambleMessage}
                                rootClassName={cn(
                                    'rounded-lg border border-border bg-background/60 shadow-none',
                                    toolCallGroupClassNames?.rootClassName,
                                )}
                                headerClassName={cn('px-3 py-2', toolCallGroupClassNames?.headerClassName)}
                                itemHeaderClassName={cn(
                                    'hover:bg-mixer-muted/20',
                                    toolCallGroupClassNames?.itemHeaderClassName,
                                )}
                            />
                        </MessageErrorBoundary>
                    </TimelineEntry>
                );
            }
            if (group.type === 'streaming') {
                // Render streaming message - no error boundary to avoid interrupting streaming
                return (
                    <TimelineEntry key={getRenderableGroupKey(group)}>
                        {group.reasoning && (
                            <ThinkingBlock
                                text={group.reasoning}
                                streamingId={group.streamingId}
                                artifactRunId={artifactRunId}
                                className="py-2"
                            />
                        )}
                        {group.text && (
                            <StreamingMessage
                                {...streamingMessageClassNames}
                                text={group.text}
                                workstreamId={group.workstreamId}
                                isComplete={group.isComplete}
                                timestamp={group.startTimestamp}
                                artifactRunId={artifactRunId}
                                cardClassName={cn(
                                    'rounded-lg border border-border bg-background/60 shadow-none',
                                    streamingMessageClassNames?.cardClassName,
                                )}
                            />
                        )}
                    </TimelineEntry>
                );
            }
            // Render single message
            const message = group.message;
            if (shouldHideRequestInputMessage(message)) return null;
            if (shouldHideToolApprovalAnswerMessage(message)) return null;
            if (isUserStoppedMessage(message)) {
                return (
                    <TimelineEntry key={getAgentMessageRenderKey(message, 'stopped')}>
                        <SummaryStoppedMessage
                            message={message}
                            startTimestamp={
                                getPreviousRenderableGroupTimestamp(stackedRenderItems, groupIndex) ?? message.timestamp
                            }
                            endTimestamp={message.timestamp}
                        />
                    </TimelineEntry>
                );
            }
            if (isReasoningMessage(message)) {
                return (
                    <TimelineEntry key={getAgentMessageRenderKey(message)} status="message">
                        <ThinkingBlock
                            text={getMessageText(message)}
                            streamingId={getReasoningStreamingId(message)}
                            artifactRunId={artifactRunId}
                            className="py-2"
                        />
                    </TimelineEntry>
                );
            }
            const isLatestMessage = !isCompleted && isLastGroup && !DONE_STATES.includes(message.type);

            // Special handling for batch progress messages
            if (isBatchProgressMessage(message)) {
                return (
                    <MessageErrorBoundary key={getAgentMessageRenderKey(message, 'batch-progress')}>
                        <BatchProgressPanel
                            message={message}
                            batchData={message.details}
                            isRunning={!message.details.completed_at}
                            {...batchProgressPanelClassNames}
                        />
                    </MessageErrorBoundary>
                );
            }

            return (
                <TimelineEntry key={getAgentMessageRenderKey(message)} status="message">
                    <MessageErrorBoundary>
                        <MaybeAcknowledge message={message} getAcknowledgement={getAcknowledgement}>
                            <MessageItem
                                {...messageItemClassNames}
                                message={message}
                                showPulsatingCircle={isLatestMessage}
                                onSendMessage={onSendMessage}
                                onOpenArtifact={onOpenArtifact}
                                requestInputAnswered={isRequestInputAnswered(message, answeredRequestInputKeys)}
                                cardClassName={cn(
                                    'rounded-lg border border-border bg-background/60 shadow-none',
                                    messageItemClassNames?.cardClassName,
                                )}
                                headerClassName={cn('px-3 py-2', messageItemClassNames?.headerClassName)}
                                contentClassName={cn('bg-transparent', messageItemClassNames?.contentClassName)}
                                messageStyleOverrides={messageStyleOverrides}
                                StoreLinkComponent={StoreLinkComponent}
                                CollectionLinkComponent={CollectionLinkComponent}
                                feedbackAgentRunId={agentRunId}
                            />
                        </MaybeAcknowledge>
                    </MessageErrorBoundary>
                </TimelineEntry>
            );
        });
    }, [
        viewMode,
        stackedRenderItems,
        artifactRunId,
        isCompleted,
        hideToolCallsInViewMode,
        toolCallGroupClassNames,
        streamingMessageClassNames,
        shouldHideRequestInputMessage,
        shouldHideToolApprovalAnswerMessage,
        batchProgressPanelClassNames,
        getAcknowledgement,
        messageItemClassNames,
        onSendMessage,
        onOpenArtifact,
        answeredRequestInputKeys,
        messageStyleOverrides,
        StoreLinkComponent,
        CollectionLinkComponent,
        agentRunId,
    ]);

    const summaryHistoryNodes = useMemo(() => {
        if (viewMode === 'stacked') return null;
        return slidingRenderItems.map((item) => {
            if (item.type === 'resource_summary') {
                return (
                    <ResourceChangeSummary
                        key={item.key}
                        resources={item.resources}
                        workflowRunId={artifactRunId}
                        className="my-2"
                    />
                );
            }

            if (item.type === 'work') {
                if (hideToolCallsInViewMode?.includes(viewMode)) return null;
                const isThinkingOnlyWork = isTransientThinkingWork(item.messages);

                return (
                    <SummaryActivityRow
                        key={`work-${item.id}-${item.isActive ? 'active' : 'done'}-${item.status}`}
                        label={getSummaryActivityLabel(item.isActive, t)}
                        status={item.status}
                        timestamp={item.startTimestamp}
                        durationSeconds={
                            item.isActive ? undefined : getDurationSeconds(item.startTimestamp, item.endTimestamp)
                        }
                        showElapsed
                        details={isThinkingOnlyWork ? undefined : item.messages}
                        defaultExpanded={item.isActive && !isThinkingOnlyWork}
                        disablePreambleCollapse={item.isActive}
                        className={workingIndicatorClassName}
                        onSendMessage={onSendMessage}
                        answeredToolApprovalRequestInputKeys={answeredToolApprovalRequestInputKeys}
                        resolvedToolApprovalKeys={resolvedToolApprovalKeys}
                    />
                );
            }

            if (item.type === 'stopped') {
                return (
                    <SummaryStoppedMessage
                        key={getAgentMessageRenderKey(item.message, 'stopped-summary')}
                        message={item.message}
                        startTimestamp={item.startTimestamp}
                        endTimestamp={item.endTimestamp}
                    />
                );
            }

            const message = item.message;
            if (shouldHideRequestInputMessage(message)) return null;
            if (shouldHideToolApprovalAnswerMessage(message)) return null;
            if (isBatchProgressMessage(message)) {
                return (
                    <MessageErrorBoundary key={getAgentMessageRenderKey(message, 'batch')}>
                        <BatchProgressPanel
                            message={message}
                            batchData={message.details}
                            isRunning={!message.details.completed_at}
                            {...batchProgressPanelClassNames}
                        />
                    </MessageErrorBoundary>
                );
            }

            return (
                <MessageErrorBoundary key={getAgentMessageRenderKey(message, 'summary')}>
                    <MaybeAcknowledge message={message} getAcknowledgement={getAcknowledgement}>
                        <SummaryMessage
                            message={message}
                            onSendMessage={onSendMessage}
                            onOpenArtifact={onOpenArtifact}
                            onSelectWorkstream={handleSelectWorkstream}
                            requestInputAnswered={isRequestInputAnswered(message, answeredRequestInputKeys)}
                            StoreLinkComponent={StoreLinkComponent}
                            CollectionLinkComponent={CollectionLinkComponent}
                            feedbackAgentRunId={agentRunId}
                        />
                    </MaybeAcknowledge>
                </MessageErrorBoundary>
            );
        });
    }, [
        viewMode,
        slidingRenderItems,
        artifactRunId,
        hideToolCallsInViewMode,
        workingIndicatorClassName,
        onSendMessage,
        answeredToolApprovalRequestInputKeys,
        resolvedToolApprovalKeys,
        shouldHideRequestInputMessage,
        shouldHideToolApprovalAnswerMessage,
        batchProgressPanelClassNames,
        getAcknowledgement,
        onOpenArtifact,
        handleSelectWorkstream,
        answeredRequestInputKeys,
        StoreLinkComponent,
        CollectionLinkComponent,
        agentRunId,
        t,
    ]);

    const launchedWorkstreams = useMemo(
        () => ({
            byToolUseId: getWorkstreamsByToolCall(workstreamSourceSorted),
            onSelect: handleSelectWorkstream,
        }),
        [workstreamSourceSorted, handleSelectWorkstream],
    );

    const conversation = (
        <div
            ref={containerRef}
            // biome-ignore lint/a11y/noNoninteractiveTabindex: scrollable message log needs to accept keyboard focus for arrow-key navigation
            tabIndex={0}
            className="flex-1 min-h-0 h-full w-full max-w-full overflow-y-auto overflow-x-hidden px-1.5 sm:px-2.5 lg:px-3 compact:px-2 flex flex-col relative focus:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring"
            data-testid="all-messages-mixed"
            data-message-count={messages.length}
            data-streaming-count={streamingMessages.size}
            data-view-mode={viewMode}
        >
            {/* Global styles for vprose markdown content */}
            <style>{agentMarkdownStyles}</style>

            {/* Workstream tabs are a debug affordance; Summary keeps the conversation surface quiet. */}
            {viewMode === 'stacked' && (
                <div className={cn('sticky top-0 z-10', hideWorkstreamTabs && 'hidden')}>
                    <WorkstreamTabs
                        workstreams={workstreams}
                        activeWorkstream={activeWorkstream}
                        onSelectWorkstream={handleSelectWorkstream}
                        count={workstreamCounts}
                        statuses={workstreamStatuses}
                    />
                </div>
            )}

            {isSummaryView && activeWorkstream !== 'all' && activeWorkstreamName && (
                <div className="sticky top-0 z-20 -mx-2 bg-background/95 px-2 pb-2 pt-1 backdrop-blur sm:-mx-4 sm:px-4">
                    <div className="mx-auto flex w-full max-w-3xl items-center gap-2 border-b border-border/70 pb-3">
                        <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            className="size-8 shrink-0 text-muted hover:text-foreground"
                            title={t('agent.backToMainAgent')}
                            aria-label={t('agent.backToMainAgent')}
                            onClick={handleShowMainAgentChat}
                        >
                            <ArrowLeft className="size-4" aria-hidden="true" />
                        </Button>
                        <div className="min-w-0 flex-1 truncate text-sm font-medium text-foreground">
                            {activeWorkstreamName}
                        </div>
                    </div>
                </div>
            )}

            {displayMessages.length === 0 &&
            incompleteStreaming.length === 0 &&
            !hasRenderableInitialRequest &&
            !(isSummaryView && showActivityFallback) ? (
                activeWorkstream === 'all' && isAgentWorking ? (
                    <div className="flex-1 px-2 py-6 sm:px-4">
                        <InitialRequestWaitingCard
                            label={t('agent.preparing')}
                            timestamp={fallbackWorkingStartedAtRef.current}
                            className={workingIndicatorClassName}
                        />
                    </div>
                ) : (
                    <div className="flex items-center justify-center h-full text-center py-8">
                        <div className="flex items-center px-3 py-2 text-sm text-muted">
                            {activeWorkstream === 'all'
                                ? t('agent.waitingForAgentResponse')
                                : t('agent.noMessagesInWorkstream')}
                        </div>
                    </div>
                )
            ) : (
                <div
                    className={cn(
                        'flex-1 flex flex-col justify-start w-full max-w-full',
                        isSummaryView
                            ? 'gap-6 px-2 py-6 sm:px-4 compact:gap-3 compact:px-0 compact:py-3'
                            : 'gap-3 pb-4',
                        messageListClassName,
                    )}
                >
                    {/* Friendly message — rendered outside the messages array to avoid memo issues/triggering autoscroll */}
                    {shouldRenderInitialRequest && (
                        <InitialRequestMessage
                            key="initial-request"
                            data={initialRequestData}
                            schema={initialRequestSchema}
                            title={initialRequestTitle}
                            template={initialRequestTemplate}
                            prependFriendlyMessage={prependFriendlyMessage}
                            timestamp={displayMessages[0]?.timestamp ?? Date.now()}
                            isSummaryView={isSummaryView}
                            messageItemClassNames={messageItemClassNames}
                            messageStyleOverrides={messageStyleOverrides}
                            StoreLinkComponent={StoreLinkComponent}
                            CollectionLinkComponent={CollectionLinkComponent}
                        />
                    )}
                    {showInitialRequestWaitingCard && (
                        <InitialRequestWaitingCard
                            label={summaryActivityFallbackLabel}
                            timestamp={activityStartedTimestamp}
                            className={workingIndicatorClassName}
                        />
                    )}
                    {/* Show either all messages or just sliding view depending on viewMode */}
                    {viewMode === 'stacked' ? (
                        // Details view - show ALL messages with streaming interleaved
                        <>
                            {stackedHistoryNodes}
                            {/* Incomplete streaming - no error boundary to avoid interrupting streaming */}
                            {incompleteStreaming.map(({ id, data }) => (
                                <TimelineEntry key={`streaming-incomplete-${id}`}>
                                    {data.reasoning && (
                                        <ThinkingBlock
                                            text={data.reasoning}
                                            streamingId={id}
                                            isThinking={!data.text && !data.isComplete}
                                            artifactRunId={artifactRunId}
                                            className="py-2"
                                        />
                                    )}
                                    {data.text && (
                                        <StreamingMessage
                                            {...streamingMessageClassNames}
                                            text={data.text}
                                            workstreamId={data.workstreamId}
                                            isComplete={data.isComplete}
                                            timestamp={data.startTimestamp}
                                            artifactRunId={artifactRunId}
                                            cardClassName={cn(
                                                'rounded-lg border border-border bg-background/60 shadow-none',
                                                streamingMessageClassNames?.cardClassName,
                                            )}
                                        />
                                    )}
                                </TimelineEntry>
                            ))}
                            {/* Working indicator - shows agent is actively processing */}
                            {isAgentWorking && incompleteStreaming.length === 0 && !showInitialRequestWaitingCard && (
                                <TimelineEntry>
                                    <div
                                        className={cn(
                                            'flex items-center gap-2 py-2 text-sm text-muted',
                                            workingIndicatorClassName,
                                        )}
                                    >
                                        <PulsatingCircle size="sm" color="blue" />
                                        <span>{t('agent.working')}</span>
                                    </div>
                                </TimelineEntry>
                            )}
                        </>
                    ) : (
                        // Summary view - conversation turns with per-turn work disclosure
                        <>
                            {summaryHistoryNodes}
                            {/* Incomplete streaming - no error boundary to avoid interrupting streaming */}
                            {incompleteStreaming.map(({ id, data }) => (
                                <SummaryStreamingMessage
                                    key={`streaming-incomplete-${id}`}
                                    text={data.text}
                                    reasoning={data.reasoning}
                                    streamingId={id}
                                    isComplete={data.isComplete}
                                    workstreamId={data.workstreamId}
                                    artifactRunId={artifactRunId}
                                />
                            ))}
                            {showPostToolThinking && (
                                <div
                                    className={cn(
                                        'mx-auto w-full max-w-3xl px-1 text-sm text-muted',
                                        workingIndicatorClassName,
                                    )}
                                    data-testid="post-tool-thinking-indicator"
                                >
                                    {t('agent.thinking')}
                                </div>
                            )}
                            {/* Activity fallback - shown before any tool/thought message has arrived */}
                            {showActivityFallback && !showInitialRequestWaitingCard && (
                                <SummaryActivityRow
                                    label={summaryActivityFallbackLabel}
                                    status="running"
                                    timestamp={activityStartedTimestamp}
                                    showElapsed
                                    className={workingIndicatorClassName}
                                />
                            )}
                        </>
                    )}
                    <div ref={bottomRef} className="h-2" />
                </div>
            )}
        </div>
    );

    return (
        <PendingPromptContext.Provider value={pendingPromptTimestamp}>
            <LaunchedWorkstreamsContext.Provider value={launchedWorkstreams}>
                {conversation}
            </LaunchedWorkstreamsContext.Provider>
        </PendingPromptContext.Provider>
    );
}

const shouldDedupeAdjacentCompletedToolMessage = (previous: AgentMessage, current: AgentMessage): boolean => {
    if (previous.type !== current.type) return false;
    if (previous.message !== current.message) return false;

    const prevDetails = previous.details as { tool_status?: string; tool_run_id?: string } | undefined;
    const currDetails = current.details as { tool_status?: string; tool_run_id?: string } | undefined;
    // The ends of two calls, not one end sent twice.
    if (prevDetails?.tool_run_id !== currDetails?.tool_run_id) return false;
    if (prevDetails?.tool_status !== 'completed' || currDetails?.tool_status !== 'completed') return false;

    const prevTs = typeof previous.timestamp === 'number' ? previous.timestamp : new Date(previous.timestamp).getTime();
    const currTs = typeof current.timestamp === 'number' ? current.timestamp : new Date(current.timestamp).getTime();
    return currTs - prevTs < 2000;
};

const AllMessagesMixed = React.memo(function AllMessagesMixed(props: AllMessagesMixedProps) {
    const [thinkingChoices] = useState(() => new Map<string, boolean>());
    return (
        <ThinkingChoicesContext.Provider value={thinkingChoices}>
            <AllMessagesMixedComponent {...props} />
        </ThinkingChoicesContext.Provider>
    );
});

export default AllMessagesMixed;
