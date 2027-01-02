import { type AgentMessage, AgentMessageType, getMessageOutcome, MarkdownRenditionFormat } from '@vertesia/common';
import { Badge, Button, cn, Dropdown, MenuItem, useToast } from '@vertesia/ui/core';
import { useUITranslation } from '@vertesia/ui/i18n';
import { useRouterContext } from '@vertesia/ui/router';
import { useUserSession } from '@vertesia/ui/session';
import { MarkdownRenderer } from '@vertesia/ui/widgets';
import {
    AlertCircle,
    Bot,
    CheckCircle,
    Clock,
    CopyIcon,
    Download,
    Info,
    Layers,
    type LucideIcon,
    MessageSquare,
    RefreshCcw,
    User,
} from 'lucide-react';
import type React from 'react';
import { memo, useEffect, useMemo, useRef, useState } from 'react';
import dayjs from '../../../../core/utils/dayjs.js';
import { useDownloadFile } from '../../../store/objects/components/useDownloadFile.js';
import { AgentRunFeedback, agentMessageFeedbackId, isAgentMessageRatable } from '../AgentRunFeedback';
import { PulsatingCircle } from '../AnimatedThinkingDots';
import { AskUserWidget, isAskUserOptions } from '../AskUserWidget';
import { DocumentEditingActionCard, parseMarkdownEditingAction } from '../DocumentEditingActionCard.js';
import { useImageLightbox } from '../ImageLightbox';
import { useIsProposalPaused } from '../proposalContext';
import { requestInputFormFor } from '../RequestInputForm';
import { toolApprovalArgumentsFor } from '../ToolApprovalArguments';
import { toolApprovalEditActionFor } from '../ToolApprovalEditAction';
import { getArtifactCacheKey, useArtifactUrlCache } from '../useArtifactUrlCache.js';
import { THINKING_MESSAGE_KEYS } from '../WaitingMessages';
import { createAgentMarkdownAnchor } from './AgentMarkdownAnchor';
import { AttachmentPreviewList, parseUserMessageAttachments } from './AttachmentPreview';
import { withCitationChips } from './CitationChip';
import { answerCitationsOf, linkCitationMarkers } from './citationMarkers';
import { MessageDeliveryStatus } from './MessageDeliveryStatus';
import { processContentForMarkdown } from './processContentForMarkdown';
import {
    getRequestInputDisplayText,
    getRequestInputFields,
    getRequestInputUx,
    getToolApprovalResponseMetadata,
    hasRequestInputUx,
    isToolApprovalRequestInput,
    sendProposalResponse,
    sendRequestInputResponse,
} from './requestInputMessages';
import { getWorkstreamId } from './utils';

/** className overrides for MessageItem — single source of truth for all className overrides. */
export interface MessageItemClassNames {
    /** Additional className for the outer container */
    className?: string;
    /** Additional className for the card wrapper */
    cardClassName?: string;
    /** Additional className for the header section */
    headerClassName?: string;
    /** Additional className for the content section */
    contentClassName?: string;
    /** Additional className for the timestamp */
    timestampClassName?: string;
    /** Additional className for the sender label */
    senderClassName?: string;
    /** Additional className for the icon wrapper */
    iconClassName?: string;
    /** Additional className for the details section */
    detailsClassName?: string;
    /** Additional className for the artifacts section */
    artifactsClassName?: string;
    /** Additional className for the prose/markdown wrapper */
    proseClassName?: string;
}

/** Keys of {@link MessageItemClassNames} — drives className merging and memo comparison. */
const MESSAGE_ITEM_CLASS_NAME_KEYS: (keyof MessageItemClassNames)[] = [
    'className',
    'cardClassName',
    'headerClassName',
    'contentClassName',
    'timestampClassName',
    'senderClassName',
    'iconClassName',
    'detailsClassName',
    'artifactsClassName',
    'proseClassName',
];

/** Merge className slots across base, prop, and override layers with consistent priority. */
function mergeClassNames(
    base: MessageItemClassNames,
    props: MessageItemClassNames,
    ...overrides: (Partial<MessageItemClassNames> | undefined)[]
): MessageItemClassNames {
    const result: Record<string, string | undefined> = {};
    for (const key of MESSAGE_ITEM_CLASS_NAME_KEYS) {
        result[key] = cn(base[key], props[key], ...overrides.map((o) => o?.[key]));
    }
    return result as MessageItemClassNames;
}

/** Map sender labels from MESSAGE_STYLES to i18n keys where applicable. */
const SENDER_I18N_KEYS: Record<string, string> = {
    Agent: 'agent.sender.agent',
    Batch: 'agent.batch',
    Completed: 'agent.completed',
    Error: 'agent.error',
    Failed: 'agent.failed',
    Input: 'agent.sender.input',
    Plan: 'agent.plan',
    Ready: 'agent.ready',
    Restarting: 'agent.sender.restarting',
    System: 'theme.system',
    Terminated: 'agent.terminated',
    Update: 'agent.sender.update',
    User: 'user.user',
    Warning: 'markdown.callout.warning',
};

/** Per-message-type visual config (border, bg, icon color, sender label, icon component, optional className overrides). */
export interface MessageStyleConfig extends MessageItemClassNames {
    borderColor: string;
    iconColor: string;
    sender: string;
    Icon: LucideIcon;
}

export interface MessageItemProps extends MessageItemClassNames {
    message: AgentMessage;
    showPulsatingCircle?: boolean;
    /** Callback when user sends a message (e.g., from proposal selection) */
    onSendMessage?: (message: string, metadata?: Record<string, unknown>) => void;
    /** Open a Markdown artifact in the surrounding agent panel. */
    onOpenArtifact?: (path: string) => void;
    /** Whether a REQUEST_INPUT message has already been answered by a later user message */
    requestInputAnswered?: boolean;
    /** Sparse per-type overrides for MESSAGE_STYLES (deep-merged with defaults) */
    messageStyleOverrides?: Partial<Record<AgentMessageType | 'default', Partial<MessageStyleConfig>>>;
    /** Custom component to render store/document links instead of default NavLink navigation */
    StoreLinkComponent?: React.ComponentType<{ href: string; documentId: string; children: React.ReactNode }>;
    /** Custom component to render store/collection links instead of default NavLink navigation */
    CollectionLinkComponent?: React.ComponentType<{ href: string; collectionId: string; children: React.ReactNode }>;
    /** When set, answers carry a thumbs up / down rating control scoped to the message. */
    feedbackAgentRunId?: string;
}

// Consolidated Studio/default message styling - single source of truth
export const MESSAGE_STYLES: Record<AgentMessageType | 'default', MessageStyleConfig> = {
    [AgentMessageType.ANSWER]: {
        borderColor: 'border-s-info',
        iconColor: 'text-info',
        sender: 'Agent',
        Icon: Bot,
    },
    [AgentMessageType.COMPLETE]: {
        borderColor: 'border-s-success',
        iconColor: 'text-success',
        sender: 'Completed',
        Icon: CheckCircle,
    },
    [AgentMessageType.IDLE]: {
        borderColor: 'border-s-info',
        iconColor: 'text-info',
        sender: 'Ready',
        Icon: Clock,
    },
    [AgentMessageType.REQUEST_INPUT]: {
        borderColor: 'border-s-attention',
        iconColor: 'text-attention',
        sender: 'Input',
        Icon: User,
    },
    [AgentMessageType.QUESTION]: {
        borderColor: 'border-s-muted',
        iconColor: 'text-muted',
        sender: 'User',
        Icon: User,
    },
    [AgentMessageType.THOUGHT]: {
        borderColor: 'border-s-done',
        iconColor: 'text-done',
        sender: 'Agent',
        Icon: Bot,
    },
    [AgentMessageType.ERROR]: {
        borderColor: 'border-s-destructive',
        iconColor: 'text-destructive',
        sender: 'Error',
        Icon: AlertCircle,
    },
    [AgentMessageType.UPDATE]: {
        borderColor: 'border-s-success',
        iconColor: 'text-success',
        sender: 'Update',
        Icon: Info,
    },
    [AgentMessageType.PLAN]: {
        borderColor: 'border-s-attention',
        iconColor: 'text-attention',
        sender: 'Plan',
        Icon: MessageSquare,
    },
    [AgentMessageType.TERMINATED]: {
        borderColor: 'border-s-muted',
        iconColor: 'text-muted',
        sender: 'Terminated',
        Icon: CheckCircle,
    },
    [AgentMessageType.WARNING]: {
        borderColor: 'border-s-attention',
        iconColor: 'text-attention',
        sender: 'Warning',
        Icon: AlertCircle,
    },
    [AgentMessageType.SYSTEM]: {
        borderColor: 'border-s-muted',
        iconColor: 'text-muted',
        sender: 'System',
        Icon: Info,
    },
    [AgentMessageType.STREAMING_CHUNK]: {
        borderColor: 'border-s-info',
        iconColor: 'text-info',
        sender: 'Agent',
        Icon: Bot,
    },
    [AgentMessageType.BATCH_PROGRESS]: {
        borderColor: 'border-s-info',
        iconColor: 'text-info',
        sender: 'Batch',
        Icon: Layers,
    },
    [AgentMessageType.RESTARTING]: {
        borderColor: 'border-s-attention',
        iconColor: 'text-attention',
        sender: 'Restarting',
        Icon: RefreshCcw,
    },
    default: { borderColor: 'border-s-muted', iconColor: 'text-muted', sender: 'Agent', Icon: Bot },
};

interface MarkdownImageProps {
    src?: string;
    alt?: string;
    onOpen: (src: string, alt?: string) => void;
}
/** Writes its own text: a renderer that changed with the language would mount the message again, and lose its forms. */
function MarkdownImage({ onOpen, ...props }: MarkdownImageProps) {
    const { t } = useUITranslation();
    return (
        <Button
            variant="unstyled"
            className="block p-0"
            onClick={() => props.src && onOpen(props.src, props.alt)}
            aria-label={props.alt || props.src || t('agent.unnamedImage')}
        >
            <img
                {...props}
                alt={props.alt ?? ''}
                className="max-w-full h-auto rounded-lg shadow-md my-3 cursor-pointer hover:shadow-lg transition-shadow"
                loading="lazy"
            />
        </Button>
    );
}

function MessageItemComponent({
    message,
    showPulsatingCircle = false,
    onSendMessage,
    onOpenArtifact,
    requestInputAnswered = false,
    className,
    cardClassName,
    headerClassName,
    contentClassName,
    timestampClassName,
    senderClassName,
    iconClassName,
    detailsClassName,
    artifactsClassName,
    proseClassName,
    messageStyleOverrides,
    StoreLinkComponent,
    CollectionLinkComponent,
    feedbackAgentRunId,
}: MessageItemProps) {
    const [showDetails, setShowDetails] = useState(false);
    const { t } = useUITranslation();
    const isProposalPaused = useIsProposalPaused(message);
    const { client } = useUserSession();
    const toast = useToast();
    const urlCache = useArtifactUrlCache();
    const { openImage } = useImageLightbox();
    const { router } = useRouterContext();
    // Use refs to avoid triggering effect re-runs when these stable values are accessed
    const clientRef = useRef(client);
    clientRef.current = client;
    const urlCacheRef = useRef(urlCache);
    urlCacheRef.current = urlCache;
    const { renderContent: exportContent, isDownloading: isExportingFile } = useDownloadFile({ client, toast });

    // A run can end with its COMPLETE message and still have failed: it is shown as an error, not as a success.
    const isFailedEnd = message.type === AgentMessageType.COMPLETE && getMessageOutcome(message) === 'failed';

    // Unified style resolution: merge MESSAGE_STYLES base, flat className props, and per-type overrides.
    // Priority (lowest → highest): base MESSAGE_STYLES → flat props → overrides.default → overrides[type]
    const resolvedStyle = useMemo(() => {
        const base = isFailedEnd
            ? { ...MESSAGE_STYLES[AgentMessageType.ERROR], sender: 'Failed' }
            : MESSAGE_STYLES[message.type] || MESSAGE_STYLES.default;
        const defaultOverrides = messageStyleOverrides?.default;
        const typeOverrides = messageStyleOverrides?.[isFailedEnd ? AgentMessageType.ERROR : message.type];

        return {
            ...base,
            ...defaultOverrides,
            ...typeOverrides,
            ...mergeClassNames(
                base,
                {
                    className,
                    cardClassName,
                    headerClassName,
                    contentClassName,
                    timestampClassName,
                    senderClassName,
                    iconClassName,
                    detailsClassName,
                    artifactsClassName,
                    proseClassName,
                },
                defaultOverrides,
                typeOverrides,
            ),
        };
    }, [
        message.type,
        isFailedEnd,
        messageStyleOverrides,
        className,
        cardClassName,
        headerClassName,
        contentClassName,
        timestampClassName,
        senderClassName,
        iconClassName,
        detailsClassName,
        artifactsClassName,
        proseClassName,
    ]);

    // We don't have access to thinkingMessageIndex here, so each message keeps a random one.
    const [thinkingMessageIndex] = useState(() => Math.floor(Math.random() * THINKING_MESSAGE_KEYS.length));

    // PERFORMANCE: Memoize message content extraction - only recalculates when message changes
    const messageContent = useMemo(() => {
        let content = '';

        if (message.message) {
            // Check if message.message is an object
            if (typeof message.message === 'object') {
                // Use JSONView for objects - we'll need to stringify it for now
                content = JSON.stringify(message.message, null, 2);
            } else if (message.message.trim) {
                content = message.message.trim();
            } else {
                // Fallback for other non-string, non-object cases
                content = String(message.message);
            }
        }

        // Replace %thinking_message% placeholder with a thinking message
        if (typeof content === 'string' && content.includes('%thinking_message%')) {
            content = content.replace(/%thinking_message%/g, t(THINKING_MESSAGE_KEYS[thinkingMessageIndex]));
        }

        return content;
    }, [message.message, thinkingMessageIndex, t]);

    const parsedUserAttachments = useMemo(
        () => (message.type === AgentMessageType.QUESTION ? parseUserMessageAttachments(messageContent) : null),
        [messageContent, message.type],
    );

    const visibleMessageContent = parsedUserAttachments?.body ?? messageContent;
    const messageAttachments = parsedUserAttachments?.attachments ?? [];
    const editingAction = useMemo(
        () =>
            message.type === AgentMessageType.QUESTION
                ? parseMarkdownEditingAction(message.details?.editing_action)
                : undefined,
        [message.details, message.type],
    );

    // An answer's located citations (the citation finaliser attaches them to its details).
    const answerCitations = answerCitationsOf(message);
    // PERFORMANCE: Memoize processed content - expensive regex operations only run when messageContent changes
    const processedContent = useMemo(() => {
        if (!visibleMessageContent) return '';
        const processed = processContentForMarkdown(
            visibleMessageContent,
            message.type,
            typeof message.message === 'string' ? message.message : undefined,
        );
        return answerCitations && typeof processed === 'string'
            ? linkCitationMarkers(processed, answerCitations)
            : processed;
    }, [visibleMessageContent, message.type, message.message, answerCitations]);

    // Copy message content to clipboard
    const copyToClipboard = () => {
        const content = messageContent || '';
        const detailsContent =
            typeof message.details === 'string'
                ? message.details
                : message.details
                  ? JSON.stringify(message.details, null, 2)
                  : '';

        const textToCopy = [content, detailsContent ? `\n\n${t('agent.copiedDetails')}\n${detailsContent}` : '']
            .join('')
            .trim();

        navigator.clipboard.writeText(textToCopy).then(() => {
            toast({
                status: 'success',
                title: t('agent.copiedToClipboard'),
                duration: 2000,
            });
        });
    };

    // Export message content to PDF or DOCX
    const exportToFormat = async (format: MarkdownRenditionFormat) => {
        const content = typeof messageContent === 'string' ? messageContent : '';

        if (!content.trim()) {
            toast({
                status: 'error',
                title: t('agent.noContentToExport'),
                duration: 2000,
            });
            return;
        }

        const title = `Message ${dayjs(message.timestamp).format('YYYY-MM-DD HH-mm-ss')}`;
        await exportContent(content, {
            format,
            title,
            artifactRunId: runId,
        });
    };

    // Check if message has exportable content (markdown text)
    const hasExportableContent = typeof messageContent === 'string' && messageContent.trim().length > 0;

    // UX config for REQUEST_INPUT messages (narrowed const so it stays typed inside the JSX closures below)
    const askUserUx = hasRequestInputUx(message) ? getRequestInputUx(message, t) : undefined;
    const requestInputForm = requestInputFormFor(
        message,
        onSendMessage &&
            ((text, response) => sendRequestInputResponse(onSendMessage, message, text, undefined, response)),
    );
    // Where nothing can be sent, a question that has a form shows its whole text, which lists the fields.
    const isReadOnlyForm = !requestInputForm && getRequestInputFields(message) !== undefined;
    const hasSelectableAskUserOptions = isAskUserOptions(askUserUx?.options) && askUserUx.options.length > 0;

    // PERFORMANCE: Memoize markdown components to prevent MarkdownRenderer remounts
    const markdownComponents = useMemo(() => {
        const Anchor = createAgentMarkdownAnchor({
            StoreLinkComponent,
            CollectionLinkComponent,
            // Carry the active account (`a`) & project (`p`) params on internal routes so
            // copy-link / open-in-new-tab preserve the current tenant.
            addStickyParams: (href: string) => router.getTopRouter().navigator.addStickyParams(href),
        });
        return {
            a: withCitationChips(Anchor, answerCitations),
            img: ({ node, ref, ...props }: { node?: unknown; ref?: unknown; src?: string; alt?: string }) => (
                <MarkdownImage {...props} onOpen={openImage} />
            ),
        };
    }, [openImage, StoreLinkComponent, CollectionLinkComponent, router, answerCitations]);

    // Render content with markdown support - all messages now rendered as markdown
    const renderContent = (content: string | object) => {
        // Handle object content (JSON)
        if (typeof content === 'object') {
            return (
                <pre className="text-xs font-mono whitespace-pre-wrap overflow-x-auto bg-muted p-2 rounded text-foreground">
                    {JSON.stringify(content, null, 2)}
                </pre>
            );
        }

        // Handle string content with markdown - content is already processed
        const runId = message.workflow_run_id;
        const respondToProposal =
            onSendMessage && !isProposalPaused
                ? (response: string) => sendProposalResponse(onSendMessage, message, response)
                : undefined;

        if (!runId && typeof content === 'string' && content.includes('artifact:')) {
            console.warn('[MessageItem] message contains artifact references but workflow_run_id is missing!', {
                type: message.type,
                workflow_run_id: message.workflow_run_id,
                hasArtifact: content.includes('artifact:'),
            });
        }

        return (
            <div
                className={cn(
                    'vprose prose  prose-p:leading-relaxed prose-p:my-3 prose-headings:font-semibold prose-headings:tracking-normal prose-headings:mt-6 prose-headings:mb-3 prose-h1:text-xl prose-h2:text-lg prose-h3:text-base prose-li:my-1 prose-ul:my-3 prose-ol:my-3 prose-table:my-5 prose-pre:my-4 prose-hr:my-6 max-w-none overflow-x-auto text-[15px] wrap-break-word compact:text-sm',
                    resolvedStyle.proseClassName,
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
                    {content as string}
                </MarkdownRenderer>
            </div>
        );
    };

    // Resolve artifacts from tool details (e.g. execute_shell.outputFiles)
    const [artifactLinks, setArtifactLinks] = useState<
        { displayName: string; artifactPath: string; url: string; isImage: boolean }[]
    >([]);

    const runId = message.workflow_run_id;
    const details = message.details;
    // Check both outputFiles (from execute_shell) and files (from tool results like dashboard tools)
    const outputFiles = details?.outputFiles ?? details?.files;

    useEffect(() => {
        const loadArtifacts = async () => {
            if (!runId || !Array.isArray(outputFiles) || outputFiles.length === 0) {
                setArtifactLinks([]);
                return;
            }

            const currentClient = clientRef.current;
            const currentUrlCache = urlCacheRef.current;

            try {
                const entries = await Promise.all(
                    outputFiles.map(async (name: unknown) => {
                        if (typeof name !== 'string' || !name.trim()) return null;
                        const trimmed = name.trim();
                        // Strip artifact: protocol prefix to get the artifact-relative path
                        const artifactPath = trimmed.startsWith('artifact:') ? trimmed.slice(9) : trimmed;

                        const ext = artifactPath.split('.').pop()?.toLowerCase() || '';
                        const imageExtensions = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'svg']);
                        const isImage = imageExtensions.has(ext);
                        const disposition = isImage ? 'inline' : 'attachment';

                        try {
                            // Use cache if available
                            const cacheKey = getArtifactCacheKey(runId, artifactPath, disposition);
                            let url: string;

                            if (currentUrlCache) {
                                url = await currentUrlCache.getOrFetch(cacheKey, async () => {
                                    const result = await currentClient.files.getArtifactDownloadUrl(
                                        runId,
                                        artifactPath,
                                        disposition,
                                    );
                                    return result.url;
                                });
                            } else {
                                const result = await currentClient.files.getArtifactDownloadUrl(
                                    runId,
                                    artifactPath,
                                    disposition,
                                );
                                url = result.url;
                            }

                            return {
                                displayName: trimmed,
                                artifactPath,
                                url,
                                isImage,
                            };
                        } catch (err) {
                            console.error(`Failed to resolve artifact URL for ${artifactPath}`, err);
                            return null;
                        }
                    }),
                );

                setArtifactLinks(
                    entries.filter(
                        (e): e is { displayName: string; artifactPath: string; url: string; isImage: boolean } => !!e,
                    ),
                );
            } catch (error) {
                console.error('Error loading artifact URLs from message details', error);
                setArtifactLinks([]);
            }
        };

        void loadArtifacts();
    }, [runId, outputFiles]);

    const workstreamId = getWorkstreamId(message);
    const { Icon } = resolvedStyle;

    // Render icon - show pulsating animation for active messages
    const renderIcon = () => {
        if (showPulsatingCircle) {
            return <PulsatingCircle size="sm" color="blue" />;
        }
        return <Icon className={`size-4 ${resolvedStyle.iconColor}`} />;
    };

    return (
        <div className={cn('w-full max-w-full', resolvedStyle.className)}>
            <div
                className={cn(
                    'group border-s-4 bg-card text-card-foreground mb-4 w-full max-w-full overflow-hidden',
                    resolvedStyle.borderColor,
                    resolvedStyle.cardClassName,
                )}
                data-workstream-id={workstreamId}
            >
                {/* Compact header */}
                <div className={cn('flex items-center justify-between px-4 py-1.5', resolvedStyle.headerClassName)}>
                    <div className="flex items-center gap-1.5">
                        <div className={cn(showPulsatingCircle ? 'animate-fadeIn' : '', resolvedStyle.iconClassName)}>
                            {renderIcon()}
                        </div>
                        <span className={cn('text-xs font-medium text-muted', resolvedStyle.senderClassName)}>
                            {SENDER_I18N_KEYS[resolvedStyle.sender]
                                ? t(SENDER_I18N_KEYS[resolvedStyle.sender])
                                : resolvedStyle.sender}
                        </span>
                        {workstreamId !== 'main' && workstreamId !== 'all' && (
                            <Badge variant="default" className="text-xs text-muted ms-1">
                                {workstreamId}
                            </Badge>
                        )}
                    </div>
                    <div className="flex items-center gap-1.5 print:hidden">
                        <MessageDeliveryStatus message={message} />
                        <span className={cn('text-[11px] text-muted/70', resolvedStyle.timestampClassName)}>
                            {dayjs(message.timestamp).format('HH:mm:ss')}
                        </span>
                        <Button
                            variant="ghost"
                            size="xs"
                            onClick={copyToClipboard}
                            className="text-muted/50 hover:text-muted h-5 w-5 p-0"
                            title={t('agent.copyMessage')}
                        >
                            <CopyIcon className="size-3" />
                        </Button>
                        {hasExportableContent && (
                            <Dropdown
                                trigger={
                                    <Button
                                        variant="ghost"
                                        size="xs"
                                        className="text-muted/50 hover:text-muted h-5 w-5 p-0"
                                        title={t('agent.exportMessage')}
                                        disabled={isExportingFile}
                                    >
                                        <Download className={`size-3 ${isExportingFile ? 'animate-pulse' : ''}`} />
                                    </Button>
                                }
                            >
                                <MenuItem onClick={() => exportToFormat(MarkdownRenditionFormat.pdf)}>
                                    {t('agent.exportAsPdf')}
                                </MenuItem>
                                <MenuItem onClick={() => exportToFormat(MarkdownRenditionFormat.docx)}>
                                    {t('agent.exportAsWord')}
                                </MenuItem>
                            </Dropdown>
                        )}
                    </div>
                </div>

                {/* Message content */}
                <div
                    className={cn(
                        'px-4 pb-3 bg-card text-card-foreground overflow-hidden',
                        resolvedStyle.contentClassName,
                    )}
                >
                    {/* Check for REQUEST_INPUT with UX config - render AskUserWidget instead of plain text */}
                    {askUserUx ? (
                        <AskUserWidget
                            question={
                                requestInputForm || isToolApprovalRequestInput(message)
                                    ? getRequestInputDisplayText(message, t)
                                    : typeof messageContent === 'string'
                                      ? messageContent
                                      : ''
                            }
                            options={hasSelectableAskUserOptions ? askUserUx.options : undefined}
                            variant={askUserUx.variant}
                            multiSelect={askUserUx.multiSelect}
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
                            allowFreeResponse={
                                !isReadOnlyForm && (!hasSelectableAskUserOptions || !!askUserUx.free_response)
                            }
                            placeholder={
                                askUserUx.free_response?.placeholder ??
                                (requestInputForm ? t('agent.typeDifferentResponse') : undefined)
                            }
                            submitLabel={askUserUx.free_response?.submit_label}
                            onSubmit={(value) =>
                                sendRequestInputResponse(
                                    onSendMessage,
                                    message,
                                    value,
                                    askUserUx.free_response?.metadata,
                                )
                            }
                            body={requestInputForm ?? toolApprovalArgumentsFor(message)}
                            extraActions={toolApprovalEditActionFor(
                                message,
                                onSendMessage
                                    ? (text, metadata) =>
                                          sendRequestInputResponse(onSendMessage, message, text, metadata)
                                    : undefined,
                            )}
                            hideBorder
                            compact
                            answered={requestInputAnswered}
                        />
                    ) : editingAction ? (
                        <DocumentEditingActionCard action={editingAction} />
                    ) : (
                        visibleMessageContent && (
                            <div
                                className="message-content wrap-break-word w-full"
                                style={{ overflowWrap: 'anywhere', wordBreak: 'break-word' }}
                            >
                                {renderContent(processedContent || visibleMessageContent)}
                            </div>
                        )
                    )}

                    {feedbackAgentRunId && isAgentMessageRatable(message) && (
                        <AgentRunFeedback
                            agentRunId={feedbackAgentRunId}
                            messageId={agentMessageFeedbackId(message)}
                            tone="inline"
                            className="mt-2 -ms-1.5 print:hidden"
                        />
                    )}

                    {messageAttachments.length > 0 && (
                        <AttachmentPreviewList
                            items={messageAttachments}
                            artifactRunId={runId}
                            onOpenArtifact={onOpenArtifact}
                            variant="message"
                            className={cn(visibleMessageContent && 'mt-3')}
                            StoreLinkComponent={StoreLinkComponent}
                            CollectionLinkComponent={CollectionLinkComponent}
                        />
                    )}

                    {/* Auto-surfaced artifacts from tool details (e.g. execute_shell.outputFiles) */}
                    {artifactLinks.length > 0 && (
                        <div className={cn('mt-3 text-xs', resolvedStyle.artifactsClassName)}>
                            <div className="font-medium text-muted mb-1">{t('agent.artifacts')}</div>

                            {/* Inline previews for image artifacts */}
                            {artifactLinks.some((a) => a.isImage) && (
                                <div className="mb-2 flex flex-wrap gap-3">
                                    {artifactLinks
                                        .filter((a) => a.isImage)
                                        .map(({ displayName, artifactPath, url }) => (
                                            <Button
                                                variant="unstyled"
                                                key={`${artifactPath}-preview`}
                                                className="max-w-xs cursor-pointer text-start p-0"
                                                onClick={() => openImage(url, displayName)}
                                                aria-label={displayName}
                                            >
                                                <img
                                                    src={url}
                                                    alt={displayName}
                                                    className="max-w-full h-auto rounded-lg shadow-sm hover:shadow-md transition-shadow"
                                                />
                                                <div className="mt-1 text-[11px] text-muted truncate">
                                                    {displayName}
                                                </div>
                                            </Button>
                                        ))}
                                </div>
                            )}

                            {/* Buttons for all artifacts (files and images) */}
                            <div className="flex flex-wrap gap-2 print:hidden">
                                {artifactLinks.map(({ displayName, artifactPath, url }) => (
                                    <Button
                                        key={artifactPath + url}
                                        variant="outline"
                                        size="xs"
                                        className="px-2 py-1 text-xs"
                                        onClick={() => {
                                            if (/\.md$/i.test(artifactPath) && onOpenArtifact) {
                                                onOpenArtifact(artifactPath);
                                                return;
                                            }
                                            window.open(url, '_blank');
                                        }}
                                        title={artifactPath}
                                    >
                                        {displayName}
                                    </Button>
                                ))}
                            </div>
                        </div>
                    )}

                    {/* Optional details section. Not on a tool approval prompt: the card shows the call's arguments,
                        and the rest of its details is the run's context-window usage, which says nothing to an
                        approver. */}
                    {message.details && !isToolApprovalRequestInput(message) && (
                        <div className={cn('mt-2 print:hidden', resolvedStyle.detailsClassName)}>
                            <Button
                                variant="unstyled"
                                onClick={() => setShowDetails(!showDetails)}
                                className="text-[11px] text-muted flex items-center"
                            >
                                {showDetails ? t('agent.hideDetails') : t('agent.showDetails')}
                                <svg
                                    xmlns="http://www.w3.org/2000/svg"
                                    className={`h-3 w-3 ms-1 transition-transform ${showDetails ? 'rotate-180' : ''}`}
                                    fill="none"
                                    viewBox="0 0 24 24"
                                    stroke="currentColor"
                                    aria-hidden="true"
                                >
                                    <path
                                        strokeLinecap="round"
                                        strokeLinejoin="round"
                                        strokeWidth={2}
                                        d="M19 9l-7 7-7-7"
                                    />
                                </svg>
                            </Button>

                            {showDetails && (
                                <div className="mt-1 p-1.5 bg-muted border border-mixer-muted/40 rounded text-sm">
                                    {typeof message.details === 'string' ? (
                                        renderContent(message.details)
                                    ) : (
                                        <pre className="text-xs font-mono whitespace-pre-wrap overflow-x-auto bg-muted p-2 rounded text-muted">
                                            {JSON.stringify(message.details, null, 2)}
                                        </pre>
                                    )}
                                </div>
                            )}
                        </div>
                    )}
                </div>
            </div>
        </div>
    );
}

// Memoize the component to prevent unnecessary re-renders, while still allowing
// same-timestamp message/detail updates from streaming reconciliation to render.
const MessageItem = memo(MessageItemComponent, (prevProps, nextProps) => {
    return (
        prevProps.message.timestamp === nextProps.message.timestamp &&
        prevProps.message.type === nextProps.message.type &&
        prevProps.message.message === nextProps.message.message &&
        prevProps.message.details === nextProps.message.details &&
        prevProps.message.workstream_id === nextProps.message.workstream_id &&
        prevProps.message.workflow_run_id === nextProps.message.workflow_run_id &&
        prevProps.showPulsatingCircle === nextProps.showPulsatingCircle &&
        prevProps.onSendMessage === nextProps.onSendMessage &&
        prevProps.onOpenArtifact === nextProps.onOpenArtifact &&
        prevProps.requestInputAnswered === nextProps.requestInputAnswered &&
        prevProps.messageStyleOverrides === nextProps.messageStyleOverrides &&
        MESSAGE_ITEM_CLASS_NAME_KEYS.every((key) => prevProps[key] === nextProps[key])
    );
});

export default MessageItem;
