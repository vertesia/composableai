import type { useUITranslation } from '@vertesia/ui/i18n';

type Translate = ReturnType<typeof useUITranslation>['t'];

/** The agent runtime starts the error of a call with this when the call was sent but its reply was lost. */
const UNKNOWN_OUTCOME_PREFIX = 'tool_outcome_unknown:';

/** True for a failed call that was sent but whose reply was lost: it may have taken effect. */
export function isToolOutcomeUnknown(details: Record<string, unknown> | undefined): boolean {
    return (
        details?.tool_status === 'error' &&
        typeof details.observation === 'string' &&
        details.observation.startsWith(UNKNOWN_OUTCOME_PREFIX)
    );
}

/** Why a call did not run, read from the approval fields of its message. */
export type ToolNotRunReason = 'declined' | 'reviewer_denied' | 'timeout' | 'not_allowed' | 'interrupted' | 'cancelled';

export function getToolNotRunReason(details: Record<string, unknown> | undefined): ToolNotRunReason | undefined {
    // The origin tells apart what `approval_decision` calls "denied", and is alone when no user could be asked.
    if (details?.approval_origin === 'user_interrupted') return 'interrupted';
    if (details?.approval_origin === 'unattended_denied') return 'not_allowed';
    switch (details?.approval_decision) {
        case 'denied':
        case 'denied_with_feedback':
            return 'declined';
        case 'timeout':
            return 'timeout';
        case 'reviewer_denied':
            return 'reviewer_denied';
        case 'cancelled_after_denial':
            return 'cancelled';
        default:
            return undefined;
    }
}

export function getToolNotRunLabel(reason: ToolNotRunReason, t: Translate): string {
    switch (reason) {
        case 'declined':
            return t('agent.toolOutcome.declined');
        case 'reviewer_denied':
            return t('agent.toolOutcome.reviewerDenied');
        case 'timeout':
            return t('agent.toolOutcome.timeout');
        case 'not_allowed':
            return t('agent.toolOutcome.notAllowed');
        case 'interrupted':
            return t('agent.toolOutcome.interrupted');
        case 'cancelled':
            return t('agent.toolOutcome.cancelled');
    }
}

/** False when nobody refused this call: a message came instead of an answer, or another call was not approved. */
export function isToolRefused(reason: ToolNotRunReason): boolean {
    return reason !== 'interrupted' && reason !== 'cancelled';
}
