import type { AgentMessage, BatchItemStatus, BatchProgressDetails } from '@vertesia/common';
import { Button, cn, onActivateKey, useToast } from '@vertesia/ui/core';
import { useLocaleFormat, useUITranslation } from '@vertesia/ui/i18n';
import { AlertCircle, CheckCircle, ChevronDown, ChevronRight, CopyIcon, Layers, Loader2 } from 'lucide-react';
import { memo, useState } from 'react';
import dayjs from '../../../../core/utils/dayjs.js';
import { PulsatingCircle } from '../AnimatedThinkingDots';

export interface BatchProgressPanelProps {
    message: AgentMessage;
    batchData: BatchProgressDetails;
    isRunning?: boolean;
    /** Additional className for the root container */
    className?: string;
    /** Additional className for the header row */
    headerClassName?: string;
    /** Additional className for the sender label */
    senderClassName?: string;
    /** Additional className for the progress bar section */
    progressBarClassName?: string;
    /** Additional className for the expanded item list */
    itemListClassName?: string;
    /** Additional className for individual item rows */
    itemClassName?: string;
    /** Additional className for the collapsed summary */
    summaryClassName?: string;
}

/** className overrides for BatchProgressPanel — subset of BatchProgressPanelProps containing only className props. */
export type BatchProgressPanelClassNames = Partial<
    Pick<
        BatchProgressPanelProps,
        | 'className'
        | 'headerClassName'
        | 'senderClassName'
        | 'progressBarClassName'
        | 'itemListClassName'
        | 'itemClassName'
        | 'summaryClassName'
    >
>;

function BatchProgressPanelComponent({
    message,
    batchData,
    isRunning = false,
    className,
    headerClassName,
    senderClassName,
    progressBarClassName,
    itemListClassName,
    itemClassName,
    summaryClassName,
}: BatchProgressPanelProps) {
    const [isExpanded, setIsExpanded] = useState(false);
    const toast = useToast();
    const { t } = useUITranslation();
    const { formatNumber } = useLocaleFormat();

    const { tool_name, total, completed, succeeded, failed, items, started_at, completed_at } = batchData;

    const progress = total > 0 ? (completed / total) * 100 : 0;
    const hasErrors = failed > 0;
    const isComplete = completed === total && !isRunning;

    // Determine overall status
    const getOverallStatus = () => {
        if (isRunning || !isComplete) return 'running';
        if (failed === total) return 'error';
        if (failed > 0) return 'warning';
        return 'completed';
    };

    const overallStatus = getOverallStatus();

    // Status indicator
    const renderStatusIndicator = () => {
        if (isRunning || !isComplete) {
            return <PulsatingCircle size="sm" color="blue" />;
        }
        if (overallStatus === 'completed') {
            return <CheckCircle className="size-4 text-success" />;
        }
        if (overallStatus === 'error' || overallStatus === 'warning') {
            return <AlertCircle className="size-4 text-destructive" />;
        }
        return <Layers className="size-4 text-done" />;
    };

    // Border color based on status
    const getBorderColor = () => {
        if (overallStatus === 'completed') return 'border-s-success';
        if (overallStatus === 'error') return 'border-s-destructive';
        if (overallStatus === 'warning') return 'border-s-attention';
        return 'border-s-info';
    };

    // Progress bar color
    const getProgressColor = () => {
        if (hasErrors) return 'bg-attention';
        if (isComplete) return 'bg-success';
        return 'bg-primary';
    };

    const copyToClipboard = () => {
        const content = JSON.stringify(batchData, null, 2);
        navigator.clipboard.writeText(content).then(() => {
            toast({
                status: 'success',
                title: t('agent.copiedBatchDetails'),
                duration: 2000,
            });
        });
    };

    const duration = completed_at ? completed_at - started_at : Date.now() - started_at;
    const formatSeconds = (ms: number) =>
        t('agent.durationSeconds', {
            seconds: formatNumber(ms / 1000, {
                minimumFractionDigits: 1,
                maximumFractionDigits: 1,
                useGrouping: false,
            }),
        });

    return (
        <div
            className={cn(
                'border-s-4 shadow-md overflow-hidden bg-card text-card-foreground mb-5',
                getBorderColor(),
                className,
            )}
        >
            {/* Header */}
            {/* biome-ignore lint/a11y/useSemanticElements: header contains nested Buttons (copy, etc.); button-in-button is invalid HTML so role="button" on a div is the pragmatic choice. */}
            <div
                role="button"
                tabIndex={0}
                aria-expanded={isExpanded}
                className={cn(
                    'flex items-center justify-between px-4 py-2 border-b border-border/80 bg-info cursor-pointer',
                    headerClassName,
                )}
                onClick={() => setIsExpanded(!isExpanded)}
                onKeyDown={onActivateKey(() => setIsExpanded(!isExpanded))}
            >
                <div className="flex items-center gap-2">
                    {renderStatusIndicator()}
                    <span className={cn('text-xs font-medium text-muted', senderClassName)}>{t('agent.batch')}</span>
                    <span className="text-xs text-info font-medium">{tool_name}</span>
                    <span className="text-xs text-muted">
                        {completed}/{total}
                    </span>
                    {isExpanded ? (
                        <ChevronDown className="size-3 text-muted" />
                    ) : (
                        <ChevronRight className="size-3 text-muted cn-rtl-flip" />
                    )}
                </div>

                <div className="flex items-center gap-2">
                    <span className="text-xs text-muted">{formatSeconds(duration)}</span>
                    <span className="text-xs text-muted">{dayjs(started_at).format('HH:mm:ss')}</span>
                    <Button
                        variant="ghost"
                        size="xs"
                        onClick={(e) => {
                            e.stopPropagation();
                            copyToClipboard();
                        }}
                        className="text-muted"
                        title={t('agent.copyBatchDetails')}
                    >
                        <CopyIcon className="size-3" />
                    </Button>
                </div>
            </div>

            {/* Progress bar */}
            <div className={cn('px-4 py-2 bg-muted/40', progressBarClassName)}>
                <div className="flex items-center gap-3">
                    <div className="flex-1 h-2 bg-muted rounded-full overflow-hidden">
                        <div
                            className={`h-full ${getProgressColor()} transition-all duration-300 ease-out`}
                            style={{ width: `${progress}%` }}
                        />
                    </div>
                    <div className="flex items-center gap-2 text-xs">
                        {succeeded > 0 && (
                            <span className="text-success flex items-center gap-1">
                                <CheckCircle className="size-3" />
                                {succeeded}
                            </span>
                        )}
                        {failed > 0 && (
                            <span className="text-destructive flex items-center gap-1">
                                <AlertCircle className="size-3" />
                                {failed}
                            </span>
                        )}
                        {isRunning && completed < total && (
                            <span className="text-info flex items-center gap-1">
                                <Loader2 className="size-3 animate-spin" />
                                {total - completed}
                            </span>
                        )}
                    </div>
                </div>
            </div>

            {/* Expanded item list */}
            {isExpanded && items.length > 0 && (
                <div className={cn('max-h-64 overflow-y-auto', itemListClassName)}>
                    {items.map((item: BatchItemStatus) => (
                        <div
                            key={item.id}
                            className={cn(
                                'flex items-center gap-2 px-4 py-1.5 text-xs border-b border-border last:border-b-0 hover:bg-muted',
                                itemClassName,
                            )}
                        >
                            {/* Status icon */}
                            <div className="w-4 shrink-0">
                                {item.status === 'success' && <CheckCircle className="size-3 text-success" />}
                                {item.status === 'error' && <AlertCircle className="size-3 text-destructive" />}
                                {item.status === 'running' && <Loader2 className="size-3 text-info animate-spin" />}
                                {item.status === 'pending' && (
                                    <div className="size-3 rounded-full border border-border" />
                                )}
                            </div>

                            {/* Item ID */}
                            <span className="font-mono text-muted w-24 truncate shrink-0" title={item.id}>
                                {item.id}
                            </span>

                            {/* Message */}
                            <span className="text-muted truncate flex-1" title={item.message}>
                                {item.message || (item.status === 'pending' ? t('agent.waiting') : '')}
                            </span>

                            {/* Duration */}
                            {item.duration_ms !== undefined && (
                                <span className="text-muted shrink-0">{formatSeconds(item.duration_ms)}</span>
                            )}
                        </div>
                    ))}
                </div>
            )}

            {/* Summary message if collapsed and has message */}
            {!isExpanded && message.message && (
                <div className={cn('px-4 py-2 text-xs text-muted', summaryClassName)}>{message.message}</div>
            )}
        </div>
    );
}

// Memoize to prevent unnecessary re-renders
const BatchProgressPanel = memo(BatchProgressPanelComponent, (prevProps, nextProps) => {
    if (prevProps.isRunning !== nextProps.isRunning) return false;
    if (prevProps.batchData.completed !== nextProps.batchData.completed) return false;
    if (prevProps.batchData.succeeded !== nextProps.batchData.succeeded) return false;
    if (prevProps.batchData.failed !== nextProps.batchData.failed) return false;
    return true;
});

export default BatchProgressPanel;
