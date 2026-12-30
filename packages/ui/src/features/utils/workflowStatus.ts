import { WorkflowExecutionStatus } from '@vertesia/common';
import { i18nInstance, NAMESPACE } from '@vertesia/ui/i18n';
import type { TFunction } from 'i18next';

/**
 * Get the semantic color class for a workflow execution status.
 */
export function getWorkflowStatusColor(status?: WorkflowExecutionStatus): string {
    switch (status) {
        case WorkflowExecutionStatus.RUNNING:
            return 'text-info';
        case WorkflowExecutionStatus.COMPLETED:
            return 'text-success';
        case WorkflowExecutionStatus.FAILED:
            return 'text-destructive';
        case WorkflowExecutionStatus.TERMINATED:
        case WorkflowExecutionStatus.CANCELED:
            return 'text-attention';
        default:
            return 'text-muted';
    }
}

/**
 * Get a human-readable name for a workflow execution status.
 */
export function getWorkflowStatusName(status?: WorkflowExecutionStatus): string {
    const t = i18nInstance.getFixedT(null, NAMESPACE);
    switch (status) {
        case WorkflowExecutionStatus.RUNNING:
            return t('agent.running');
        case WorkflowExecutionStatus.COMPLETED:
            return t('agent.completed');
        case WorkflowExecutionStatus.FAILED:
            return t('agent.failed');
        case WorkflowExecutionStatus.CONTINUED_AS_NEW:
            return t('workflowStatus.continuedAsNew');
        case WorkflowExecutionStatus.TERMINATED:
            return t('agent.terminated');
        case WorkflowExecutionStatus.TIMED_OUT:
            return t('workflowStatus.timedOut');
        case WorkflowExecutionStatus.CANCELED:
            return t('agent.canceled');
        default:
            return t('store.unknown');
    }
}

const STATUS_TEXTS: Record<string, string> = {
    CREATED: 'store.objectStatus.created',
    PROCESSING: 'store.objectStatus.processing',
    RUNNING: 'agent.running',
    COMPLETED: 'agent.completed',
    FAILED: 'agent.failed',
    CANCELED: 'agent.canceled',
    CANCELLED: 'agent.canceled',
    TERMINATED: 'agent.terminated',
    TIMED_OUT: 'workflowStatus.timedOut',
    CONTINUED_AS_NEW: 'workflowStatus.continuedAsNew',
};

/** The status of a run that the server names, such as `TIMED_OUT` or `completed`, for the reader. An unknown one stays as it is. */
export function workflowStatusText(status: string, t: TFunction): string {
    const key = STATUS_TEXTS[status.toUpperCase()];
    return key ? t(key) : status;
}
