import { activityInfo, log } from '@temporalio/activity';
import type { VertesiaClient } from '@vertesia/client';
import type {
    DSLActivityExecutionPayload,
    DSLWorkflowExecutionPayload,
    Project,
    WorkflowExecutionPayload,
    WorkflowInputFile,
    WorkflowInputType,
} from '@vertesia/common';
import { DocumentNotFoundError, WorkflowExecutionError, WorkflowParamNotFoundError } from '../../errors.js';
import { activityWorkflowExecution } from '../../utils/activity-info.js';
import { getProjectFromToken } from '../../utils/auth.js';
import { getVertesiaClient } from '../../utils/client.js';
import { fetchCachedProject } from '../../utils/project-cache.js';
import { Vars } from '../vars.js';
import { getFetchProvider, registerFetchProviderFactory } from './fetch/index.js';
import { DocumentProvider, DocumentTypeProvider, InteractionRunProvider } from './fetch/providers.js';

registerFetchProviderFactory(DocumentProvider.ID, DocumentProvider.factory);
registerFetchProviderFactory(DocumentTypeProvider.ID, DocumentTypeProvider.factory);
registerFetchProviderFactory(InteractionRunProvider.ID, InteractionRunProvider.factory);

export class ActivityContext<ParamsT extends object> {
    client: VertesiaClient;
    _project?: Promise<Project | undefined>;

    constructor(
        public payload: DSLActivityExecutionPayload<ParamsT>,
        client: VertesiaClient,
        public params: ParamsT,
    ) {
        this.client = client;
        this.fetchProject = this.fetchProject.bind(this);
    }

    get objectIds() {
        return this.payload.objectIds;
    }

    get objectId() {
        const objectId = this.payload.objectIds?.[0];
        if (!objectId) {
            log.error('No objectId found in payload');
            throw new WorkflowParamNotFoundError(
                'objectIds[0]',
                (this.payload as WorkflowExecutionPayload as DSLWorkflowExecutionPayload).workflow,
            );
        }
        return objectId;
    }

    get activityInfo() {
        return activityInfo();
    }

    get runId() {
        const runId = activityWorkflowExecution().runId;
        if (!runId) {
            log.error('No runId found in activityInfo');
            throw new WorkflowParamNotFoundError(
                'runId',
                (this.payload as WorkflowExecutionPayload as DSLWorkflowExecutionPayload).workflow,
            );
        }
        return runId;
    }

    get workflowId() {
        const workflowId = activityWorkflowExecution().workflowId;
        if (!workflowId) {
            log.error('No workflowId found in activityInfo');
            throw new WorkflowParamNotFoundError(
                'workflowId',
                (this.payload as WorkflowExecutionPayload as DSLWorkflowExecutionPayload).workflow,
            );
        }
        return workflowId;
    }

    /**
     * Get the workflow input type (objectIds or files).
     * Defaults to 'objectIds' for backward compatibility with legacy format.
     */
    get inputType(): WorkflowInputType {
        return this.payload.input?.inputType || 'objectIds';
    }

    /**
     * Get the first file from the workflow input.
     * Only available when workflow input type is 'files'.
     * @throws {WorkflowExecutionError} If input type is not 'files'
     * @throws {WorkflowParamNotFoundError} If files array is empty
     */
    get file(): WorkflowInputFile {
        const input = this.payload.input;
        if (input?.inputType !== 'files') {
            throw new WorkflowExecutionError('Activity expects files but received objectIds');
        }
        // TypeScript now knows input is { inputType: 'files', files: WorkflowInputFile[] }
        const files = input.files;
        if (!files || files.length === 0) {
            log.error('No files found in payload');
            throw new WorkflowParamNotFoundError(
                'files[0]',
                (this.payload as WorkflowExecutionPayload as DSLWorkflowExecutionPayload).workflow,
            );
        }
        return files[0];
    }

    /**
     * Get all files from the workflow input.
     * Only available when workflow input type is 'files'.
     * @throws {WorkflowExecutionError} If input type is not 'files'
     */
    get files(): WorkflowInputFile[] {
        const input = this.payload.input;
        if (input?.inputType !== 'files') {
            throw new WorkflowExecutionError('Activity expects files but received objectIds');
        }
        // TypeScript now knows input is { inputType: 'files', files: WorkflowInputFile[] }
        return input.files;
    }

    /**
     * Generic accessor for the first input (objectId or file URL).
     * Use this in dual-mode activities that support both input types.
     * For files, returns the URL of the first file.
     */
    get input(): string {
        return this.inputType === 'objectIds' ? this.objectId : this.file.url;
    }

    /**
     * Generic accessor for all inputs (objectIds or file URLs).
     * Use this in dual-mode activities that support both input types.
     * For files, returns an array of URLs.
     */
    get inputs(): string[] {
        return this.inputType === 'objectIds' ? this.objectIds || [] : this.files.map((f) => f.url);
    }

    fetchProject() {
        if (!this._project) {
            this._project = _fetchProject(this.client, this.payload);
        }
        return this._project;
    }
}

export type ActivityAuthCallback = () => Promise<string>;
export type ActivityAuthProvider = (payload: DSLActivityExecutionPayload<object>) => ActivityAuthCallback | undefined;

let activityAuthProvider: ActivityAuthProvider | undefined;

/** Install the host worker's trusted auth provider without coupling this public package to its STS implementation. */
export function setActivityAuthProvider(provider: ActivityAuthProvider | undefined): void {
    activityAuthProvider = provider;
}

export async function setupActivity<ParamsT extends object>(payload: DSLActivityExecutionPayload<ParamsT>) {
    const authCallback = activityAuthProvider?.(payload);
    if (authCallback) {
        payload.auth_token = (await authCallback()).replace(/^Bearer\s+/i, '');
    }
    const client = await getVertesiaClient(payload);
    if (authCallback) {
        client.withAuthCallback(authCallback);
    }

    // Activities dispatched from TypeScript code (via dslProxyActivities) set
    // only `activity.name`; their params are a plain TS object that must not
    // be run through Vars template expansion — doing so would interpret any
    // `${...}` in user-supplied strings as a variable reference and silently
    // drop the key when it fails to resolve. Only DSL-defined activities
    // (which carry `activity.params` and/or `activity.fetch`) need Vars.
    const isDslDispatched = payload.activity.params !== undefined || payload.activity.fetch !== undefined;

    if (!isDslDispatched) {
        const params = (payload.params ?? {}) as ParamsT;
        return new ActivityContext<ParamsT>(payload, client, params);
    }

    const isDebugMode = !!payload.debug_mode;

    const vars = new Vars({
        ...payload.params, // imported params (doesn't contain expressions)
        ...payload.activity.params, // activity params (may contain expressions)
    });

    if (isDebugMode) {
        log.info(`Setting up activity ${payload.activity.name}`, {
            config: payload.config,
            activity: payload.activity,
            params: payload.params,
            vars,
        });
    }

    const fetchSpecs = payload.activity.fetch;
    if (fetchSpecs) {
        const keys = Object.keys(fetchSpecs);
        if (keys.length > 0) {
            // create a new Vars instance to store the fetched data
            for (const key of keys) {
                let fetchSpec = fetchSpecs[key];
                let query = fetchSpec.query;
                if (query) {
                    query = vars.resolveParams(query);
                    fetchSpec = { ...fetchSpec, query };
                }

                const provider = getFetchProvider(client, fetchSpec);

                log.info(`Fetching data for ${key} with provider ${provider.name}`, { fetchSpec });
                const result = await provider.fetch(fetchSpec);
                if (result && result.length > 0) {
                    if (fetchSpec.limit === 1) {
                        vars.setValue(key, result[0]);
                    } else {
                        vars.setValue(key, result);
                    }
                } else if (fetchSpec.on_not_found === 'throw') {
                    throw new DocumentNotFoundError(`No documents found for: ${JSON.stringify(fetchSpec)}`);
                } else {
                    vars.setValue(key, null);
                }
            }
        }
    }

    const params = vars.resolve() as ParamsT;
    return new ActivityContext<ParamsT>(payload, client, params);
}

async function _fetchProject(client: VertesiaClient, payload: WorkflowExecutionPayload) {
    const project = await getProjectFromToken(payload.auth_token);
    return project ? await fetchCachedProject(client, project.id) : undefined;
}
