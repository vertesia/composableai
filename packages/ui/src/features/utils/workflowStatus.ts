import { WorkflowExecutionStatus } from '@vertesia/common';
import { i18nInstance, NAMESPACE } from '@vertesia/ui/i18n';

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
