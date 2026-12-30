import {
    type AgentMessage,
    AgentMessageType,
    type AgentResourceReference,
    getResourcesFromMessage,
} from '@vertesia/common';
import { Button, cn, onActivateKey, useToast } from '@vertesia/ui/core';
import { useUITranslation } from '@vertesia/ui/i18n';
import { useUserSession } from '@vertesia/ui/session';
import { MarkdownRenderer } from '@vertesia/ui/widgets';
import { AlertCircle, AlertTriangle, Bot, CheckCircle, ChevronDown, ChevronRight, CopyIcon } from 'lucide-react';
import { memo, useEffect, useMemo, useRef, useState } from 'react';
import dayjs from '../../../../core/utils/dayjs.js';
import { PulsatingCircle } from '../AnimatedThinkingDots';
import { useImageLightbox } from '../ImageLightbox';
import { getArtifactCacheKey, useArtifactUrlCache } from '../useArtifactUrlCache.js';
import { LaunchedWorkstreamLink } from './LaunchedWorkstreamLink.js';
import { mergeToolCallDetails } from './mergeToolCallDetails';
import { ResourceChipList } from './ResourceChip';
import { getListedToolDetails } from './toolDetailFields.js';
import { getToolNotRunLabel, getToolNotRunReason, isToolOutcomeUnknown, isToolRefused } from './toolOutcome.js';
import type { ToolExecutionStatus } from './utils';

type Translate = ReturnType<typeof useUITranslation>['t'];

interface ToolProgressDetail {
    message: string;
    status?: ToolExecutionStatus;
    timestamp?: number | string;
}

/** Convert snake_case or camelCase key to a readable label */
function formatDetailKey(key: string): string {
    return key
        .replace(/_/g, ' ')
        .replace(/([a-z])([A-Z])/g, '$1 $2')
        .replace(/^./, (c) => c.toUpperCase());
}

function getProgressDetails(details: Record<string, unknown> | undefined): ToolProgressDetail[] {
    const value = details?.progress_messages;
    if (!Array.isArray(value)) return [];
    return value.flatMap((entry): ToolProgressDetail[] => {
        if (!entry || typeof entry !== 'object') return [];
        const item = entry as Record<string, unknown>;
        const message = typeof item.message === 'string' ? item.message.trim() : '';
        if (!message) return [];
        const status = typeof item.status === 'string' ? (item.status as ToolExecutionStatus) : undefined;
        const timestamp =
            typeof item.timestamp === 'number' || typeof item.timestamp === 'string' ? item.timestamp : undefined;
        return [{ message, status, timestamp }];
    });
}

function getProgressDetailKey(item: ToolProgressDetail): string {
    return ['progress', item.timestamp ?? 'no-time', item.status ?? 'status', item.message].join(':');
}

function getToolMessageKey(message: AgentMessage): string {
    const details = message.details as Record<string, unknown> | undefined;
    const toolRunId = typeof details?.tool_run_id === 'string' ? details.tool_run_id : undefined;
    if (toolRunId) return `tool-run:${toolRunId}`;

    const activityGroupId = typeof details?.activity_group_id === 'string' ? details.activity_group_id : undefined;
    const toolUseId = typeof details?.tool_use_id === 'string' ? details.tool_use_id : undefined;
    if (activityGroupId || toolUseId) {
        return `tool:${activityGroupId ?? 'no-activity'}:${toolUseId ?? 'no-use'}`;
    }

    return [
        'message',
        message.workstream_id ?? 'main',
        message.type,
        message.timestamp,
        getMessageActivity(message),
    ].join(':');
}

function areMessagesRenderEqual(prevMessage: AgentMessage, nextMessage: AgentMessage): boolean {
    return (
        prevMessage.timestamp === nextMessage.timestamp &&
        prevMessage.type === nextMessage.type &&
        prevMessage.message === nextMessage.message &&
        prevMessage.details === nextMessage.details &&
        prevMessage.workstream_id === nextMessage.workstream_id &&
        prevMessage.workflow_run_id === nextMessage.workflow_run_id
    );
}

/** Badge color per status */
function statusBadgeClass(status?: ToolExecutionStatus): string {
    switch (status) {
        case 'completed':
            return 'bg-success text-success border-success';
        case 'running':
            return 'bg-info text-info border-info';
        case 'error':
            return 'bg-destructive text-destructive border-destructive';
        case 'warning':
            return 'bg-attention text-attention border-attention';
        default:
            return '';
    }
}

const STATUS_BADGE_CLASS = 'text-[10px] px-1.5 py-0.5 rounded-md border font-medium';
/** A long label wraps, to leave room for the text of the row. */
const OUTCOME_BADGE_CLASS = 'shrink-0 max-w-40';

/** Shown on a closed row too: the user may have to check what the call did, or see that it did not run. */
function ToolOutcomeBadge({ details }: { details: Record<string, unknown> | undefined }) {
    const { t } = useUITranslation();
    const notRunReason = getToolNotRunReason(details);
    if (notRunReason) {
        const color = isToolRefused(notRunReason)
            ? statusBadgeClass('error')
            : 'bg-muted text-foreground border-border';
        return (
            <span className={cn(STATUS_BADGE_CLASS, OUTCOME_BADGE_CLASS, color)}>
                {getToolNotRunLabel(notRunReason, t)}
            </span>
        );
    }
    if (!isToolOutcomeUnknown(details)) return null;
    return (
        <span className={cn(STATUS_BADGE_CLASS, OUTCOME_BADGE_CLASS, statusBadgeClass('warning'))}>
            {t('agent.toolOutcome.unknown')}
        </span>
    );
}

/** The outcome of a call when it has one to tell, else its status. */
function ToolStatusBadge({ details }: { details: Record<string, unknown> | undefined }) {
    const { t } = useUITranslation();
    if (isToolOutcomeUnknown(details) || getToolNotRunReason(details)) return <ToolOutcomeBadge details={details} />;
    const status = details?.tool_status as ToolExecutionStatus | undefined;
    if (!status) return null;
    return (
        <span className={cn(STATUS_BADGE_CLASS, statusBadgeClass(status))}>
            {t(`agent.toolStatus.${status}`, status)}
        </span>
    );
}

function ToolOutcomeHelp({ details }: { details: Record<string, unknown> | undefined }) {
    const { t } = useUITranslation();
    if (!isToolOutcomeUnknown(details)) return null;
    return <div className="mb-2 text-xs text-attention">{t('agent.toolOutcome.unknownHelp')}</div>;
}

export interface ToolCallGroupProps {
    messages: AgentMessage[];
    showPulsatingCircle?: boolean;
    toolRunId?: string;
    toolStatus?: ToolExecutionStatus;
    /** LLM reasoning text from the preceding message, shown as the group header */
    preambleText?: string;
    /** The preceding AgentMessage that was consumed as preamble (for key/timestamp) */
    preambleMessage?: AgentMessage;
    /** Additional className for the root container */
    rootClassName?: string;
    /** Additional className for the header row */
    headerClassName?: string;
    /** Additional className for the sender label */
    senderClassName?: string;
    /** Additional className for the tool summary text */
    toolSummaryClassName?: string;
    /** Additional className for the tool name badge */
    toolBadgeClassName?: string;
    /** Additional className for individual item wrappers */
    itemClassName?: string;
    /** Additional className for item header rows */
    itemHeaderClassName?: string;
    /** Additional className for expanded item content */
    itemContentClassName?: string;
}

/** className overrides for ToolCallGroup — subset of ToolCallGroupProps containing only className props. */
export type ToolCallGroupClassNames = Partial<
    Pick<
        ToolCallGroupProps,
        | 'rootClassName'
        | 'headerClassName'
        | 'senderClassName'
        | 'toolSummaryClassName'
        | 'toolBadgeClassName'
        | 'itemClassName'
        | 'itemHeaderClassName'
        | 'itemContentClassName'
    >
>;

/**
 * Merge messages within a tool group by tool_run_id.
 * Running + completed messages for the same tool_run_id are collapsed into
 * a single visual item: the running message provides display text (message_to_human),
 * while the completed message provides status, files, and observation.
 */
function mergeByToolRunId(messages: AgentMessage[]): AgentMessage[] {
    const byRunId = new Map<string, AgentMessage[]>();
    const result: AgentMessage[] = [];

    for (const msg of messages) {
        const runId = msg.details?.tool_run_id as string | undefined;
        if (runId) {
            if (!byRunId.has(runId)) {
                byRunId.set(runId, []);
            }
            byRunId.get(runId)?.push(msg);
        } else {
            result.push(msg);
        }
    }

    // For each tool_run_id group, merge into one message
    for (const [_runId, msgs] of byRunId) {
        if (msgs.length <= 1) {
            result.push(...msgs);
            continue;
        }

        // Sort by timestamp: earliest first
        msgs.sort((a, b) => {
            const ta = typeof a.timestamp === 'number' ? a.timestamp : new Date(a.timestamp).getTime();
            const tb = typeof b.timestamp === 'number' ? b.timestamp : new Date(b.timestamp).getTime();
            return ta - tb;
        });

        // Take the last message as the base (has final status), but prefer
        // message text from the start/progress messages for the display body.
        const base = msgs[msgs.length - 1];
        const startMsg = msgs.find((m) => m.details?.tool_event === 'started');
        const runningMsg = msgs.find((m) => m.details?.tool_status === 'running');
        const textSource = startMsg ?? runningMsg ?? msgs.find((m) => m.message?.trim());
        const messageToHuman =
            typeof textSource?.details?.message_to_human === 'string' ? textSource.details.message_to_human : undefined;
        const displayMessage = messageToHuman || textSource?.message || base.message;
        const progressMessages = msgs
            .filter((msg) => msg.details?.tool_event === 'progress' && msg.message?.trim())
            .map((msg) => ({
                message: msg.message.trim(),
                status: msg.details?.tool_status as ToolExecutionStatus | undefined,
                timestamp: msg.timestamp,
            }));
        const mergedDetails = mergeToolCallDetails(msgs);
        if (progressMessages.length > 0) {
            mergedDetails.progress_messages = progressMessages;
        }

        result.push({
            ...base,
            message: displayMessage,
            details: mergedDetails,
        });
    }

    // Re-sort by timestamp to maintain chronological order
    result.sort((a, b) => {
        const ta = typeof a.timestamp === 'number' ? a.timestamp : new Date(a.timestamp).getTime();
        const tb = typeof b.timestamp === 'number' ? b.timestamp : new Date(b.timestamp).getTime();
        return ta - tb;
    });

    return result;
}

interface ToolCallItemClassNames {
    toolBadgeClassName?: string;
    itemClassName?: string;
    itemHeaderClassName?: string;
    itemContentClassName?: string;
}

interface ToolCallItemProps {
    message: AgentMessage;
    isExpanded: boolean;
    onToggle: () => void;
    artifactRunId?: string;
    classNames?: ToolCallItemClassNames;
}

// Helper to check if URL is an image
const isImageUrl = (url: string) => /\.(png|jpg|jpeg|gif|webp|svg)(\?|$)/i.test(url);

// Component to render files (images inline, others as links)
function FileDisplay({ files, className: fileClassName }: { files: string[]; className?: string }) {
    const { t } = useUITranslation();
    const { openImage } = useImageLightbox();

    if (!files || files.length === 0) return null;

    return (
        <div className={cn('mt-2 flex flex-wrap gap-2', fileClassName)}>
            {files.map((file) => {
                const fileName = file.split('/').pop()?.split('?')[0] || t('agent.unnamedFile');
                if (isImageUrl(file)) {
                    return (
                        <Button
                            variant="unstyled"
                            key={file}
                            className="cursor-pointer p-0"
                            onClick={() => openImage(file, fileName)}
                            title={t('agent.clickToEnlarge')}
                            aria-label={fileName}
                        >
                            <img
                                src={file}
                                alt={fileName}
                                className="max-w-[300px] max-h-[200px] rounded border hover:opacity-80 transition-opacity hover:shadow-lg"
                            />
                        </Button>
                    );
                }
                return (
                    <a
                        key={file}
                        href={file}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 px-2 py-1 bg-muted rounded text-xs hover:bg-muted/80"
                    >
                        📎 {fileName}
                    </a>
                );
            })}
        </div>
    );
}

// Helper to get files from tool details (checks both files and outputFiles)
const getFilesFromDetails = (
    details: { files?: string[]; outputFiles?: string[]; [key: string]: unknown } | undefined,
): string[] | undefined => {
    if (!details) return undefined;
    const files = details.files ?? details.outputFiles;
    return Array.isArray(files) ? files : undefined;
};

const TOOL_BADGE_CLASS = 'text-[10px] px-1.5 py-0.5 rounded-md bg-done text-done border border-done font-medium';
const ASSISTANT_BADGE_CLASS =
    'text-[10px] px-1.5 py-0.5 rounded-md bg-muted text-foreground border border-border font-medium';

const isToolPreambleMessage = (message: AgentMessage): boolean => {
    const details = message.details as { display_role?: string } | undefined;
    return message.type === AgentMessageType.THOUGHT && details?.display_role === 'tool_preamble';
};

/** The tool of the message, or the kind of the message. The same in every language. */
const getMessageActivity = (message: AgentMessage): string => {
    const details = message.details as { tool?: string } | undefined;
    if (isToolPreambleMessage(message)) return 'assistant';
    if (details?.tool) return details.tool;

    switch (message.type) {
        case AgentMessageType.UPDATE:
            return 'update';
        case AgentMessageType.WARNING:
            return 'warning';
        case AgentMessageType.ERROR:
            return 'error';
        case AgentMessageType.SYSTEM:
            return 'system';
        default:
            return 'activity';
    }
};

const ACTIVITY_LABEL_KEYS: Record<string, string> = {
    assistant: 'agent.activityLabel.assistant',
    update: 'agent.activityLabel.update',
    warning: 'agent.toolStatus.warning',
    error: 'agent.toolStatus.error',
    system: 'agent.activityLabel.system',
    activity: 'agent.activityLabel.activity',
};

const getMessageActivityLabel = (message: AgentMessage, t: Translate): string => {
    const activity = getMessageActivity(message);
    const isTool = !isToolPreambleMessage(message) && Boolean(message.details?.tool);
    return isTool ? activity : t(ACTIVITY_LABEL_KEYS[activity]);
};

const getMessageBadgeClass = (message: AgentMessage): string => {
    return isToolPreambleMessage(message) ? ASSISTANT_BADGE_CLASS : TOOL_BADGE_CLASS;
};

function ToolCallItem({ message, isExpanded, onToggle, artifactRunId, classNames = {} }: ToolCallItemProps) {
    const { t } = useUITranslation();
    const [resolvedFiles, setResolvedFiles] = useState<string[]>([]);
    const toast = useToast();
    const { client } = useUserSession();
    const urlCache = useArtifactUrlCache();
    // PERFORMANCE: Use refs to avoid triggering effect re-runs when these stable values change identity
    const clientRef = useRef(client);
    clientRef.current = client;
    const urlCacheRef = useRef(urlCache);
    urlCacheRef.current = urlCache;

    const details = message.details as
        | { tool?: string; files?: string[]; outputFiles?: string[]; [key: string]: unknown }
        | undefined;
    const toolName = getMessageActivityLabel(message, t);
    const badgeClass = getMessageBadgeClass(message);
    const files = getFilesFromDetails(details);
    const messageContent = typeof message.message === 'string' ? message.message : '';

    // Resolve artifact paths to signed URLs
    useEffect(() => {
        if (!files || files.length === 0 || !artifactRunId) {
            setResolvedFiles([]);
            return;
        }

        let cancelled = false;
        const resolveFiles = async () => {
            const currentClient = clientRef.current;
            const currentUrlCache = urlCacheRef.current;
            const resolved = await Promise.all(
                files.map(async (file) => {
                    if (!file || typeof file !== 'string') return null;
                    // If it's already a full URL, return as-is
                    if (file.startsWith('http://') || file.startsWith('https://')) {
                        return file;
                    }
                    // Strip artifact: protocol prefix to get the artifact-relative path
                    const artifactPath = file.startsWith('artifact:') ? file.slice(9) : file;
                    const ext = artifactPath.split('.').pop()?.toLowerCase() || '';
                    const imageExtensions = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'svg']);
                    const isImage = imageExtensions.has(ext);
                    const disposition = isImage ? 'inline' : 'attachment';

                    try {
                        const cacheKey = getArtifactCacheKey(artifactRunId, artifactPath, disposition);
                        if (currentUrlCache) {
                            return await currentUrlCache.getOrFetch(cacheKey, async () => {
                                const result = await currentClient.files.getArtifactDownloadUrl(
                                    artifactRunId,
                                    artifactPath,
                                    disposition,
                                );
                                return result.url;
                            });
                        } else {
                            const result = await currentClient.files.getArtifactDownloadUrl(
                                artifactRunId,
                                artifactPath,
                                disposition,
                            );
                            return result.url;
                        }
                    } catch (err) {
                        console.error(`Failed to resolve artifact URL for ${artifactPath}`, err);
                        return null;
                    }
                }),
            );
            if (!cancelled) {
                setResolvedFiles(resolved.filter((f): f is string => !!f));
            }
        };
        void resolveFiles();
        return () => {
            cancelled = true;
        };
    }, [files, artifactRunId]);

    // Separate image files from other files for inline preview
    const imageFiles = resolvedFiles.filter((f) => isImageUrl(f));
    const nonImageFiles = resolvedFiles.filter((f) => !isImageUrl(f));

    const copyToClipboard = () => {
        const textToCopy = [
            messageContent,
            details ? `\n\n${t('agent.copiedDetails')}\n${JSON.stringify(details, null, 2)}` : '',
        ]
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

    return (
        <div className={cn('border-b border-border last:border-b-0', classNames.itemClassName)}>
            {/* Collapsed header - always visible */}
            {/* biome-ignore lint/a11y/useSemanticElements: header contains nested Buttons (copy); button-in-button is invalid HTML so role="button" on a div is the pragmatic choice. */}
            <div
                role="button"
                tabIndex={0}
                className={cn(
                    'flex items-start justify-between px-3 py-2 cursor-pointer hover:bg-muted transition-colors',
                    classNames.itemHeaderClassName,
                )}
                onClick={onToggle}
                onKeyDown={onActivateKey(onToggle)}
            >
                <div className="flex items-start gap-2 flex-1 min-w-0">
                    <div className="shrink-0 pt-0.5">
                        {isExpanded ? (
                            <ChevronDown className="size-3 text-muted" />
                        ) : (
                            <ChevronRight className="size-3 text-muted cn-rtl-flip" />
                        )}
                    </div>
                    <div className="flex-1 min-w-0">
                        {/* Primary: Message text */}
                        {messageContent ? (
                            <span className="text-xs text-foreground line-clamp-2">{messageContent}</span>
                        ) : (
                            <span className="text-xs text-muted italic">
                                {t('agent.activityWithName', { name: toolName })}
                            </span>
                        )}
                    </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                    {/* Tool name badge on the right */}
                    {!isExpanded && <ToolOutcomeBadge details={details as Record<string, unknown> | undefined} />}
                    {!isExpanded && <span className={cn(badgeClass, classNames.toolBadgeClassName)}>{toolName}</span>}
                    <Button
                        variant="ghost"
                        size="xs"
                        onClick={(e) => {
                            e.stopPropagation();
                            copyToClipboard();
                        }}
                        className="text-muted opacity-0 group-hover:opacity-100 transition-opacity"
                        title={t('agent.copyMessage')}
                    >
                        <CopyIcon className="size-3" />
                    </Button>
                </div>
            </div>

            {/* Always show images inline, regardless of expanded state */}
            {imageFiles.length > 0 && (
                <div className="px-3 pb-1.5">
                    <FileDisplay files={imageFiles} />
                </div>
            )}

            {/* Expanded content — shows tool metadata, key params, then raw details */}
            {isExpanded &&
                (() => {
                    const interestingDetails = getListedToolDetails(details as Record<string, unknown> | undefined);
                    const progressDetails = getProgressDetails(details as Record<string, unknown> | undefined);
                    return (
                        <div className={cn('px-4 py-2 bg-muted/40', classNames.itemContentClassName)}>
                            {/* Badges row: tool name + status + timestamp */}
                            <div className="flex items-center gap-2 mb-2 flex-wrap">
                                <span className={cn(badgeClass, classNames.toolBadgeClassName)}>{toolName}</span>
                                <ToolStatusBadge details={details as Record<string, unknown> | undefined} />
                                <span className="text-[10px] text-muted/70">
                                    {dayjs(message.timestamp).format('HH:mm:ss')}
                                </span>
                                <LaunchedWorkstreamLink toolUseId={details?.tool_use_id} />
                            </div>

                            <ToolOutcomeHelp details={details as Record<string, unknown> | undefined} />

                            {/* Key parameters */}
                            {interestingDetails.length > 0 && (
                                <div className="mb-2 space-y-0.5">
                                    {interestingDetails.map(([key, value]) => (
                                        <div key={key} className="flex gap-1.5 text-xs">
                                            <span className="text-muted font-medium shrink-0">
                                                {formatDetailKey(key)}:
                                            </span>
                                            <span className="text-foreground break-all">
                                                {typeof value === 'object' ? JSON.stringify(value) : String(value)}
                                            </span>
                                        </div>
                                    ))}
                                </div>
                            )}

                            {details?.input_truncated === true && (
                                <div className="mb-2 text-xs text-muted">{t('agent.toolArgumentsShortened')}</div>
                            )}

                            {progressDetails.length > 0 && (
                                <div className="mb-2 space-y-1">
                                    <div className="text-[10px] uppercase tracking-wide text-muted/70 font-medium">
                                        {t('agent.progress')}
                                    </div>
                                    {progressDetails.map((item) => (
                                        <div key={getProgressDetailKey(item)} className="text-xs text-muted">
                                            {item.timestamp && (
                                                <span className="me-1 text-muted/60">
                                                    {dayjs(item.timestamp).format('HH:mm:ss')}
                                                </span>
                                            )}
                                            <span>{item.message}</span>
                                        </div>
                                    ))}
                                </div>
                            )}

                            {/* Show observation from details if available and different from header text */}
                            {(() => {
                                const observation =
                                    typeof details?.observation === 'string' ? details.observation : undefined;
                                if (observation && observation !== messageContent) {
                                    return (
                                        <div className="vprose prose  prose-p:leading-relaxed prose-p:my-1.5 max-w-none text-sm">
                                            <MarkdownRenderer artifactRunId={artifactRunId}>
                                                {observation}
                                            </MarkdownRenderer>
                                        </div>
                                    );
                                }
                                return null;
                            })()}

                            {/* Non-image files display */}
                            {nonImageFiles.length > 0 && <FileDisplay files={nonImageFiles} />}
                        </div>
                    );
                })()}
        </div>
    );
}

// Component for resolving and displaying non-image files from a collapsed tool message
// Note: Images are shown at the group level by GroupImageDisplay, so this only shows other files
function CollapsedItemFiles({ files, artifactRunId }: { files: string[] | undefined; artifactRunId?: string }) {
    const [resolvedFiles, setResolvedFiles] = useState<string[]>([]);
    const { client } = useUserSession();
    const urlCache = useArtifactUrlCache();
    const clientRef = useRef(client);
    clientRef.current = client;
    const urlCacheRef = useRef(urlCache);
    urlCacheRef.current = urlCache;

    useEffect(() => {
        if (!files || files.length === 0 || !artifactRunId) {
            setResolvedFiles([]);
            return;
        }

        let cancelled = false;
        const resolveFiles = async () => {
            const currentClient = clientRef.current;
            const currentUrlCache = urlCacheRef.current;
            const resolved = await Promise.all(
                files.map(async (file) => {
                    if (!file || typeof file !== 'string') return null;

                    // Strip artifact: protocol prefix to get the artifact-relative path
                    const artifactPath = file.startsWith('artifact:') ? file.slice(9) : file;

                    // Skip image files - they're shown at the group level
                    const ext = artifactPath.split('.').pop()?.toLowerCase() || '';
                    const imageExtensions = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'svg']);
                    if (imageExtensions.has(ext)) return null;

                    if (artifactPath.startsWith('http://') || artifactPath.startsWith('https://')) {
                        return artifactPath;
                    }

                    try {
                        const cacheKey = getArtifactCacheKey(artifactRunId, artifactPath, 'attachment');
                        if (currentUrlCache) {
                            return await currentUrlCache.getOrFetch(cacheKey, async () => {
                                const result = await currentClient.files.getArtifactDownloadUrl(
                                    artifactRunId,
                                    artifactPath,
                                    'attachment',
                                );
                                return result.url;
                            });
                        } else {
                            const result = await currentClient.files.getArtifactDownloadUrl(
                                artifactRunId,
                                artifactPath,
                                'attachment',
                            );
                            return result.url;
                        }
                    } catch (err) {
                        console.error(`Failed to resolve artifact URL for ${artifactPath}`, err);
                        return null;
                    }
                }),
            );
            if (!cancelled) {
                setResolvedFiles(resolved.filter((f): f is string => !!f));
            }
        };
        void resolveFiles();
        return () => {
            cancelled = true;
        };
    }, [files, artifactRunId]);

    // Only show non-image files (images are shown at group level)
    if (resolvedFiles.length === 0) return null;

    return (
        <div className="ps-4 pe-2 pb-1.5">
            <FileDisplay files={resolvedFiles} />
        </div>
    );
}

// Component to show images from the most recent tool call prominently at the top
function GroupImageDisplay({ messages, artifactRunId }: { messages: AgentMessage[]; artifactRunId?: string }) {
    const [resolvedImages, setResolvedImages] = useState<string[]>([]);
    const { client } = useUserSession();
    const urlCache = useArtifactUrlCache();
    const clientRef = useRef(client);
    clientRef.current = client;
    const urlCacheRef = useRef(urlCache);
    urlCacheRef.current = urlCache;

    // Only show files from the last (most recent) message in the group
    useEffect(() => {
        if (!artifactRunId || messages.length === 0) {
            setResolvedImages([]);
            return;
        }

        // Get files from only the last message (most recent tool output)
        const lastMessage = messages[messages.length - 1];
        const details = lastMessage.details as { files?: string[]; outputFiles?: string[] } | undefined;
        const files = getFilesFromDetails(details);

        if (!files || files.length === 0) {
            setResolvedImages([]);
            return;
        }

        let cancelled = false;
        const resolveFiles = async () => {
            const currentClient = clientRef.current;
            const currentUrlCache = urlCacheRef.current;
            const resolved = await Promise.all(
                files.map(async (file) => {
                    if (!file || typeof file !== 'string') return null;

                    // Strip artifact: protocol prefix to get the artifact-relative path
                    const artifactPath = file.startsWith('artifact:') ? file.slice(9) : file;

                    // Check if it's an image file
                    const ext = artifactPath.split('.').pop()?.toLowerCase() || '';
                    const imageExtensions = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'svg']);
                    if (!imageExtensions.has(ext)) return null;

                    // If it's already a full URL, return as-is
                    if (artifactPath.startsWith('http://') || artifactPath.startsWith('https://')) {
                        return artifactPath;
                    }

                    try {
                        const cacheKey = getArtifactCacheKey(artifactRunId, artifactPath, 'inline');
                        if (currentUrlCache) {
                            return await currentUrlCache.getOrFetch(cacheKey, async () => {
                                const result = await currentClient.files.getArtifactDownloadUrl(
                                    artifactRunId,
                                    artifactPath,
                                    'inline',
                                );
                                return result.url;
                            });
                        } else {
                            const result = await currentClient.files.getArtifactDownloadUrl(
                                artifactRunId,
                                artifactPath,
                                'inline',
                            );
                            return result.url;
                        }
                    } catch (err) {
                        console.error(`Failed to resolve artifact URL for ${artifactPath}`, err);
                        return null;
                    }
                }),
            );
            if (!cancelled) {
                setResolvedImages(resolved.filter((f): f is string => !!f));
            }
        };
        void resolveFiles();
        return () => {
            cancelled = true;
        };
    }, [messages, artifactRunId]);

    if (resolvedImages.length === 0) return null;

    return (
        <div className="px-3 py-1.5 border-b border-border">
            <FileDisplay files={resolvedImages} />
        </div>
    );
}

function ToolCallGroupComponent({
    messages: rawMessages,
    showPulsatingCircle = false,
    toolRunId: _toolRunId,
    toolStatus,
    preambleText,
    preambleMessage: _preambleMessage,
    rootClassName,
    headerClassName,
    senderClassName,
    toolSummaryClassName,
    toolBadgeClassName,
    itemClassName,
    itemHeaderClassName,
    itemContentClassName,
}: ToolCallGroupProps) {
    // Merge messages sharing the same tool_run_id into single visual items
    const messages = useMemo(() => mergeByToolRunId(rawMessages), [rawMessages]);
    const messageKeys = useMemo(() => messages.map(getToolMessageKey), [messages]);

    const [isCollapsed, setIsCollapsed] = useState(true);
    const [expandedItems, setExpandedItems] = useState<Set<string>>(new Set());
    const [animatingItems, setAnimatingItems] = useState<Set<string>>(new Set());
    const previousKeysRef = useRef<string[]>(messageKeys);
    const { t } = useUITranslation();
    const toast = useToast();

    // Extract workflow_run_id from messages (any message in the group should have it)
    const artifactRunId = messages.find((m) => m.workflow_run_id)?.workflow_run_id ?? messages[0]?.workflow_run_id;

    // Aggregate resource references across the whole group so deep links stay visible even when the
    // group is collapsed (mirrors how group images/files are surfaced at the group level).
    const groupResources = useMemo(() => {
        const seen = new Set<string>();
        const out: AgentResourceReference[] = [];
        for (const m of messages) {
            for (const ref of getResourcesFromMessage(m)) {
                const key = `${ref.type}:${ref.id}:${ref.action}`;
                if (!seen.has(key)) {
                    seen.add(key);
                    out.push(ref);
                }
            }
        }
        return out;
    }, [messages]);

    // Render status indicator based on tool execution status
    const renderStatusIndicator = () => {
        // Only pulse for the currently active/latest group
        if (showPulsatingCircle) {
            return <PulsatingCircle size="sm" color="blue" />;
        }
        if (toolStatus === 'running') {
            return <span className="size-2 rounded-full bg-primary inline-block" />;
        }
        if (toolStatus === 'completed') {
            return <CheckCircle className="size-4 text-success" />;
        }
        if (toolStatus === 'error') {
            return <AlertCircle className="size-4 text-destructive" />;
        }
        if (toolStatus === 'warning') {
            return <AlertTriangle className="size-4 text-attention" />;
        }
        return <Bot className="size-4 text-done" />;
    };

    // Get border color based on status
    const getBorderColor = () => {
        if (toolStatus === 'completed') return 'border-s-success';
        if (toolStatus === 'error') return 'border-s-destructive';
        if (toolStatus === 'warning') return 'border-s-attention';
        return 'border-s-done';
    };

    // Animate new messages when they're added
    useEffect(() => {
        const previousKeys = previousKeysRef.current;
        const previousKeySet = new Set(previousKeys);
        const newKeys = messageKeys.filter((key) => !previousKeySet.has(key));

        if (newKeys.length > 0) {
            setAnimatingItems(new Set(newKeys));

            // Clear animation after it completes
            const timer = setTimeout(() => {
                setAnimatingItems(new Set());
            }, 500);

            previousKeysRef.current = messageKeys;
            return () => clearTimeout(timer);
        }

        previousKeysRef.current = messageKeys;
    }, [messageKeys]);

    const firstMessage = messages[0];
    const lastMessage = messages[messages.length - 1];
    const firstTimestamp = firstMessage.timestamp;
    const lastTimestamp = lastMessage.timestamp;

    // Get tool names for summary
    const toolNames = messages.map((m) => getMessageActivityLabel(m, t));

    const uniqueToolCount = new Set(toolNames).size;
    const toolSummary =
        uniqueToolCount === 1
            ? `${messages.length}× ${toolNames[0]}`
            : t('agent.activityUpdateCount', { count: messages.length });

    const toggleItem = (itemKey: string) => {
        setExpandedItems((prev) => {
            const next = new Set(prev);
            if (next.has(itemKey)) {
                next.delete(itemKey);
            } else {
                next.add(itemKey);
            }
            return next;
        });
    };

    const copyAllToClipboard = () => {
        const allContent = messages
            .map((m) => {
                const details = m.details as { tool?: string; [key: string]: unknown } | undefined;
                return `[${getMessageActivityLabel(m, t)}] ${m.message || ''}\n${details ? JSON.stringify(details, null, 2) : ''}`;
            })
            .join('\n\n---\n\n');

        navigator.clipboard.writeText(allContent).then(() => {
            toast({
                status: 'success',
                title: t('agent.copiedAllToolCalls'),
                duration: 2000,
            });
        });
    };

    return (
        <div
            className={cn(
                'border-s-4 overflow-hidden bg-card text-card-foreground mb-4',
                getBorderColor(),
                rootClassName,
            )}
        >
            {/* Compact header */}
            {/* biome-ignore lint/a11y/useSemanticElements: header contains nested Buttons; button-in-button is invalid HTML so role="button" on a div is the pragmatic choice. */}
            <div
                role="button"
                tabIndex={0}
                aria-expanded={!isCollapsed}
                className={cn(
                    'flex items-center justify-between px-4 py-1.5 cursor-pointer hover:bg-muted transition-colors',
                    headerClassName,
                )}
                onClick={() => setIsCollapsed(!isCollapsed)}
                onKeyDown={onActivateKey(() => setIsCollapsed(!isCollapsed))}
            >
                <div className="flex items-center gap-1 flex-1 min-w-0">
                    {renderStatusIndicator()}
                    {preambleText ? (
                        <span
                            className={cn('text-xs text-foreground line-clamp-2 flex-1 min-w-0', toolSummaryClassName)}
                        >
                            {preambleText}
                        </span>
                    ) : (
                        <>
                            <span className={cn('text-xs font-medium text-muted', senderClassName)}>
                                {t('agent.sender.agent')}
                            </span>
                            <span className={cn('text-xs text-done font-medium', toolSummaryClassName)}>
                                {toolSummary}
                            </span>
                        </>
                    )}
                    {isCollapsed ? (
                        <ChevronRight className="size-3 text-muted shrink-0 cn-rtl-flip" />
                    ) : (
                        <ChevronDown className="size-3 text-muted shrink-0" />
                    )}
                </div>

                <div className="flex items-center gap-1 shrink-0">
                    {preambleText && (
                        <span className={cn('text-[10px] text-done font-medium', toolSummaryClassName)}>
                            {toolSummary}
                        </span>
                    )}
                    <span className="text-[11px] text-muted/70">
                        {dayjs(firstTimestamp).format('HH:mm:ss')}
                        {messages.length > 1 && ` - ${dayjs(lastTimestamp).format('HH:mm:ss')}`}
                    </span>
                    <Button
                        variant="ghost"
                        size="xs"
                        onClick={(e) => {
                            e.stopPropagation();
                            copyAllToClipboard();
                        }}
                        className="text-muted/50 hover:text-muted h-5 w-5 p-0"
                        title={t('agent.copyAllToolCalls')}
                    >
                        <CopyIcon className="size-3" />
                    </Button>
                </div>
            </div>

            {/* Show all images from the group prominently at the top */}
            <GroupImageDisplay messages={messages} artifactRunId={artifactRunId} />

            {/* Deep links to resources created/updated/deleted in this group, independent of expansion state. */}
            {groupResources.length > 0 && (
                <div className="px-4 pt-1 pb-2">
                    <ResourceChipList resources={groupResources} workflowRunId={artifactRunId} />
                </div>
            )}

            {/* Collapsed summary - show tool calls as single-line rows with expand option */}
            {isCollapsed && (
                <div className="px-3 py-0.5 space-y-0">
                    {messages.map((m, idx) => {
                        const itemKey = messageKeys[idx] ?? getToolMessageKey(m);
                        const details = m.details as
                            | {
                                  tool?: string;
                                  tool_use_id?: string;
                                  files?: string[];
                                  outputFiles?: string[];
                                  observation?: string;
                                  input_truncated?: boolean;
                              }
                            | undefined;
                        const toolName = getMessageActivityLabel(m, t);
                        const badgeClass = getMessageBadgeClass(m);
                        const fullMessage = typeof m.message === 'string' ? m.message : '';
                        const isAnimating = animatingItems.has(itemKey);
                        const isItemExpanded = expandedItems.has(itemKey);
                        const files = getFilesFromDetails(details);

                        return (
                            <div
                                key={itemKey}
                                className={cn('border-b border-border last:border-b-0', itemClassName)}
                                style={{
                                    opacity: isAnimating ? 0 : 1,
                                    transform: isAnimating ? 'translateX(-10px)' : 'translateX(0)',
                                    transition: 'opacity 0.3s ease-out, transform 0.3s ease-out',
                                    transitionDelay: `${(idx - (messages.length - animatingItems.size)) * 100}ms`,
                                    animation: isAnimating ? 'slideInFade 0.4s ease-out forwards' : 'none',
                                    animationDelay: `${(idx - (messages.length - animatingItems.size)) * 100}ms`,
                                }}
                            >
                                {/* Row header - clickable to expand */}
                                {/* biome-ignore lint/a11y/useSemanticElements: header contains nested Buttons; button-in-button is invalid HTML so role="button" on a div is the pragmatic choice. */}
                                <div
                                    role="button"
                                    tabIndex={0}
                                    aria-expanded={isItemExpanded}
                                    className={cn(
                                        'flex items-start gap-2 py-1.5 text-xs cursor-pointer hover:bg-muted',
                                        itemHeaderClassName,
                                    )}
                                    onClick={() => toggleItem(itemKey)}
                                    onKeyDown={onActivateKey(() => toggleItem(itemKey))}
                                    title={fullMessage}
                                >
                                    <div className="shrink-0 pt-0.5">
                                        {isItemExpanded ? (
                                            <ChevronDown className="size-3 text-muted" />
                                        ) : (
                                            <ChevronRight className="size-3 text-muted cn-rtl-flip" />
                                        )}
                                    </div>
                                    <div className="flex-1 min-w-0">
                                        {/* Primary: Message text */}
                                        {fullMessage ? (
                                            <span className="text-foreground line-clamp-2">{fullMessage}</span>
                                        ) : (
                                            <span className="text-muted italic">
                                                {t('agent.activityWithName', { name: toolName })}
                                            </span>
                                        )}
                                    </div>
                                    {/* Tool name badge on the right */}
                                    {!isItemExpanded && (
                                        <ToolOutcomeBadge details={details as Record<string, unknown> | undefined} />
                                    )}
                                    {!isItemExpanded && (
                                        <span className={cn(badgeClass, 'shrink-0', toolBadgeClassName)}>
                                            {toolName}
                                        </span>
                                    )}
                                </div>
                                {/* Always show images inline with resolved URLs */}
                                <CollapsedItemFiles files={files} artifactRunId={artifactRunId} />
                                {/* Expanded content — tool metadata + key params + raw details */}
                                {isItemExpanded &&
                                    (() => {
                                        const interestingDetails = getListedToolDetails(
                                            details as Record<string, unknown> | undefined,
                                        );
                                        const progressDetails = getProgressDetails(
                                            details as Record<string, unknown> | undefined,
                                        );
                                        return (
                                            <div className={cn('ps-5 pe-3 pb-2 text-sm', itemContentClassName)}>
                                                {/* Badges row: tool name + status + timestamp */}
                                                <div className="flex items-center gap-2 mb-1.5 flex-wrap">
                                                    <span className={cn(badgeClass, toolBadgeClassName)}>
                                                        {toolName}
                                                    </span>
                                                    <ToolStatusBadge
                                                        details={details as Record<string, unknown> | undefined}
                                                    />
                                                    <span className="text-[10px] text-muted/70">
                                                        {dayjs(m.timestamp).format('HH:mm:ss')}
                                                    </span>
                                                    <LaunchedWorkstreamLink toolUseId={details?.tool_use_id} />
                                                </div>

                                                <ToolOutcomeHelp
                                                    details={details as Record<string, unknown> | undefined}
                                                />

                                                {/* Key parameters */}
                                                {interestingDetails.length > 0 && (
                                                    <div className="mb-1.5 space-y-0.5">
                                                        {interestingDetails.map(([key, value]) => (
                                                            <div key={key} className="flex gap-1.5 text-xs">
                                                                <span className="text-muted font-medium shrink-0">
                                                                    {formatDetailKey(key)}:
                                                                </span>
                                                                <span className="text-foreground break-all">
                                                                    {typeof value === 'object'
                                                                        ? JSON.stringify(value)
                                                                        : String(value)}
                                                                </span>
                                                            </div>
                                                        ))}
                                                    </div>
                                                )}

                                                {details?.input_truncated === true && (
                                                    <div className="mb-1.5 text-xs text-muted">
                                                        {t('agent.toolArgumentsShortened')}
                                                    </div>
                                                )}

                                                {progressDetails.length > 0 && (
                                                    <div className="mb-1.5 space-y-1">
                                                        <div className="text-[10px] uppercase tracking-wide text-muted/70 font-medium">
                                                            {t('agent.progress')}
                                                        </div>
                                                        {progressDetails.map((item) => (
                                                            <div
                                                                key={getProgressDetailKey(item)}
                                                                className="text-xs text-muted"
                                                            >
                                                                {item.timestamp && (
                                                                    <span className="me-1 text-muted/60">
                                                                        {dayjs(item.timestamp).format('HH:mm:ss')}
                                                                    </span>
                                                                )}
                                                                <span>{item.message}</span>
                                                            </div>
                                                        ))}
                                                    </div>
                                                )}

                                                {/* Show observation from details if different from header text */}
                                                {(() => {
                                                    const observation =
                                                        typeof details?.observation === 'string'
                                                            ? details.observation
                                                            : undefined;
                                                    if (observation && observation !== fullMessage) {
                                                        return (
                                                            <div className="vprose prose  prose-p:leading-relaxed prose-p:my-1.5 max-w-none text-sm">
                                                                <MarkdownRenderer artifactRunId={artifactRunId}>
                                                                    {observation}
                                                                </MarkdownRenderer>
                                                            </div>
                                                        );
                                                    }
                                                    return null;
                                                })()}
                                            </div>
                                        );
                                    })()}
                            </div>
                        );
                    })}
                </div>
            )}

            {/* Keyframes for slide-in animation */}
            <style>{`
                @keyframes slideInFade {
                    from {
                        opacity: 0;
                        transform: translateX(-10px);
                    }
                    to {
                        opacity: 1;
                        transform: translateX(0);
                    }
                }
            `}</style>

            {/* Expanded view - individual tool calls */}
            {!isCollapsed && (
                <div className="group">
                    {messages.map((message, index) => {
                        const itemKey = messageKeys[index] ?? getToolMessageKey(message);
                        return (
                            <ToolCallItem
                                key={itemKey}
                                message={message}
                                isExpanded={expandedItems.has(itemKey)}
                                onToggle={() => toggleItem(itemKey)}
                                artifactRunId={artifactRunId}
                                classNames={{
                                    toolBadgeClassName,
                                    itemClassName,
                                    itemHeaderClassName,
                                    itemContentClassName,
                                }}
                            />
                        );
                    })}
                </div>
            )}
        </div>
    );
}

// Memoize to prevent unnecessary re-renders
const ToolCallGroup = memo(ToolCallGroupComponent, (prevProps, nextProps) => {
    if (prevProps.messages.length !== nextProps.messages.length) return false;
    if (prevProps.showPulsatingCircle !== nextProps.showPulsatingCircle) return false;
    if (prevProps.toolRunId !== nextProps.toolRunId) return false;
    if (prevProps.toolStatus !== nextProps.toolStatus) return false;
    if (prevProps.preambleText !== nextProps.preambleText) return false;
    if (prevProps.rootClassName !== nextProps.rootClassName) return false;
    if (prevProps.headerClassName !== nextProps.headerClassName) return false;
    if (prevProps.senderClassName !== nextProps.senderClassName) return false;
    if (prevProps.toolSummaryClassName !== nextProps.toolSummaryClassName) return false;
    if (prevProps.toolBadgeClassName !== nextProps.toolBadgeClassName) return false;
    if (prevProps.itemClassName !== nextProps.itemClassName) return false;
    if (prevProps.itemHeaderClassName !== nextProps.itemHeaderClassName) return false;
    if (prevProps.itemContentClassName !== nextProps.itemContentClassName) return false;
    return prevProps.messages.every((message, index) => areMessagesRenderEqual(message, nextProps.messages[index]));
});

export default ToolCallGroup;
