/** Starts the observation of a call whose reply was lost, on messages stored before `tool_outcome` existed. */
const UNKNOWN_OUTCOME_PREFIX = 'tool_outcome_unknown:';

/** True for a call that was sent but whose reply was lost: it may have taken effect. */
export function isToolOutcomeUnknown(details: Record<string, unknown> | undefined): boolean {
    if (details?.tool_outcome === 'unknown') return true;
    return typeof details?.observation === 'string' && details.observation.startsWith(UNKNOWN_OUTCOME_PREFIX);
}
