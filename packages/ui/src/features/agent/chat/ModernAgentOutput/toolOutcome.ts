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
