import { ApiTopic, type ClientBase, type ServerError } from '@vertesia/api-fetch-client';
import type {
    AgentRunResponse,
    AppApiKeyCollectionParams,
    AppBuildProgress,
    AppDeleteSummary,
    AppDevelopmentTaskDetails,
    AppDevelopmentTaskList,
    AppGithubConfiguration,
    AppGithubConnectionStatus,
    AppGithubRepositoryList,
    AppGithubRepositorySetup,
    AppGithubSourceToken,
    AppInspectionResult,
    AppInstallation,
    AppInstallationKind,
    AppInstallationListEntry,
    AppInstallationPayload,
    AppInstallationWithManifest,
    AppInstanceAvailability,
    AppManifest,
    AppManifestData,
    AppPackage,
    AppPackageScope,
    AppRepoBranch,
    AppRepoCommits,
    AppRepoDocumentCommit,
    AppRepoRefs,
    AppRepoTree,
    AppRuntimeSettingsResponse,
    AppScaffoldProgress,
    AppsQuery,
    AppToolCollection,
    AppVanityNameRecord,
    AppVersionLaunchTarget,
    AppVersionListQuery,
    AppVersionRecord,
    CountResult,
    CreateAppRepoBranchRequest,
    CreateAppVersionLaunchRequest,
    CreateAppVersionLaunchResponse,
    DeleteAppVanityNameResponse,
    DeleteAppVersionResponse,
    ExchangeAppGithubAuthorizationResponse,
    McpApiKeyStatus,
    OAuthClient,
    ProjectRef,
    PromoteAppVersionResponse,
    RequireAtLeastOne,
    SetAppVanityNamePayload,
    SetMcpApiKeyRequest,
    StartAppBuildRequest,
    StartAppBuildResponse,
    StartAppDevelopmentTaskRequest,
    StartAppGithubAuthorizationResponse,
    StartAppScaffoldRequest,
    StartAppScaffoldResponse,
    UpdateAppInstallationOAuthApprovalPayload,
    UpdateAppInstallationToolAllowlistPayload,
    UpdateAppInstallationToolPermissionsPayload,
    UpdateAppPayload,
    UpdateAppRuntimeSettingsPayload,
    UpsertAppVersionRequest,
    ValidateUrlRequest,
    ValidateUrlResponse,
} from '@vertesia/common';
import {
    AppTaskExistsError,
    AppTaskStartError,
    type AppTaskStartingPoint,
    type AppTaskStartingPoints,
    buildAppTaskStartingPoints,
    readAppTaskStates,
    selectAppTaskStartingPoint,
} from './AppTaskStart.js';
import {
    type AppVersionSummary,
    appVersionBuilder,
    compareAppVersionsByBuild,
    summarizeAppVersion,
} from './AppVersionSummary.js';
import { RefsApi } from './RefsApi.js';

export type { OrphanedAppInstallation } from '@vertesia/common';

export default class AppsApi extends ApiTopic {
    constructor(parent: ClientBase) {
        super(parent, '/api/v1/apps');
    }

    /** The publisher-managed OAuth registration shared by all installations of an app. */
    getOAuthClient(appId: string): Promise<OAuthClient> {
        return this.get(`/${encodeURIComponent(appId)}/oauth-client`);
    }

    /**
     * Read managed runtime overrides and the deployment's effective bundle limits.
     * Requires a server supporting per-app runtime settings; older servers return an HTTP error.
     */
    getRuntimeSettings(appId: string): Promise<AppRuntimeSettingsResponse> {
        return this.get(`/${encodeURIComponent(appId)}/runtime-settings`);
    }

    /**
     * Update runtime settings separately from the manifest. Requires app:manage in the app development project.
     * Omitted fields are preserved; null restores the deployment default. Deployment limits still apply.
     * Requires a server supporting per-app runtime settings; older servers return an HTTP error.
     */
    updateRuntimeSettings(
        appId: string,
        payload: UpdateAppRuntimeSettingsPayload,
    ): Promise<AppRuntimeSettingsResponse> {
        return this.put(`/${encodeURIComponent(appId)}/runtime-settings`, { payload });
    }

    create(manifest: AppManifestData): Promise<AppManifest> {
        return this.post('/', { payload: manifest });
    }

    update(id: string, manifest: UpdateAppPayload): Promise<AppManifest> {
        return this.put(`/${id}`, { payload: manifest });
    }

    /**
     * Preview what the cascade delete would remove. Calls DELETE without confirm,
     * which the server treats as a dry-run and returns counts + paths.
     */
    previewDelete(id: string): Promise<AppDeleteSummary> {
        return this.del(`/${id}`);
    }

    /**
     * Store the API key of an MCP tool collection declared with `auth: 'api_key'`.
     * The key is write-only: it is encrypted server-side and never returned by any endpoint,
     * so the response carries only the configured flag and a masked hint.
     */
    setInstallationMcpApiKey(installationId: string, collectionId: string, apiKey: string): Promise<McpApiKeyStatus> {
        return this.put(
            `/installations/${encodeURIComponent(installationId)}/collections/${encodeURIComponent(collectionId)}/api-key`,
            {
                payload: { api_key: apiKey },
            },
        );
    }

    getInstallationMcpApiKeyStatus(installationId: string, collectionId: string): Promise<McpApiKeyStatus> {
        return this.get(
            `/installations/${encodeURIComponent(installationId)}/collections/${encodeURIComponent(collectionId)}/api-key`,
        );
    }

    deleteInstallationMcpApiKey(installationId: string, collectionId: string): Promise<McpApiKeyStatus> {
        return this.del(
            `/installations/${encodeURIComponent(installationId)}/collections/${encodeURIComponent(collectionId)}/api-key`,
        );
    }

    setMcpCollectionApiKey(appId: string, collectionId: string, apiKey: string): Promise<McpApiKeyStatus> {
        return this.put(`/${encodeURIComponent(appId)}/collections/${encodeURIComponent(collectionId)}/api-key`, {
            payload: { api_key: apiKey } satisfies SetMcpApiKeyRequest,
        });
    }

    /** Whether an MCP tool collection has an API key stored, with a masked hint for display. */
    getMcpCollectionApiKeyStatus(appId: string, collectionId: string): Promise<McpApiKeyStatus> {
        return this.get(`/${encodeURIComponent(appId)}/collections/${encodeURIComponent(collectionId)}/api-key`);
    }

    /** Remove the stored API key of an MCP tool collection. */
    deleteMcpCollectionApiKey(appId: string, collectionId: string): Promise<McpApiKeyStatus> {
        return this.del(`/${encodeURIComponent(appId)}/collections/${encodeURIComponent(collectionId)}/api-key`);
    }

    /**
     * Cascade-delete an app and everything attached to it (versions,
     * installations + ACEs, git repo on the app-git server). Pass through
     * the dry-run summary; confirm flag is required server-side.
     */
    deleteApp(id: string): Promise<AppDeleteSummary> {
        return this.del(`/${id}`, { query: { confirm: 'true' } });
    }

    listVersions(query?: AppVersionListQuery): Promise<AppVersionRecord[]> {
        return this.get('/versions', {
            query: {
                ...(query?.app_id && { app_id: query.app_id }),
                ...(query?.kind && { kind: query.kind }),
                ...(query?.include_expired !== undefined && { include_expired: query.include_expired }),
                ...(query?.limit !== undefined && { limit: query.limit }),
            },
        });
    }

    /**
     * The versions of an app, newest build first, each described for its owner: which development task and commit it
     * holds, when and by whom it was built (by name when it can be read), and whether it is the promoted one. `limit`
     * caps the list as {@link listVersions} does, which always keeps the promoted version.
     */
    async listVersionSummaries(
        appIdOrName: string,
        query: Omit<AppVersionListQuery, 'app_id'> = {},
    ): Promise<AppVersionSummary[]> {
        const versions = (await this.listVersions({ ...query, app_id: await this.appName(appIdOrName) })).sort(
            compareAppVersionsByBuild,
        );
        const names = await new RefsApi(this.client).userNames(
            versions.map((version) => appVersionBuilder(version.created_by)),
        );
        return versions.map((version) => summarizeAppVersion(version, names));
    }

    /**
     * The name of the app a record id or name refers to, for `listVersions`, whose `app_id` a server of an earlier
     * release reads as the app's name only (it lists nothing for a record id). A value that is not a record id is
     * returned as it is, and so is a record id of no app the caller can see.
     */
    async appName(appIdOrName: string): Promise<string> {
        if (!/^[0-9a-f]{24}$/i.test(appIdOrName)) return appIdOrName;
        const app = (await this.list()).find((candidate) => candidate.id === appIdOrName);
        return app?.name ?? appIdOrName;
    }

    upsertVersion(payload: UpsertAppVersionRequest): Promise<AppVersionRecord> {
        return this.post('/versions', { payload });
    }

    getVersion(recordId: string): Promise<AppVersionRecord> {
        return this.get(`/versions/${recordId}`);
    }

    promoteVersion(recordId: string): Promise<PromoteAppVersionResponse> {
        return this.post(`/versions/${recordId}/promote`);
    }

    /** Create an ephemeral launch of an immutable version with temporary installation settings. */
    createVersionLaunch(
        recordId: string,
        payload: CreateAppVersionLaunchRequest,
    ): Promise<CreateAppVersionLaunchResponse> {
        return this.post(`/versions/${recordId}/launches`, { payload });
    }

    /** List accessible projects where this app is installed and can host a temporary launch. */
    listVersionLaunchTargets(recordId: string): Promise<AppVersionLaunchTarget[]> {
        return this.get(`/versions/${recordId}/launch-targets`);
    }

    /** Assign or move a stable deployment alias to an immutable app version. */
    assignVersionAlias(recordId: string, alias: string): Promise<AppVersionRecord> {
        return this.put(`/versions/${recordId}/aliases/${encodeURIComponent(alias)}`);
    }

    /** Remove an alias only when it still points to the specified app version. */
    removeVersionAlias(recordId: string, alias: string): Promise<AppVersionRecord> {
        return this.del(`/versions/${recordId}/aliases/${encodeURIComponent(alias)}`);
    }

    /** The vanity names of an app in the current project. `appId` is the app's ID or name. */
    listVanityNames(appId: string): Promise<AppVanityNameRecord[]> {
        return this.get(`/${encodeURIComponent(appId)}/vanity-names`);
    }

    /**
     * Give an app a vanity name in the current project. Without `deployment_alias` the name serves what the app's
     * installation in the project follows; with it, the name is pinned to that alias, such as `preview`. Setting a
     * name again replaces what it serves. Answers 409 when the name is taken, by another app or project, now or before.
     *
     * Throws when a pin was asked for and the server is too old to pin names: it then set the name to follow the
     * installation instead.
     */
    async setVanityName(appId: string, name: string, payload?: SetAppVanityNamePayload): Promise<AppVanityNameRecord> {
        const path = `/${encodeURIComponent(appId)}/vanity-names/${encodeURIComponent(name)}`;
        const record: AppVanityNameRecord = await (payload ? this.put(path, { payload }) : this.put(path));
        if (payload?.deployment_alias !== undefined && record.pinned !== true) {
            // Detectable only after the write: an older server ignores the body. Say what it did instead.
            throw new Error(
                `The server cannot pin vanity names to a deployment alias, so it gave the app '${name}' following ` +
                    'its installation instead. Remove the name, or set it again once the server supports pins.',
            );
        }
        return record;
    }

    /**
     * Remove a vanity name of an app. The name stays reserved to this app in this project. Removing a name the app
     * does not hold changes nothing.
     */
    deleteVanityName(appId: string, name: string): Promise<DeleteAppVanityNameResponse> {
        return this.del(`/${encodeURIComponent(appId)}/vanity-names/${encodeURIComponent(name)}`);
    }

    rebuildVersion(recordId: string): Promise<StartAppBuildResponse> {
        return this.post(`/versions/${recordId}/rebuild`);
    }

    deleteVersion(recordId: string): Promise<DeleteAppVersionResponse> {
        return this.del(`/versions/${recordId}`);
    }

    startBuild(appIdOrRecordId: string, payload: StartAppBuildRequest): Promise<StartAppBuildResponse> {
        return this.post(`/${encodeURIComponent(appIdOrRecordId)}/builds`, { payload });
    }

    getBuildProgress(appIdOrRecordId: string, workflowId: string, runId: string): Promise<AppBuildProgress> {
        return this.get(
            `/${encodeURIComponent(appIdOrRecordId)}/builds/${encodeURIComponent(workflowId)}/${encodeURIComponent(runId)}/progress`,
        );
    }

    /**
     * Start creating an app from the template. With `development_task`, the scaffold also starts development task
     * `initial`, which builds the description, and the response names it in `development_task`.
     *
     * A server from before that field refuses it as an unknown property. The scaffold is then started without it, so
     * the app is the template only and the response has no `development_task`: a caller that asked for one should
     * tell the customer the description was not built.
     */
    async startScaffold(payload: StartAppScaffoldRequest): Promise<StartAppScaffoldResponse> {
        try {
            return await this.post('/scaffolds', { payload });
        } catch (error: unknown) {
            if (!payload.development_task || !refusesUnknownBodyField(error, 'development_task')) throw error;
            const { development_task: _refused, ...templateOnly } = payload;
            return await this.post('/scaffolds', { payload: templateOnly });
        }
    }

    getScaffoldProgress(workflowId: string, runId: string): Promise<AppScaffoldProgress> {
        return this.get(`/scaffolds/${encodeURIComponent(workflowId)}/${encodeURIComponent(runId)}/progress`);
    }

    /** List the current user's connected GitHub identities and access to this app's repository. */
    getGithubConnection(appId: string): Promise<AppGithubConnectionStatus> {
        return this.get(`/${encodeURIComponent(appId)}/github-connection`);
    }

    selectGithubConnection(appId: string, connectionId: string): Promise<AppGithubConnectionStatus> {
        return this.put(`/${encodeURIComponent(appId)}/github-connection`, {
            payload: { connection_id: connectionId },
        });
    }

    disconnectGithubConnection(appId: string): Promise<AppGithubConnectionStatus> {
        return this.del(`/${encodeURIComponent(appId)}/github-connection`);
    }

    /** Return the deployment's GitHub App configuration and installation URL, when available. */
    getGithubConfiguration(): Promise<AppGithubConfiguration> {
        return this.get('/source-providers/github');
    }

    /**
     * Return the initiating user's GitHub source credentials for an app. Requires app:manage in its
     * development project. Keep the token out of logs; call again after expires_at to reauthorize.
     */
    createGithubSourceToken(appIdOrName: string): Promise<AppGithubSourceToken> {
        return this.post(`/${encodeURIComponent(appIdOrName)}/source-token`, { retryPolicy: false });
    }

    /**
     * Start GitHub user authorization. The server creates a short-lived, single-use OAuth state
     * bound to the current Vertesia user/account/project and returns the GitHub authorization URL.
     * For an existing app, pass its ID or name to use its authorized development project instead.
     */
    startGithubAuthorization(appIdOrName?: string): Promise<StartAppGithubAuthorizationResponse> {
        return this.post('/source-providers/github/authorize', {
            ...(appIdOrName ? { query: { app_id: appIdOrName } } : {}),
        });
    }

    /**
     * Complete GitHub authorization with the callback code and state. The server consumes the state,
     * verifies the current user's writable GitHub App installations, encrypts and stores the user grant,
     * and returns those installations plus an opaque `connection_id`. That id references a
     * short-lived server-side snapshot of the writable repositories verified for this Vertesia
     * user/account/project; selecting a repository consumes it once.
     * Pass the same optional app ID or name used when starting authorization.
     */
    exchangeGithubAuthorization(
        code: string,
        state: string,
        appIdOrName?: string,
    ): Promise<ExchangeAppGithubAuthorizationResponse> {
        return this.post('/source-providers/github/exchange', {
            payload: { code, state },
            ...(appIdOrName ? { query: { app_id: appIdOrName } } : {}),
        });
    }

    /**
     * List repositories with push access for one installation verified during authorization. The
     * connection id is scoped to the current Vertesia user/account/project and expires shortly.
     */
    listGithubRepositories(connectionId: string, installationId: string): Promise<AppGithubRepositoryList> {
        return this.get('/source-providers/github/repositories', {
            query: { connection_id: connectionId, installation_id: installationId },
        });
    }

    /**
     * List branches and verify whether a selected branch can safely receive generated source.
     * The verified connection remains reusable until app creation consumes it.
     */
    getGithubRepositorySetup(
        connectionId: string,
        installationId: string,
        repository: string,
        branch: string,
    ): Promise<AppGithubRepositorySetup> {
        return this.get('/source-providers/github/repository-setup', {
            query: {
                connection_id: connectionId,
                installation_id: installationId,
                repository,
                branch,
            },
        });
    }

    /**
     * Get the list if tools provided by the given app.
     * @param appId
     * @returns
     */
    listAppInstallationTools(appInstallId: string): Promise<AppToolCollection[]> {
        return this.get(`/installations/${appInstallId}/tools`);
    }

    /**
     * Inspect an app's registration: resolved manifest state, what the published
     * package actually exposes per capability, endpoint reachability, install
     * state, and diagnostics. Use this to verify what an app registers vs what it
     * declares, instead of inferring it from failed object/import calls.
     */
    inspect(appIdOrName: string): Promise<AppInspectionResult> {
        return this.get(`/${appIdOrName}/inspect`);
    }

    /**
     * List files/directories under a prefix in the app's git repository (default
     * branch unless `ref` is given). Read-only; reads live from the git server
     * without a clone. Used by the Build > Design view to surface generated `docs/`.
     */
    getRepoTree(appIdOrName: string, options?: { prefix?: string; ref?: string }): Promise<AppRepoTree> {
        return this.get(`/${encodeURIComponent(appIdOrName)}/repo/tree`, {
            query: { prefix: options?.prefix, ref: options?.ref },
        });
    }

    /**
     * Read the original bytes of a single file in the app's git repository (default
     * branch unless `ref` is given). The caller decides whether to consume the
     * successful response as text, a Blob, or an ArrayBuffer.
     */
    async getRepoFile(appIdOrName: string, path: string, options?: { ref?: string }): Promise<Response> {
        const endpoint = `/${encodeURIComponent(appIdOrName)}/repo/file`;
        const response = await this.get<Response>(endpoint, {
            query: { path, ref: options?.ref },
            reader: (rawResponse) => rawResponse,
        });
        if (!response.ok) {
            const payload = await this.readJSONPayload(response);
            const request = await this.createRequest(response.url || this.getUrl(endpoint), { method: 'GET' });
            throw this.createServerError(request, response, payload);
        }
        return response;
    }

    /**
     * Commit one or more files under the repository's allowed document roots.
     * The Git service currently permits only `docs/`. All files are written in
     * one commit and `expectedHead` prevents overwriting a concurrent push.
     */
    commitRepoDocuments(
        appIdOrName: string,
        files: Array<{ path: string; content: Blob; fileName?: string }>,
        options: { ref: string; expectedHead: string; message?: string },
    ): Promise<AppRepoDocumentCommit> {
        const form = new FormData();
        const metadata = {
            ref: options.ref,
            expected_head: options.expectedHead,
            message: options.message || 'Upload documentation',
            files: files.map((file, index) => ({ field: `file_${index}`, path: file.path })),
        };
        form.append('metadata', JSON.stringify(metadata));
        files.forEach((file, index) => {
            form.append(`file_${index}`, file.content, file.fileName || file.path.split('/').pop() || 'document');
        });
        return this.post(`/${encodeURIComponent(appIdOrName)}/repo/documents`, {
            payload: form,
            jsonPayload: false,
            timeoutMs: 120_000,
        });
    }

    /**
     * List repository commits newest first, optionally filtered to commits that changed a file.
     * History starts at the default branch unless a branch, tag, or commit SHA is supplied as `ref`.
     */
    getRepoCommits(
        appIdOrName: string,
        path?: string,
        options?: { ref?: string; limit?: number; cursor?: string },
    ): Promise<AppRepoCommits> {
        return this.get(`/${encodeURIComponent(appIdOrName)}/repo/commits`, {
            query: { path, ref: options?.ref, limit: options?.limit, cursor: options?.cursor },
        });
    }

    /**
     * List the branches and tags of the app's git repository, each resolved to its latest commit.
     * Read-only; reads live from the git server without a clone. Used by the Source view to let a
     * user pick a ref to build from.
     */
    getRepoRefs(appIdOrName: string): Promise<AppRepoRefs> {
        return this.get(`/${encodeURIComponent(appIdOrName)}/repo/refs`);
    }

    /** List mutable development tasks represented by `agent/*` repository branches. */
    listDevelopmentTasks(appIdOrName: string): Promise<AppDevelopmentTaskList> {
        return this.get(`/${encodeURIComponent(appIdOrName)}/development-tasks`);
    }

    /** Get a development task and its latest App Builder parent run, when started. */
    getDevelopmentTask(appIdOrName: string, taskId: string): Promise<AppDevelopmentTaskDetails> {
        return this.get(`/${encodeURIComponent(appIdOrName)}/development-tasks/${encodeURIComponent(taskId)}`);
    }

    /** Start the policy-controlled App Builder parent on an existing development-task branch. */
    startDevelopmentTask(
        appIdOrName: string,
        taskId: string,
        payload: StartAppDevelopmentTaskRequest,
    ): Promise<AgentRunResponse> {
        return this.post(`/${encodeURIComponent(appIdOrName)}/development-tasks/${encodeURIComponent(taskId)}/runs`, {
            payload,
        });
    }

    /** What the starting points of an app are built from: its ready versions, its tasks and its git refs. */
    private async readTaskStartingPointSources(appIdOrName: string) {
        const [versions, tasks, refs] = await Promise.all([
            this.appName(appIdOrName).then((appName) =>
                this.listVersions({ app_id: appName, kind: 'version', limit: 200 }),
            ),
            this.listDevelopmentTasks(appIdOrName),
            this.getRepoRefs(appIdOrName),
        ]);
        return { app_id: appIdOrName, versions, tasks, refs };
    }

    /**
     * Every place a new development task of the app can start from, each resolved to its commit: the live
     * (promoted) version, the other ready versions, the latest work of each development task, and the template.
     *
     * Whether each task's work is done is noted with its starting point when it is known: `task_states` gives the
     * states a caller has already read (by task id); `task_outcomes` reads them, one request per task (at most
     * `APP_TASK_DETAILS_LIMIT`, older tasks are listed without it), so it is for listing the choices to a reader.
     */
    async listTaskStartingPoints(
        appIdOrName: string,
        options: { task_outcomes?: boolean; task_states?: ReadonlyMap<string, string> } = {},
    ): Promise<AppTaskStartingPoints> {
        const sources = await this.readTaskStartingPointSources(appIdOrName);
        const taskStates =
            options.task_states ??
            (options.task_outcomes
                ? await readAppTaskStates(sources.tasks.tasks, (taskId) => this.getDevelopmentTask(appIdOrName, taskId))
                : undefined);
        return buildAppTaskStartingPoints({ ...sources, task_states: taskStates });
    }

    /**
     * Resolve a named starting point (`live`, `version:<version_id>`, `task:<task_id>` or `template`) to the commit a
     * new development task starts from. Throws `AppTaskStartError`, which carries every choice the app has, when
     * the name is not a starting point or names one that does not exist. Whether each task's work is done is read
     * only then, for the choices the error lists.
     */
    async resolveTaskStartingPoint(appIdOrName: string, from: string): Promise<AppTaskStartingPoint> {
        const sources = await this.readTaskStartingPointSources(appIdOrName);
        try {
            return selectAppTaskStartingPoint(buildAppTaskStartingPoints(sources), from);
        } catch (error: unknown) {
            if (!(error instanceof AppTaskStartError)) throw error;
            const taskStates = await readAppTaskStates(sources.tasks.tasks, (taskId) =>
                this.getDevelopmentTask(appIdOrName, taskId),
            );
            throw new AppTaskStartError(
                error.message,
                buildAppTaskStartingPoints({ ...sources, task_states: taskStates }),
            );
        }
    }

    /**
     * Create agent/<taskId>, the branch of a new development task, at `sourceRef`. When that branch exists already,
     * the task exists: this throws `AppTaskExistsError` with the task as it is, so the caller can say how to continue
     * it. A task whose branch is still at `sourceRef`, as an exact commit, and that no run has started on (a start
     * that failed after creating its branch) is returned as created instead, with `existing: true`, so the same call
     * goes on.
     */
    async createDevelopmentTaskBranch(
        appIdOrName: string,
        taskId: string,
        sourceRef: string,
    ): Promise<AppRepoBranch & { existing?: true }> {
        try {
            return await this.createRepoBranch(appIdOrName, { name: `agent/${taskId}`, source_ref: sourceRef });
        } catch (error: unknown) {
            // A branch that exists: the git server's 409, or GitHub's 422 the server forwards as 409.
            if ((error as { status?: unknown } | undefined)?.status !== 409) throw error;
            const task = await this.getDevelopmentTask(appIdOrName, taskId).catch(() => undefined);
            if (!task) throw error;
            if (!task.agent_run && task.source_commit === sourceRef) {
                return { name: task.branch, commit: task.source_commit, source_ref: sourceRef, existing: true };
            }
            throw new AppTaskExistsError(task, { cause: error });
        }
    }

    /** Create a repository branch from an existing branch, tag, or commit. */
    createRepoBranch(appIdOrName: string, payload: CreateAppRepoBranchRequest): Promise<AppRepoBranch> {
        return this.post(`/${encodeURIComponent(appIdOrName)}/repo/branches`, { payload });
    }

    /**
     * Get the promoted package an app exposes, filtered by scope. App-owned (in-code) artifacts are
     * package-resolved (no per-id route), so this is how a client reads the full definition — type
     * schema, interaction prompt, process definition, dashboard spec — to visualize an exposed id.
     */
    getAppPackage(
        appIdOrName: string,
        scope: AppPackageScope | AppPackageScope[] = 'all',
        deploymentAlias?: string,
    ): Promise<AppPackage> {
        return this.get(`/${encodeURIComponent(appIdOrName)}/package`, {
            query: {
                scope: Array.isArray(scope) ? scope.join(',') : scope,
                ...(deploymentAlias ? { deployment_alias: deploymentAlias } : {}),
            },
        });
    }

    /**
     * Get package capabilities exposed by an app installation.
     */
    getAppInstallationPackage(
        appInstallId: string,
        scope: AppPackageScope | AppPackageScope[] = 'all',
    ): Promise<AppPackage> {
        return this.get(`/installations/${appInstallId}/package`, {
            query: {
                scope: Array.isArray(scope) ? scope.join(',') : scope,
            },
        });
    }

    /**
     * Fetch the always-on system tools package served by studio-server.
     * Tools and skills (`learn_*`) are returned on separate fields so UIs can
     * render them distinctly. URLs are already resolved per deployment.
     */
    getSystemToolsPackage(scope: string = 'tools'): Promise<AppPackage> {
        return this.get('/studio-tools/package', { query: { scope } });
    }

    /**
     * @param query - pass `{ scope: 'project' }` to list only the apps installed in, or built in,
     * the current project. Defaults to every app visible to the account, including the public catalog.
     * @returns the app manifests but without the agent.tool property which can be big.
     */
    list(query?: AppsQuery): Promise<AppManifest[]> {
        return this.get('/', { query: { ...(query?.scope && { scope: query.scope }) } });
    }

    /**
     * Install the app with the given id in the current project.
     * @param appId - the id of the app to install
     */
    install(
        appId: string,
        settings?: Record<string, unknown>,
        oauthParams?: Record<string, { client_id?: string; client_secret?: string; scopes?: string[] }>,
        oauthProviderParams?: Record<string, { client_id?: string; client_secret?: string; scopes?: string[] }>,
        apiKeyParams?: AppApiKeyCollectionParams,
        mcpParameters?: AppInstallationPayload['mcp_parameters'],
        mcpSharedParameters?: AppInstallationPayload['mcp_shared_parameters'],
        installation?: Pick<
            AppInstallationPayload,
            'approved_scopes' | 'deployment_alias' | 'instance_key' | 'display_name' | 'namespace_overrides'
        >,
    ): Promise<AppInstallation> {
        return this.post(`/install`, {
            payload: {
                app_id: appId,
                ...installation,
                settings,
                oauth_params: oauthParams,
                oauth_provider_params: oauthProviderParams,
                api_key_params: apiKeyParams,
                mcp_parameters: mcpParameters,
                mcp_shared_parameters: mcpSharedParameters,
            } satisfies AppInstallationPayload,
        });
    }

    /**
     * Remove the given app from the current project.
     * @param installationId - the id of the app installation
     * @returns
     */
    uninstall(installationId: string): Promise<CountResult> {
        return this.del(`/install/${installationId}`);
    }

    /**
     * get an app unstallation given its name or null if the app is not installed
     * @returns
     */
    getAppInstanceAvailability(): Promise<AppInstanceAvailability> {
        return this.get('/instance-availability');
    }

    getAppInstallation(installationId: string): Promise<AppInstallationWithManifest> {
        return this.get(`/installations/id/${encodeURIComponent(installationId)}`);
    }

    getAppInstallationByName(appName: string): Promise<AppInstallationWithManifest | null> {
        return this.get<AppInstallationWithManifest>(`/installations/name/${encodeURIComponent(appName)}`).catch(
            (err: ServerError) => {
                if (err.status === 404) {
                    return null;
                } else {
                    throw err;
                }
            },
        );
    }

    /**
     * Get the project refs where the application is visible by the current user.
     * The application is specified either by id or by name.
     * @param param0
     * @returns
     */
    getAppInstallationProjects(
        app: RequireAtLeastOne<{ id?: string; name?: string }, 'id' | 'name'>,
    ): Promise<ProjectRef[]> {
        if (!app.id && !app.name) {
            throw new Error('Invalid arguments: appId or appName must be specified');
        }
        const query = app.id
            ? {
                  id: app.id,
              }
            : {
                  name: app.name,
              };
        return this.get('/installations/projects', {
            query,
        });
    }

    /**
     * Get the apps installed for the current authenticated project
     * @param kind - the kind of app installations to filter by (e.g., 'agent', 'tool', etc.)
     */
    getInstalledApps(kind?: AppInstallationKind): Promise<AppInstallationWithManifest[]> {
        return this.get('/installations', {
            query: {
                kind,
            },
        });
    }

    /**
     * This operation will return an array of all the found AppInstallations in the current project
     * including orphaned installations
     * This requires project admin since access is not checked on the insytallations.
     * For a user level list of available installations (with user permission check) use getInstalledApps
     * @returns
     */
    getAllAppInstallations(): Promise<AppInstallationListEntry[]> {
        return this.get('/installations/all');
    }

    /**
     * List the app installations of the current project.
     */
    listInstallations(): Promise<AppInstallation[]> {
        return this.get('/installations/refs');
    }

    updateInstallationSettings(settingsPayload: AppInstallationPayload): Promise<AppInstallationWithManifest> {
        return this.put(`/installations/settings/${settingsPayload.app_id}`, {
            payload: {
                app_id: settingsPayload.app_id,
                settings: settingsPayload.settings,
                // Forward access_control when the caller provided it (including explicit null to
                // clear an override). The server uses `'access_control' in payload` to distinguish
                // "leave unchanged" from "clear", so only spread the key when it was supplied.
                ...('access_control' in settingsPayload ? { access_control: settingsPayload.access_control } : {}),
                ...('display_name' in settingsPayload ? { display_name: settingsPayload.display_name } : {}),
                ...('namespace_overrides' in settingsPayload
                    ? { namespace_overrides: settingsPayload.namespace_overrides }
                    : {}),
                ...('mcp_parameters' in settingsPayload ? { mcp_parameters: settingsPayload.mcp_parameters } : {}),
                ...('mcp_shared_parameters' in settingsPayload
                    ? { mcp_shared_parameters: settingsPayload.mcp_shared_parameters }
                    : {}),
            } satisfies AppInstallationPayload,
        });
    }

    /**
     * Set project-admin approval for an installation's OAuth scopes.
     * Pass an empty list to revoke approval.
     */
    updateOAuthApproval(installId: string, approved_scopes: string[]): Promise<AppInstallationWithManifest> {
        return this.put(`/installations/${installId}/oauth-approval`, {
            payload: { approved_scopes } satisfies UpdateAppInstallationOAuthApprovalPayload,
        });
    }

    /**
     * Update the tool allowlist for an app installation.
     * Pass null to remove all restrictions (all tools permitted).
     */
    updateToolAllowlist(installId: string, tool_allowlist: string[] | null): Promise<AppInstallationWithManifest> {
        return this.put(`/installations/${installId}/tool-allowlist`, {
            payload: { tool_allowlist } satisfies UpdateAppInstallationToolAllowlistPayload,
        });
    }

    /**
     * Update the tool allowlist and the tools requiring human approval of an app installation in one atomic write.
     * Omit a field to leave it unchanged; pass null to clear it.
     */
    updateToolPermissions(
        installId: string,
        payload: UpdateAppInstallationToolPermissionsPayload,
    ): Promise<AppInstallationWithManifest> {
        return this.put(`/installations/${installId}/tool-permissions`, { payload });
    }

    /**
     * Validate that a URL is safe to use as a remote tool/activity endpoint.
     * Throws a ServerError(400) if the URL is blocked (SSRF protection).
     */
    validateUrl(url: string): Promise<ValidateUrlResponse> {
        return this.post('/validate-url', { payload: { url } satisfies ValidateUrlRequest });
    }
}

/**
 * Whether a server refused a request body because it does not know the top-level `field`: an older server lists it
 * among the undeclared properties at the root of the body (`/ must NOT have additional properties: a, field`). A newer
 * server that refuses a value inside the field names the field as the path (`/field must NOT have ...`) instead, which
 * is not this.
 */
function refusesUnknownBodyField(error: unknown, field: string): boolean {
    const { status, message } = (error ?? {}) as { status?: unknown; message?: unknown };
    return (
        status === 400 &&
        typeof message === 'string' &&
        new RegExp(`(?:^|[:;] )(?:/ )?must NOT have additional properties:[^;\\n]*\\b${field}\\b`).test(message)
    );
}
