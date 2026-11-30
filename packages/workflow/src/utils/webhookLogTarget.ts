import { redactUrlForLog } from '@vertesia/common';

/**
 * A webhook URL as it may be logged: origin, path and query, with credential parameters (an `apiKey`, a
 * token, a signature) redacted and user info and fragment dropped. The rest of the query stays, because
 * a receiver's identifiers there (a document id) are what tie a failed delivery to the receiver's record.
 * Safe in workflow code as well as in activities.
 */
export function webhookLogTarget(url: string): string {
    return redactUrlForLog(url);
}
