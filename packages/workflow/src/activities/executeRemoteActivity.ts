import { ApplicationFailure, log } from '@temporalio/activity';
import type {
    DSLActivityExecutionPayload,
    RemoteActivityExecutionPayload,
    RemoteActivityExecutionResponse,
} from '@vertesia/common';
import { setupActivity } from '../dsl/setup/ActivityContext.js';
import { safeFetch, URLValidationError } from '../security/ssrf.js';

/**
 * Parameters for the executeRemoteActivity bridge activity.
 */
export interface ExecuteRemoteActivityParams {
    /** URL of the remote activity endpoint on the tool server */
    url: string;
    /** The activity name (unprefixed, as known by the tool server) */
    activity_name: string;
    /** The resolved parameters for the activity */
    params: Record<string, unknown>;
    /** App installation ID */
    app_install_id: string;
    /** App name */
    app_name: string;
    /** App installation settings */
    app_settings?: Record<string, unknown>;
}

/**
 * Bridge activity that executes a remote activity on a tool server via HTTP POST.
 *
 * This activity is called by the DSL workflow engine when a step's name matches
 * a remote activity (qualified as `app:<app_name>:<collection>:<activity>`). It POSTs a
 * `RemoteActivityExecutionPayload` to the tool server and returns the result.
 *
 * Network errors throw retryable errors (so Temporal retries).
 * Client errors (4xx) and activity-level errors throw non-retryable ApplicationFailure.
 * Server errors (5xx) throw retryable errors.
 */
export async function executeRemoteActivity(
    payload: DSLActivityExecutionPayload<ExecuteRemoteActivityParams>,
): Promise<unknown> {
    const ctx = await setupActivity<ExecuteRemoteActivityParams>(payload);
    const { params, runId, client } = ctx;
    const { url, activity_name, params: activityParams, app_install_id, app_settings } = params;

    // Validate the URL via Studio before forwarding the auth token
    try {
        await client.apps.validateUrl(url);
    } catch (e) {
        log.warn('URL validation blocked remote activity endpoint', {
            activity: activity_name,
            url,
            error: (e as Error).message,
        });
        throw ApplicationFailure.create({
            message: `Remote activity ${activity_name} blocked: ${(e as Error).message}`,
            nonRetryable: true,
        });
    }

    const executionPayload: RemoteActivityExecutionPayload = {
        activity_name,
        params: activityParams,
        metadata: {
            run_id: runId,
            app_install_id,
            app_settings,
            endpoints: payload.config
                ? {
                      studio: payload.config.studio_url,
                      store: payload.config.store_url,
                  }
                : undefined,
        },
    };

    let response: Response;
    try {
        response = await client.fetchWithTokenVersionRecovery(
            url,
            {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    Accept: 'application/json',
                    Authorization: `Bearer ${payload.auth_token}`,
                },
                body: JSON.stringify(executionPayload),
            },
            safeFetch,
        );
    } catch (err: unknown) {
        if (err instanceof URLValidationError) {
            log.warn('Redirect blocked on remote activity endpoint', {
                activity: activity_name,
                url,
                error: err.message,
            });
            throw ApplicationFailure.create({
                message: `Remote activity ${activity_name} blocked: ${err.message}`,
                nonRetryable: true,
            });
        }
        const message = err instanceof Error ? err.message : String(err);
        log.warn('Failed to reach remote activity endpoint', {
            error: message,
            activity: activity_name,
            endpoint: url,
            runId,
            app_install_id,
        });
        // Network-level failure — let Temporal retry
        throw new Error(
            `Failed to reach remote activity endpoint (activity: ${activity_name}, endpoint: ${url}): ${message}`,
            { cause: err },
        );
    }

    const responseText = await response.text();

    if (!response.ok) {
        let errorMessage = `HTTP ${response.status} ${response.statusText}`;
        try {
            const errorJson = JSON.parse(responseText) as RemoteActivityExecutionResponse;
            if (errorJson.error) {
                errorMessage = errorJson.error;
            }
        } catch {
            // Not JSON — use the status line
        }
        log.warn('Remote activity returned HTTP error', {
            activity: activity_name,
            endpoint: url,
            status: response.status,
            runId,
            app_install_id,
            responsePreview: responseText.slice(0, 500),
        });
        const msg = `Remote activity ${activity_name} failed: ${errorMessage}`;
        // 4xx errors are client/configuration errors — don't retry
        if (response.status >= 400 && response.status < 500) {
            throw ApplicationFailure.create({
                message: msg,
                nonRetryable: true,
            });
        }
        // 5xx errors are server errors — let Temporal retry
        throw new Error(msg);
    }

    let responseJson: RemoteActivityExecutionResponse;
    try {
        responseJson = JSON.parse(responseText);
    } catch {
        const preview = responseText.length > 200 ? `${responseText.slice(0, 200)}...` : responseText;
        log.warn('Invalid JSON response from remote activity', {
            activity: activity_name,
            endpoint: url,
            runId,
            app_install_id,
            responsePreview: preview,
        });
        throw ApplicationFailure.create({
            message: `Remote activity ${activity_name} returned invalid JSON: ${preview}`,
            nonRetryable: true,
        });
    }

    if (responseJson.is_error) {
        log.warn('Remote activity returned error', {
            activity: activity_name,
            endpoint: url,
            error: responseJson.error,
            runId,
            app_install_id,
        });
        throw ApplicationFailure.create({
            message: `Remote activity ${activity_name}: ${responseJson.error}`,
            nonRetryable: true,
        });
    }

    return responseJson.result;
}
