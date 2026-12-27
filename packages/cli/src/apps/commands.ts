import { readFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import {
    AppTaskExistsError,
    AppTaskStartError,
    type AppTaskStartingPoint,
    type AppTaskStartingPoints,
    appTaskStartAdvice,
    listAppTaskStartingPoints,
    type VertesiaClient,
} from '@vertesia/client';
import {
    AccessControlPrincipalType,
    AccessControlResourceType,
    type AgentMessage,
    AgentMessageType,
    type AgentRunStatus,
    type AgentToolApprovalMode,
    type AppBuildProgress,
    type AppDevelopmentTaskDetails,
    type AppDevelopmentTaskOutcome,
    type AppInstallationKind,
    type AppInstallationPayload,
    type AppManifest,
    type AppManifestData,
    type AppScaffoldDevelopmentTask,
    type AppScaffoldModule,
    type AppScaffoldProgress,
    type StartAppBuildResponse,
    type StartAppScaffoldRequest,
    SystemRoles,
} from '@vertesia/common';
import colors from 'ansi-colors';
import type { Command } from 'commander';
import { getClient } from '../client.js';
import { type CliOptions, hasErrorCode, hasStatus } from '../utils/options.js';
import { isReadableOutput, printNotes, printResult, shellWord } from '../utils/output.js';
import { runEndLine } from '../utils/run-end.js';
import { collectionParameters, parameterMap, readCredentials, readJsonInput, stringMap } from './inputs.js';

type ManifestOptions = CliOptions<{
    manifest?: string;
    manifestFile?: string;
    install?: boolean;
}>;

type SettingsOptions = CliOptions<{
    settings?: string;
    settingsFile?: string;
    instanceKey?: string;
    displayName?: string;
    namespaces?: string;
    namespacesFile?: string;
    credentialsFile?: string;
    mcpParameters?: string;
    mcpParametersFile?: string;
    mcpSharedParameters?: string;
    mcpSharedParametersFile?: string;
    accessControl?: string;
}>;

type InstalledAppsOptions = CliOptions<{
    kind?: AppInstallationKind;
    json?: boolean;
}>;

export type ScaffoldOptions = CliOptions<{
    title?: string;
    description?: string;
    modules?: string;
    createVersion?: boolean;
    develop?: boolean;
    env?: string;
    model?: string;
    follow?: boolean;
    json?: boolean;
}>;

export type DevelopmentTaskOptions = CliOptions<{
    json?: boolean;
    from?: string;
    sourceRef?: string;
    prompt?: string;
    env?: string;
    model?: string;
    buildVersion?: boolean;
    approvalMode?: AgentToolApprovalMode;
    follow?: boolean;
}>;

const DEVELOPMENT_TASK_PROGRESS_TYPES = new Set<AgentMessageType>([
    AgentMessageType.PLAN,
    AgentMessageType.UPDATE,
    AgentMessageType.COMPLETE,
    AgentMessageType.WARNING,
    AgentMessageType.ERROR,
    AgentMessageType.ANSWER,
    AgentMessageType.QUESTION,
    AgentMessageType.REQUEST_INPUT,
    AgentMessageType.TERMINATED,
    AgentMessageType.BATCH_PROGRESS,
    AgentMessageType.RESTARTING,
]);

function messageProgress(message: AgentMessage): AppScaffoldProgress | undefined {
    const details = message.details as { app_scaffold_progress?: AppScaffoldProgress } | undefined;
    return details?.app_scaffold_progress;
}

export const APP_BUILD_POLL_MS = 3000;
/** Longer than any build runs; past it the build is stuck (for example queued with no worker), not slow. */
export const APP_BUILD_FOLLOW_LIMIT_MS = 60 * 60 * 1000;

/**
 * Poll an App Builder version build until it completes or fails. The scaffold stream ends as soon as the build has
 * started, so the build's own progress is the only place its status and version id are reported.
 */
export async function followAppBuild(
    getProgress: () => Promise<AppBuildProgress>,
    onProgress: (progress: AppBuildProgress) => void,
    pollMs = APP_BUILD_POLL_MS,
    limitMs = APP_BUILD_FOLLOW_LIMIT_MS,
): Promise<AppBuildProgress> {
    let lastShown: string | undefined;
    const deadline = Date.now() + limitMs;
    for (;;) {
        const progress = await getProgress();
        const shown = `${progress.status}:${progress.step}`;
        if (shown !== lastShown) {
            onProgress(progress);
            lastShown = shown;
        }
        if (progress.status === 'completed' || progress.status === 'failed') return progress;
        if (Date.now() >= deadline) {
            throw new Error(
                `The build is still "${progress.step}" after ${Math.round(limitMs / 60000)} minutes; it looks stuck. ` +
                    'Check it later with "apps builder versions list <appId>".',
            );
        }
        await delay(pollMs);
    }
}

async function followInitialBuild(client: VertesiaClient, build: StartAppBuildResponse): Promise<AppBuildProgress> {
    const final = await followAppBuild(
        () => client.apps.getBuildProgress(build.app_id, build.workflow_id, build.run_id),
        (progress) => console.log(`[template build ${progress.status}] ${progress.step}`),
    );
    console.log(JSON.stringify(final, null, 2));
    // The app exists either way, but a script or agent driving the CLI must be able to tell the build did not.
    if (final.status === 'failed') throw new Error(`Initial version build failed: ${final.error || final.step}`);
    return final;
}

/**
 * The command that starts a development task by hand. A new task also creates its branch, here from the template:
 * these tasks build an app's first description, so there is nothing else to start from.
 */
function startTaskCommand(appId: string, taskId: string, prompt: string, branchExists = false): string {
    return (
        `apps builder development-tasks start ${appId} ${taskId}${branchExists ? '' : ' --from template'} --build-version ` +
        `--prompt ${shellWord(prompt)}`
    );
}

/**
 * Lines about the first development task once the scaffold is ready: how it is going and how to follow it, or why it
 * did not start and how to start it.
 */
async function developmentTaskStartedLines(
    client: VertesiaClient,
    appId: string,
    task: AppScaffoldDevelopmentTask,
    prompt: string,
): Promise<string[]> {
    if (task.error) {
        // The branch may have been made before the start failed; starting on it again must not try to create it.
        const branchExists = await client.apps.getDevelopmentTask(appId, task.task_id).then(
            () => true,
            () => false,
        );
        return [
            `Development task ${task.task_id} did not start: ${task.error}`,
            `Start it with: ${startTaskCommand(appId, task.task_id, prompt, branchExists)}`,
        ];
    }
    const follow = `Follow it: apps builder development-tasks get ${appId} ${task.task_id}`;
    try {
        const details = await client.apps.getDevelopmentTask(appId, task.task_id);
        return [`Development task ${task.task_id}:`, ...developmentTaskLines(details, appId), follow];
    } catch {
        return [`Development task ${task.task_id} started (branch ${task.branch}).`, follow];
    }
}

export async function scaffoldApp(program: Command, appName: string, options: ScaffoldOptions) {
    const client = await getClient(program);
    const modules = options.modules
        ?.split(',')
        .map((module) => module.trim())
        .filter(Boolean) as AppScaffoldModule[] | undefined;
    const description = options.description?.trim();
    // A description is what the customer wants built, so it starts the first development task unless declined.
    // Resolved before the app is created, so a project with no default agent model fails before the name is taken.
    const developmentTask =
        description && options.develop !== false
            ? await resolveDevelopmentTaskRuntime(client, options).catch((error: unknown) => {
                  const reason = error instanceof Error ? error.message : String(error);
                  throw new Error(
                      `${reason} It runs the development task that builds --description; to only scaffold the ` +
                          'template, pass --no-develop.',
                  );
              })
            : undefined;
    const request: StartAppScaffoldRequest = {
        app_id: appName,
        title: options.title,
        description: options.description,
        modules,
        create_version: options.createVersion !== false,
    };
    // An older server refuses the task; the client then scaffolds without it and the response announces none.
    const run = await client.apps.startScaffold(
        developmentTask ? { ...request, development_task: developmentTask } : request,
    );
    console.log(JSON.stringify(run, null, 2));
    // The app was created without a permission it is allowed by default, which its owner can still allow.
    if (run.permissions_note) printNotes(options, [run.permissions_note]);
    const announced = developmentTask ? run.development_task : undefined;
    if (description && developmentTask && !announced) {
        // An older server scaffolds the template only.
        printNotes(options, [
            'This server does not start a development task with the scaffold, so the app will be the template. ' +
                `When the scaffold is ready, build your description with: ${startTaskCommand(run.app_id, 'initial', description)}`,
        ]);
    } else if (announced) {
        printNotes(options, [
            `Development task ${announced.task_id} (branch ${announced.branch}) will build your description once the ` +
                'scaffold is ready, then build a version of it. The first version the scaffold builds is the template ' +
                'the app starts from, not your description.',
        ]);
    }
    if (options.follow === false) {
        printNotes(options, [
            `Follow the scaffold: apps builder scaffolds status ${run.workflow_id} ${run.run_id}`,
            ...(announced
                ? [
                      `Once the scaffold is completed, follow the task: apps builder development-tasks get ${run.app_id} ` +
                          `${announced.task_id}. Until then that command says whether the scaffold is still running ` +
                          'or failed, and how to retry a failed one.',
                  ]
                : []),
        ]);
        return;
    }

    let latest: AppScaffoldProgress | undefined;
    await client.workflows.streamMessages(run.workflow_id, run.run_id, (message) => {
        const progress = messageProgress(message);
        if (!progress) return;
        latest = progress;
        console.log(`[${progress.status}] ${progress.step}`);
    });
    if (latest?.status === 'failed') {
        printNotes(options, [
            ...scaffoldFailureLines(latest, run.app_id),
            `  Run: ${scaffoldCreateCommand(appName, options)}`,
        ]);
        // A script must be able to tell the scaffold failed.
        process.exitCode = 1;
        return;
    }
    // What the worker did, not what was asked: a worker from before development tasks reports none.
    const started = latest?.development_task;
    if (started && description) {
        printNotes(options, await developmentTaskStartedLines(client, run.app_id, started, description));
        if (started.error) process.exitCode = 1;
    } else if (announced && latest?.status === 'completed' && description) {
        printNotes(options, [
            `The scaffold did not start development task ${announced.task_id}. Start it with: ` +
                startTaskCommand(run.app_id, announced.task_id, description),
        ]);
        process.exitCode = 1;
    }
    if (latest?.initial_version_build) {
        const template = await followInitialBuild(client, latest.initial_version_build);
        const task = started && !started.error ? started.task_id : undefined;
        printNotes(options, [
            `Template version: ${template.version_id ?? 'built'}. It is the template the app starts from` +
                (task
                    ? `, not your description: development task ${task} builds that. Follow it: ` +
                      `apps builder development-tasks get ${run.app_id} ${task}`
                    : '. To build your app, start a development task: ' +
                      startTaskCommand(run.app_id, '<taskId>', '<what to build>')),
        ]);
    }
}

/** The create command with the options it was given, which retries a failed scaffold of the same app. */
export function scaffoldCreateCommand(appName: string, options: ScaffoldOptions): string {
    const quoted = shellWord;
    return [
        `apps builder scaffolds create ${appName}`,
        ...(options.title ? [`--title ${quoted(options.title)}`] : []),
        ...(options.description ? [`--description ${quoted(options.description)}`] : []),
        ...(options.modules ? [`--modules ${quoted(options.modules)}`] : []),
        ...(options.develop === false ? ['--no-develop'] : []),
        ...(options.env ? [`-e ${quoted(options.env)}`] : []),
        ...(options.model ? [`-m ${quoted(options.model)}`] : []),
        ...(options.createVersion === false ? ['--no-create-version'] : []),
    ].join(' ');
}

/**
 * Why a scaffold failed and how to try again. The same create request retries it: the server reuses the app record
 * the failed scaffold left. A server that does not say so gets the same advice from here.
 */
export function scaffoldFailureLines(progress: AppScaffoldProgress, appId: string | undefined): string[] {
    const app = progress.app_id ?? appId ?? '<appName>';
    return [
        `Scaffold failed${progress.error ? `: ${progress.error}` : '.'}`,
        `Next: ${
            progress.next_step ??
            `to try again, create the app again with the same name and options (apps builder scaffolds create ${app} ...): ` +
                'it reuses this app and runs the scaffold again.'
        }`,
    ];
}

export async function scaffoldStatus(
    program: Command,
    workflowId: string,
    runId: string,
    options: { json?: boolean } = {},
) {
    const client = await getClient(program);
    const scaffold = await client.apps.getScaffoldProgress(workflowId, runId);
    const build = scaffold.initial_version_build
        ? await client.apps.getBuildProgress(
              scaffold.initial_version_build.app_id,
              scaffold.initial_version_build.workflow_id,
              scaffold.initial_version_build.run_id,
          )
        : undefined;
    printResult(options, { scaffold, build }, scaffoldStatusLines(scaffold, build));
}

/** What `apps builder scaffolds status` prints in a terminal: the scaffold, its first development task and its template build. */
export function scaffoldStatusLines(scaffold: AppScaffoldProgress, build: AppBuildProgress | undefined): string[] {
    const lines =
        scaffold.status === 'failed'
            ? scaffoldFailureLines(scaffold, undefined)
            : [`Scaffold: ${scaffold.status} (${scaffold.step})`];
    const task = scaffold.development_task;
    const app = scaffold.app_id;
    if (task?.error) {
        lines.push(`Development task ${task.task_id} did not start: ${task.error}`);
    } else if (task && app) {
        lines.push(
            `Development task ${task.task_id}: follow it with apps builder development-tasks get ${app} ${task.task_id}`,
        );
    }
    if (build) {
        const version = build.version_id ? `, version ${build.version_id}` : '';
        const url = build.app_url ? `, open it at ${build.app_url}` : '';
        lines.push(
            `Template version build: ${build.status} (${build.step})${version}${url}${build.error ? `: ${build.error}` : ''}`,
        );
    }
    return lines;
}

/** How to choose between the starting points, for `--help` and for the message that lists them. */
export const TASK_START_GUIDE =
    'To continue the app, start from live (what end users get), or from task:<taskId> to carry on with a ' +
    "task's work that is not promoted yet. template is the empty scaffold: use it only to start over from nothing.";

/** One line per place a new task of this app can start from, each with the flag that picks it. */
export function taskStartChoiceLines(points: AppTaskStartingPoints): string[] {
    const choices = listAppTaskStartingPoints(points).map((point) => ({
        flag: `--from ${point.from}`,
        summary: point.summary,
    }));
    choices.push({ flag: '--source-ref <ref>', summary: "any branch, tag or commit of the app's repository" });
    const width = Math.max(...choices.map((choice) => choice.flag.length));
    return choices.map((choice) => `  ${choice.flag.padEnd(width)}  ${choice.summary}`);
}

function taskStartChoicesMessage(reason: string, taskId: string, points: AppTaskStartingPoints): string {
    return [
        reason,
        `Choose where agent/${taskId} starts, with one of:`,
        ...taskStartChoiceLines(points),
        appTaskStartAdvice(points, (from) => `--from ${from}`),
    ].join('\n');
}

/**
 * The ref a new task branch is created from: `--from` resolved to its commit, or `--source-ref` as given. Neither,
 * or a `--from` that names nothing, fails with this app's choices; `missing` is why the branch has to be created.
 */
export async function resolveTaskSource(
    client: VertesiaClient,
    appId: string,
    taskId: string,
    options: Pick<DevelopmentTaskOptions, 'from' | 'sourceRef'>,
    missing = 'A new task needs a starting point: pass --from or --source-ref.',
): Promise<{ source_ref: string; point?: AppTaskStartingPoint }> {
    const from = options.from?.trim();
    const sourceRef = options.sourceRef?.trim();
    if (from && sourceRef) throw new Error('Pass either --from or --source-ref, not both.');
    if (sourceRef) return { source_ref: sourceRef };
    try {
        if (from) {
            const point = await client.apps.resolveTaskStartingPoint(appId, from);
            return { source_ref: point.commit, point };
        }
        const points = await client.apps.listTaskStartingPoints(appId, { task_outcomes: true });
        throw new AppTaskStartError(missing, points);
    } catch (error: unknown) {
        if (error instanceof AppTaskStartError) {
            throw new Error(taskStartChoicesMessage(error.message, taskId, error.choices), { cause: error });
        }
        throw error;
    }
}

/**
 * Why a new task cannot be created (its branch exists, so the task does) and how to go on with it: start it as it is,
 * without a starting point. `prompt` is the request to start it with, when the command was given one.
 */
export function taskExistsMessage(appId: string, error: AppTaskExistsError, prompt?: string): string {
    const run = error.task.agent_run;
    return [
        error.message,
        `To continue it, start it without --from or --source-ref: apps builder development-tasks start ${appId} ` +
            `${error.task.id} --prompt ${prompt ? shellWord(prompt) : "'<what to do>'"}`,
        ...(run?.status === 'running'
            ? [
                  `Its App Builder conversation ${run.id} is open: to go on in it instead, message it with ` +
                      `agents message ${run.id} '<message>'.`,
              ]
            : []),
        `Where it stands: apps builder development-tasks get ${appId} ${error.task.id}. For a separate task, choose another ` +
            'task id.',
    ].join('\n');
}

/**
 * Create the branch of a new task and say where it starts. A start that failed after creating the branch left it
 * unused at that commit: the same command uses it.
 */
async function createTaskBranch(
    client: VertesiaClient,
    appId: string,
    taskId: string,
    options: Pick<DevelopmentTaskOptions, 'from' | 'sourceRef' | 'prompt' | 'json'>,
) {
    const source = await resolveTaskSource(client, appId, taskId, options);
    const branch = await client.apps
        .createDevelopmentTaskBranch(appId, taskId, source.source_ref)
        .catch((error: unknown) => {
            if (!(error instanceof AppTaskExistsError)) throw error;
            throw new Error(taskExistsMessage(appId, error, options.prompt?.trim()), { cause: error });
        });
    const from = source.point
        ? `${source.point.summary} (--from ${source.point.from})`
        : `--source-ref ${source.source_ref}`;
    printNotes(options, [
        branch.existing
            ? `Task branch ${branch.name} already exists at ${branch.commit.slice(0, 12)}, the same commit, and ` +
              `no run has started on it: it is used as it is (${from})`
            : `Task branch ${branch.name} starts at ${branch.commit.slice(0, 12)}: ${from}`,
    ]);
    return branch;
}

export async function createDevelopmentTask(
    program: Command,
    appId: string,
    taskId: string,
    options: DevelopmentTaskOptions,
) {
    const branch = await createTaskBranch(await getClient(program), appId, taskId, options);
    printResult(options, branch, [
        `Start it with: apps builder development-tasks start ${appId} ${taskId} --build-version --prompt '<what to build>'`,
    ]);
}

/**
 * The environment and model of a development task. Omitted flags take the project's agent inference default,
 * the same choice the Studio App Builder makes, so a project that has one needs no flags at all.
 */
export async function resolveDevelopmentTaskRuntime(
    client: VertesiaClient,
    options: Pick<DevelopmentTaskOptions, 'env' | 'model'>,
): Promise<{ environment: string; model: string }> {
    const requestedEnvironment = options.env?.trim();
    const requestedModel = options.model?.trim();
    // A blank flag (an unset shell variable) means omitted, so it takes the project default too.
    let environment = requestedEnvironment || undefined;
    let model = requestedModel || undefined;
    if (!environment || !model) {
        const project = await client.getProject();
        if (!project?.id) throw new Error('No current project');
        const { configuration } = await client.projects.retrieve(project.id);
        const profile = await client.inferenceProfiles.getDefault(configuration ?? {}, 'agent');
        environment ??= profile?.environment;
        model ??= profile?.model;
    }
    if (!environment)
        throw new Error(
            'No execution environment: pass -e <environment>. List them with "vertesia envs"; ' +
                'the project has no agent default.',
        );
    if (!model)
        throw new Error(
            `No model: pass -m <model>. List the models of ${environment} with ` +
                `"vertesia envs models ${environment}"; the project has no agent default model.`,
        );
    return { environment, model };
}

/** The choices of a task start that a retry has to repeat to start the same run. */
function retryFlags(options: Pick<DevelopmentTaskOptions, 'buildVersion' | 'approvalMode'>): string {
    return `${options.buildVersion ? ' --build-version' : ''}${options.approvalMode ? ` --approval-mode ${options.approvalMode}` : ''}`;
}

/** Why agent/<taskId> cannot be started as it is (the server's 404), or undefined when it exists. */
async function missingTaskBranch(client: VertesiaClient, appId: string, taskId: string): Promise<string | undefined> {
    try {
        await client.apps.getDevelopmentTask(appId, taskId);
        return undefined;
    } catch (error: unknown) {
        if (hasStatus(error, 404)) return error instanceof Error ? error.message : `agent/${taskId} does not exist.`;
        throw error;
    }
}

export async function startDevelopmentTask(
    program: Command,
    appId: string,
    taskId: string,
    options: DevelopmentTaskOptions,
) {
    const prompt = options.prompt?.trim();
    if (!prompt) throw new Error('--prompt is required');
    const client = await getClient(program);
    const { environment, model } = await resolveDevelopmentTaskRuntime(client, options);
    let created: Awaited<ReturnType<typeof createTaskBranch>> | undefined;
    if (options.from?.trim() || options.sourceRef?.trim()) {
        created = await createTaskBranch(client, appId, taskId, options);
    } else {
        // Without a starting point only an existing task starts; a new one fails with the places it can start from.
        const missing = await missingTaskBranch(client, appId, taskId);
        if (missing) {
            await resolveTaskSource(
                client,
                appId,
                taskId,
                options,
                `${missing} To start a new task, pass --from or --source-ref to create its branch.`,
            );
        }
    }
    const run = await client.apps
        .startDevelopmentTask(appId, taskId, {
            prompt,
            environment,
            model,
            build_version: options.buildVersion ?? false,
            ...(options.approvalMode && { tool_approval_mode: options.approvalMode }),
        })
        .catch((error: unknown) => {
            if (!created) throw error;
            // The branch stays: say that the task exists now, and how to start it again.
            const reason = error instanceof Error ? error.message : String(error);
            throw new Error(
                `${reason}\nThe task's branch ${created.name} was created at ${created.commit.slice(0, 12)} and ` +
                    'no run has started on it. To start it, start it without --from or --source-ref: ' +
                    `apps builder development-tasks start ${appId} ${taskId}${retryFlags(options)} --prompt ${shellWord(prompt)}`,
                { cause: error },
            );
        });
    console.log(
        JSON.stringify(
            {
                id: run.id,
                status: run.status,
                workflow_id: run.workflow_id,
                run_id: run.first_workflow_run_id,
                ...('interaction' in run ? { interaction: run.interaction } : {}),
            },
            null,
            2,
        ),
    );
    if (options.follow === false) return;
    let inputRequired = false;
    await client.agents.streamMessages(
        run.id,
        (message, exit) => {
            if (message.message && DEVELOPMENT_TASK_PROGRESS_TYPES.has(message.type)) {
                console.log(`[${AgentMessageType[message.type] ?? message.type}] ${message.message}`);
            }
            const endLine = runEndLine(message, run.id);
            if (endLine) console.error(endLine);
            if (message.type === AgentMessageType.REQUEST_INPUT) {
                inputRequired = true;
                exit?.({ status: 'input_required', message: message.message });
            }
        },
        undefined,
        undefined,
        { closeOnIdle: true },
    );
    if (inputRequired) {
        console.log(`The App Builder is waiting for your answer. Answer it with: agents message ${run.id} "<answer>"`);
    }
}

export async function listDevelopmentTasks(program: Command, appId: string) {
    console.log(JSON.stringify(await (await getClient(program)).apps.listDevelopmentTasks(appId), null, 2));
}

/** How a run's lifecycle reads: whether it ended, which on its own says nothing about whether the work is done. */
function runLifecycle(status: AgentRunStatus | string): string {
    switch (status) {
        case 'created':
            return 'starting';
        case 'running':
            return 'running';
        case 'completed':
            return 'ended';
        case 'failed':
            return 'ended with an error';
        case 'cancelled':
            return 'cancelled';
        default:
            return status;
    }
}

/**
 * Where the run doing the work stands. An interactive run stays open after its work, waiting for the user's next
 * message: "running" alone reads as unfinished work, so an idle run says what it waits for.
 */
function workRunState(outcome: AppDevelopmentTaskOutcome): string {
    if (outcome.process_run_status !== 'running') return runLifecycle(outcome.process_run_status);
    switch (outcome.process_run_activity_state) {
        case 'idle':
            return 'waiting for your next message, with the conversation open';
        case 'working':
            return 'working';
        default:
            return 'running';
    }
}

/** The work's state in words; an unknown value from a newer server is shown as it is. */
function taskStateWords(state: string): string {
    return state === 'in_progress' ? 'in progress' : state;
}

/** What promoting does, and how it is undone: the app's own address serves the promoted version; others are kept. */
export const PROMOTION_NOTE =
    "Promoting points the app's own address at the version you promote; that version does not change, and the " +
    'other versions are kept. To go back, promote another one, such as the version promoted before ' +
    '(apps builder versions list <app> lists them all and marks the one promoted now).';

/**
 * Plain lines for a development task, so a reader can tell whether the work is done without reading the JSON.
 * `Task` is about the work; `Run` and `Conversation` only say whether those runs ended.
 */
export function developmentTaskLines(task: AppDevelopmentTaskDetails, appId: string): string[] {
    const outcome = task.task_outcome;
    const run = task.agent_run;
    const conversation = run
        ? run.status === 'running'
            ? `Conversation: open. Read the App Builder's replies: agents messages ${run.id}; ` +
              `message it: agents message ${run.id} "<message>"`
            : `Conversation: ${runLifecycle(run.status)} (App Builder run ${run.id})`
        : undefined;
    if (!outcome) {
        if (!run) return [`Task: not started. No App Builder run has been started on ${task.branch}.`];
        // An older server reports only the conversation, which is not the work.
        return [
            'Task: unknown. This server does not report whether the work is done, and the conversation can stay ' +
                'open after the work ended.',
            ...(conversation ? [conversation] : []),
        ];
    }
    const lines = [`Task: ${taskStateWords(outcome.state)}${outcome.reason ? ` (${outcome.reason})` : ''}`];
    if (outcome.now) lines.push(`Now: ${outcome.now}`);
    if (outcome.failed_checks?.length) lines.push(`Checks that failed: ${outcome.failed_checks.join('; ')}`);
    lines.push(`Site: ${outcome.summary}`);
    if (outcome.version) {
        const url = outcome.version.app_url ? `, open it at ${outcome.version.app_url}` : '';
        lines.push(
            `Version: ${outcome.version.version_id}${url} (record ${outcome.version.id} for versions launch or promote)`,
        );
    }
    if (outcome.left?.length) lines.push('Left:', ...outcome.left.map((step) => `  - ${step}`));
    // The App Builder agent is both the conversation and the run doing the work. While it waits, telling it what to
    // do keeps the conversation; a new start would end it and start a new builder.
    const builderWaiting =
        outcome.state === 'blocked' && run?.status === 'running' && outcome.process_run_id === run.id;
    if (outcome.state === 'done' && outcome.version && !outcome.version.promoted) {
        lines.push(
            `Next: to make it the version end users get, run: apps builder versions promote ${outcome.version.id}`,
        );
        lines.push(`  ${PROMOTION_NOTE}`);
    } else if (builderWaiting) {
        lines.push(
            'Next: the App Builder is waiting for your message in the open conversation (the Task line says what ' +
                `to tell it): agents message ${run.id} "<message>"`,
        );
    } else if (outcome.retry_same_request) {
        // The platform stopped the work, not the request: the same request, as it was started, is the retry.
        const retry = outcome.retry_same_request;
        lines.push(
            'Next: start the task again with the same request: ' +
                `apps builder development-tasks start ${appId} ${task.id}${retry.build_version ? ' --build-version' : ''} ` +
                `--prompt ${retry.prompt ? shellWord(retry.prompt) : "'<the same request>'"}`,
        );
    } else if (outcome.state === 'blocked' || outcome.state === 'failed' || outcome.state === 'cancelled') {
        lines.push(
            `Next: to try again, run: apps builder development-tasks start ${appId} ${task.id} --build-version ` +
                '--prompt "<what to change>"',
        );
        if (outcome.work_commit) {
            lines.push(
                `  or build a version from the saved work as it is: apps builder versions build ${appId} --source-ref ${task.branch}`,
            );
        }
    }
    lines.push(`Run: ${workRunState(outcome)} (the run doing the work: ${outcome.process_run_id})`);
    if (conversation) lines.push(conversation);
    return lines;
}

export async function getDevelopmentTask(
    program: Command,
    appId: string,
    taskId: string,
    options: { json?: boolean } = {},
) {
    const task = await (await getClient(program)).apps.getDevelopmentTask(appId, taskId);
    printResult(options, task, developmentTaskLines(task, appId));
}

export async function listApps(program: Command, options: { json?: boolean }) {
    const client = await getClient(program);
    const apps = await client.apps.list();
    if (!isReadableOutput(options)) {
        console.log(JSON.stringify(apps, null, 2));
        return;
    }

    if (apps.length === 0) {
        console.log('No apps found.');
        return;
    }

    const names = await client.refs.userNames(apps.map((app) => app.created_by));
    console.log(`Found ${apps.length} app(s):\n`);
    for (const app of apps) console.log(`${appListEntry(app, names).join('\n')}\n`);
}

/**
 * The lines `apps list` prints for one app: its name and id, its description, and who created it. `names` maps a
 * creator ref to a name to show instead.
 */
export function appListEntry(app: AppManifest, names: ReadonlyMap<string, string> = new Map()): string[] {
    const lines = [`${colors.bold(app.name)} [${app.id}]`];
    if (app.description) lines.push(`  ${colors.dim(app.description)}`);
    if (app.created_by) lines.push(`  Created by ${names.get(app.created_by) ?? app.created_by}`);
    return lines;
}

/**
 * The app an argument names, by its record id or its name: every `apps` command that takes an app accepts either,
 * as the server's app routes do. Throws when no app the caller can see has that id or name.
 */
export async function findApp(client: VertesiaClient, appIdOrName: string): Promise<AppManifest> {
    const apps = await client.apps.list();
    // An exact record id wins over a name, so an app named like another app's id cannot shadow it.
    const app = apps.find((app) => app.id === appIdOrName) ?? apps.find((app) => app.name === appIdOrName);
    if (!app) throw new Error(`No app found with ID or name: ${appIdOrName}. See "apps list".`);
    return app;
}

export async function getApp(program: Command, appId: string, _options: Record<string, unknown>) {
    console.log(JSON.stringify(await findApp(await getClient(program), appId), null, 2));
}

export async function createApp(program: Command, options: ManifestOptions) {
    const client = await getClient(program);

    let manifest: AppManifestData;

    if (options.manifestFile) {
        try {
            const content = await readFile(options.manifestFile, 'utf-8');
            manifest = JSON.parse(content) as AppManifestData;
        } catch (err: unknown) {
            if (hasErrorCode(err, 'ENOENT')) {
                console.error(`${colors.red('✗')} File not found: ${options.manifestFile}`);
                process.exit(1);
            }
            throw err;
        }
    } else if (options.manifest) {
        try {
            manifest = JSON.parse(options.manifest) as AppManifestData;
        } catch {
            console.error(`${colors.red('✗')} Invalid JSON in manifest option`);
            process.exit(1);
        }
    } else {
        console.error(`${colors.red('✗')} Either --manifest or --manifest-file must be provided`);
        process.exit(1);
    }

    const result = await client.apps.create(manifest);
    console.log(`${colors.green('✓')} App created successfully`);
    console.log(`  ID: ${result.id}`);
    console.log(`  Name: ${result.name}`);

    // If --install flag is set, install the app and grant permissions
    if (options.install) {
        console.log();
        const installation = await client.apps.install(result.id);
        console.log(`${colors.green('✓')} App installed successfully`);
        console.log(`  Installation ID: ${installation.id}`);
        const user = await grantAppMember(client, installation.id);
        if (user) console.log(`${colors.green('✓')} Permissions granted to ${user}`);
    }
}

/**
 * Gives the signed-in user the app_member role on the installation, as `apps create --install` does. Returns who got
 * it, or undefined when the token names no user. Needs account:admin.
 */
export async function grantAppMember(client: VertesiaClient, installationId: string): Promise<string | undefined> {
    const jwt = await client.getDecodedJWT();
    if (!jwt?.sub) return undefined;
    await client.iam.aces.create({
        principal: jwt.sub,
        principal_type: AccessControlPrincipalType.user,
        resource: installationId,
        resource_type: AccessControlResourceType.app,
        role: SystemRoles.app_member,
    });
    return jwt.email || jwt.sub;
}

export async function updateApp(program: Command, appId: string, options: ManifestOptions) {
    const client = await getClient(program);

    let manifest: AppManifestData;

    if (options.manifestFile) {
        try {
            const content = await readFile(options.manifestFile, 'utf-8');
            manifest = JSON.parse(content) as AppManifestData;
        } catch (err: unknown) {
            if (hasErrorCode(err, 'ENOENT')) {
                console.error(`${colors.red('✗')} File not found: ${options.manifestFile}`);
                process.exit(1);
            }
            throw err;
        }
    } else if (options.manifest) {
        try {
            manifest = JSON.parse(options.manifest) as AppManifestData;
        } catch {
            console.error(`${colors.red('✗')} Invalid JSON in manifest option`);
            process.exit(1);
        }
    } else {
        console.error(`${colors.red('✗')} Either --manifest or --manifest-file must be provided`);
        process.exit(1);
    }

    const current = await findApp(client, appId);
    const result = await client.apps.update(current.id, {
        ...manifest,
        expected_edit_revision: current.edit_revision,
    });
    console.log(`${colors.green('✓')} App updated successfully`);
    console.log(`  ID: ${result.id}`);
    console.log(`  Name: ${result.name}`);
}

async function installationInput(options: SettingsOptions) {
    const settings = await readJsonInput(options.settings, options.settingsFile, '--settings');
    const namespace_overrides = stringMap(
        await readJsonInput(options.namespaces, options.namespacesFile, '--namespaces'),
        '--namespaces',
    );
    const mcp_parameters = collectionParameters(
        await readJsonInput(options.mcpParameters, options.mcpParametersFile, '--mcp-parameters'),
    );
    const mcp_shared_parameters = parameterMap(
        await readJsonInput(options.mcpSharedParameters, options.mcpSharedParametersFile, '--mcp-shared-parameters'),
    );
    if (options.displayName !== undefined && !options.displayName.trim()) {
        throw new Error('--display-name must not be empty');
    }
    return {
        ...(settings !== undefined ? { settings } : {}),
        ...(namespace_overrides !== undefined ? { namespace_overrides } : {}),
        ...(options.displayName !== undefined ? { display_name: options.displayName } : {}),
        ...(mcp_parameters !== undefined ? { mcp_parameters } : {}),
        ...(mcp_shared_parameters !== undefined ? { mcp_shared_parameters } : {}),
    };
}

export async function installApp(program: Command, appId: string, options: SettingsOptions) {
    const input = await installationInput(options);
    const credentials = await readCredentials(options.credentialsFile);
    const client = await getClient(program);
    const result = await client.apps.install(
        appId,
        input.settings,
        credentials.oauth_params,
        credentials.oauth_provider_params,
        credentials.api_key_params,
        input.mcp_parameters,
        input.mcp_shared_parameters,
        {
            instance_key: options.instanceKey,
            display_name: input.display_name,
            namespace_overrides: input.namespace_overrides,
        },
    );
    console.log(`${colors.green('✓')} App installed successfully`);
    console.log(`  Installation ID: ${result.id}`);
    console.log(`  App Manifest ID: ${result.manifest}`);
    console.log(`  Instance Key: ${result.instance_key ?? 'default'}`);
    if (result.display_name) console.log(`  Display Name: ${result.display_name}`);
}

export async function deleteAppInstallation(
    program: Command,
    installationId: string,
    _options: Record<string, unknown>,
) {
    const client = await getClient(program);

    await client.apps.uninstall(installationId);
    console.log(`${colors.green('✓')} App uninstalled successfully`);
}

export async function listInstalledApps(program: Command, options: InstalledAppsOptions) {
    const client = await getClient(program);
    const kind = options.kind;

    const apps = await client.apps.getInstalledApps(kind);

    if (options.json) {
        console.log(JSON.stringify(apps, null, 2));
        return;
    }

    if (apps.length === 0) {
        console.log('No installed apps found that you have access to.');
        return;
    }

    console.log(`Found ${apps.length} installed app(s):\n`);
    apps.forEach((app) => {
        console.log(`${colors.bold(app.manifest.name)} [${app.manifest.id}]`);
        console.log(`  Installation ID: ${app.id}`);
        console.log(`  Instance Key: ${app.instance_key ?? 'default'}`);
        if (app.display_name) console.log(`  Display Name: ${app.display_name}`);
        if (app.namespace_overrides) console.log(`  Namespaces: ${JSON.stringify(app.namespace_overrides)}`);
        if (app.manifest.description) {
            console.log(`  ${colors.dim(app.manifest.description)}`);
        }
        console.log();
    });
}

export async function getAppInstallation(
    program: Command,
    appName: string,
    options: CliOptions<{ id?: boolean; instanceKey?: string }>,
) {
    if (options.id && options.instanceKey !== undefined) throw new Error('--id and --instance-key cannot be combined');
    const client = await getClient(program);

    const candidates =
        options.instanceKey === undefined
            ? undefined
            : (await client.apps.getInstalledApps()).filter(
                  (app) =>
                      (app.manifest.name === appName || app.manifest.id === appName) &&
                      (app.instance_key ?? 'default') === options.instanceKey,
              );
    if (candidates && candidates.length > 1) {
        throw new Error(
            'App name is ambiguous; select the manifest ID with --instance-key or the installation ID with --id',
        );
    }
    const installation = options.id
        ? await client.apps.getAppInstallation(appName)
        : candidates !== undefined
          ? candidates[0]
          : await client.apps.getAppInstallationByName(appName);

    if (!installation) {
        if (!options.id && options.instanceKey === undefined) {
            console.log(`${colors.yellow('⚠')} App "${appName}" is not installed in this project.`);
            return;
        }
        throw new Error('App installation not found or not accessible in this project');
    }

    const permissions = await client.iam.aces.list({
        level: 'resource',
        resource: installation.id,
    });

    // Fetch user or group details for each permission
    const enrichedPermissions = await Promise.all(
        permissions.map(async (perm) => {
            let principalDetails: unknown;
            try {
                if (perm.principal_type === 'user') {
                    principalDetails = await client.users.get(perm.principal);
                } else if (perm.principal_type === 'group') {
                    principalDetails = await client.iam.groups.get(perm.principal);
                }
            } catch {
                // If we can't fetch details, just use the ID
                principalDetails = null;
            }

            return {
                ...perm,
                principal_details: principalDetails,
            };
        }),
    );

    console.log(
        JSON.stringify(
            {
                ...installation,
                permissions: enrichedPermissions,
            },
            null,
            2,
        ),
    );
}

export async function updateAppInstallationSettings(
    program: Command,
    installationId: string,
    options: SettingsOptions,
) {
    const input = await installationInput(options);
    let access_control: AppInstallationPayload['access_control'];
    if (options.accessControl !== undefined) {
        if (!['all', 'ui', 'none', 'null'].includes(options.accessControl)) {
            throw new Error('--access-control must be all, ui, none or null');
        }
        access_control = options.accessControl === 'null' ? null : (options.accessControl as 'all' | 'ui' | 'none');
    }
    if (!Object.keys(input).length && options.accessControl === undefined) {
        throw new Error('Provide settings, a display name, namespaces, MCP parameters or an access-control policy');
    }
    const client = await getClient(program);
    const result = await client.apps.updateInstallationSettings({
        app_id: installationId,
        ...input,
        ...(options.accessControl !== undefined ? { access_control } : {}),
    });
    console.log(`${colors.green('✓')} App settings updated successfully`);
    console.log(`  Installation ID: ${result.id}`);
    console.log(`  App Name: ${result.manifest.name}`);
}
