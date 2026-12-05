import type {
    FETCH_FN,
    IPacingRetryPolicy,
    IRequestRetryPolicy,
    RequestError,
    RequestIdentityProvider,
} from '@vertesia/api-fetch-client';
import { APP_VERSION_HEADER, type BulkOperationPayload, type BulkOperationResponse } from '@vertesia/common';
import { VersionAwareFetchClient } from '../token-version-recovery.js';
import { warnUnknownOptions } from '../unknown-options.js';
import { clientUserAgentHeaders } from '../user-agent.js';
import { AgentsApi } from './AgentsApi.js';
import { CollectionsApi } from './CollectionsApi.js';
import { ContentApi } from './ContentApi.js';
import { ContentSourcesApi } from './ContentSourcesApi.js';
import { CostApi } from './CostApi.js';
import { DataApi } from './DataApi.js';
import { EmailApi } from './EmailApi.js';
import { EmbeddingsApi } from './EmbeddingsApi.js';
import { EventsApi } from './EventsApi.js';
import { ZenoClientNotFoundError } from './errors.js';
import { FilesApi } from './FilesApi.js';
import { IndexingApi } from './IndexingApi.js';
import { NotificationsApi } from './NotificationsApi.js';
import { ObjectsApi } from './ObjectsApi.js';
import { PendingAsksApi } from './PendingAsksApi.js';
import { ProcessApi } from './ProcessApi.js';
import { ProcessTestRunApi } from './ProcessTestRunApi.js';
import { QueryApi } from './QueryApi.js';
import { RelationshipsApi } from './RelationshipsApi.js';
import { RenderingApi } from './RenderingApi.js';
import { SchedulesApi } from './SchedulesApi.js';
import { SubjectsApi } from './SubjectsApi.js';
import { TaskApi } from './TaskApi.js';
import { TypesApi } from './TypesApi.js';
import { StoreViewsApi } from './ViewsApi.js';
import { VERSION, VERSION_HEADER } from './version.js';
import { WorkflowsApi } from './WorkflowsApi.js';

export interface ZenoClientProps {
    serverUrl?: string;
    tokenServerUrl?: string;
    apikey?: string;
    /** Supplies the complete Authorization header; takes precedence over apikey. */
    authCallback?: () => Promise<string>;
    requestIdentity?: RequestIdentityProvider;
    onRequest?: (request: Request) => void;
    onResponse?: (response: Response) => void;
    retryPolicy?: IRequestRetryPolicy;
    pacingRetry?: IPacingRetryPolicy | false;
    timeout?: number | false | null;
    fetch?: FETCH_FN | Promise<FETCH_FN>;
}

/** Exhaustive in both directions — see the same table in `../client.ts`. */
const KNOWN_STORE_OPTIONS: Record<keyof Required<ZenoClientProps>, true> = {
    serverUrl: true,
    tokenServerUrl: true,
    apikey: true,
    authCallback: true,
    requestIdentity: true,
    onRequest: true,
    onResponse: true,
    retryPolicy: true,
    pacingRetry: true,
    timeout: true,
    fetch: true,
};

function ensureDefined(serverUrl: string | undefined) {
    if (!serverUrl) {
        throw new Error('zeno client serverUrl is required');
    }
    return serverUrl;
}

export class ZenoClient extends VersionAwareFetchClient<ZenoClient> {
    constructor(opts: ZenoClientProps = {}) {
        warnUnknownOptions('ZenoClient', opts, KNOWN_STORE_OPTIONS);
        super(ensureDefined(opts.serverUrl), opts.fetch);
        if (opts.tokenServerUrl) this.enableTokenVersionRecovery(opts.tokenServerUrl, [this.baseUrl]);
        if (opts.authCallback) {
            this.withAuthCallback(opts.authCallback);
        } else if (opts.apikey) {
            this.withApiKey(opts.apikey);
        }
        if (opts.retryPolicy) {
            this.withRetryPolicy(opts.retryPolicy);
        }
        if (opts.pacingRetry !== undefined) {
            this.withPacingRetry(opts.pacingRetry);
        }

        if (opts.timeout !== undefined) {
            this.withTimeout(opts.timeout);
        }
        this.requestIdentity = opts.requestIdentity;
        this.onRequest = opts.onRequest;
        this.onResponse = opts.onResponse;
        this.errorFactory = (err: RequestError) => {
            if (err.status === 404) {
                return new ZenoClientNotFoundError(err.request, err);
            } else {
                return err;
            }
        };
    }

    withApiVersion(version: string | number | null) {
        if (!version) {
            delete this.headers[VERSION_HEADER];
        } else {
            this.headers[VERSION_HEADER] = String(version);
        }
        return this;
    }

    /** Pin the app version this client's requests resolve against (see VertesiaClient.withAppVersion). */
    withAppVersion(version: string | null | undefined) {
        if (!version) {
            delete this.headers[APP_VERSION_HEADER];
        } else {
            this.headers[APP_VERSION_HEADER] = String(version);
        }
        return this;
    }

    withApiKey(apiKey: string | null) {
        return this.withAuthCallback(apiKey ? () => Promise.resolve(`Bearer ${apiKey}`) : undefined);
    }

    runOperation(payload: BulkOperationPayload): Promise<BulkOperationResponse> {
        return this.post('/api/v1/operations', {
            payload,
        });
    }

    get initialHeaders() {
        return {
            ...super.initialHeaders,
            ...clientUserAgentHeaders(),
            [VERSION_HEADER]: VERSION,
        };
    }

    agents = new AgentsApi(this);
    cost = new CostApi(this);
    objects = new ObjectsApi(this);
    content = new ContentApi(this);
    types = new TypesApi(this);
    workflows = new WorkflowsApi(this);
    schedules = new SchedulesApi(this);
    contentSources = new ContentSourcesApi(this);
    processes = new ProcessApi(this);
    processTestRuns = new ProcessTestRunApi(this);
    tasks = new TaskApi(this);
    files = new FilesApi(this);
    collections = new CollectionsApi(this);
    embeddings = new EmbeddingsApi(this);
    email = new EmailApi(this);
    events = new EventsApi(this);
    /** @deprecated Use events.subscriptions. */
    eventSubscriptions = this.events.subscriptions;
    pendingAsks = new PendingAsksApi(this);
    notifications = new NotificationsApi(this);
    data = new DataApi(this);
    indexing = new IndexingApi(this);
    query = new QueryApi(this);
    subjects = new SubjectsApi(this);
    relationships = new RelationshipsApi(this);
    rendering = new RenderingApi(this);
    views = new StoreViewsApi(this);
}
