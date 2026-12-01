import type {
    AppDevelopmentTaskDetails,
    AppDevelopmentTaskList,
    AppRepoRefs,
    AppVersionRecord,
} from '@vertesia/common';
import pLimit from 'p-limit';
import { appVersionBuiltAt, appVersionSource, compareAppVersionsByBuild, shortAppCommit } from './AppVersionSummary.js';

/**
 * Where a new development task starts, by what it is rather than by git ref:
 *
 * - `live`: the source commit of the promoted version, the one end users get.
 * - `version:<version_id>`: the source commit of that version.
 * - `task:<task_id>`: the current head of that task's branch, its latest saved work.
 * - `template`: the app's default branch, the empty scaffold the app was created from.
 *
 * Each resolves to an exact commit, which is what a new task branch is created from.
 */
export type AppTaskStart =
    | { kind: 'live' }
    | { kind: 'version'; version: string }
    | { kind: 'task'; task: string }
    | { kind: 'template' };

export type AppTaskStartKind = AppTaskStart['kind'];

/** One place a new development task can start from, resolved to its commit. */
export interface AppTaskStartingPoint {
    /** The value that names it: `live`, `version:<version_id>`, `task:<task_id>` or `template`. */
    from: string;
    kind: AppTaskStartKind;
    /** Exact commit the new task branch is created from. */
    commit: string;
    /** The branch the commit comes from, when known. */
    branch?: string;
    /** When the version was built, or when the task's last commit was made. */
    date?: string;
    version?: {
        /** Version record id, as `apps versions promote` takes it. */
        id: string;
        version_id: string;
        promoted: boolean;
        development_task_id?: string;
        title?: string;
    };
    task?: {
        id: string;
        branch: string;
        /** Whether the task's work is done (`task_outcome.state`), when it was read. */
        state?: string;
    };
    /** The commit is the template's: starting here starts from the empty scaffold. */
    same_as_template: boolean;
    /** Built or committed after the live version was built, so it may hold work end users do not have yet. */
    after_live: boolean;
    /** What it is, in one line, without the value that names it. */
    summary: string;
}

/** Every place a new development task of an app can start from. */
export interface AppTaskStartingPoints {
    app_id: string;
    /** The promoted version, when one is promoted and its source commit is known. */
    live?: AppTaskStartingPoint;
    /** Ready versions other than the live one, newest build first. */
    versions: AppTaskStartingPoint[];
    /** Development tasks, latest commit first. */
    tasks: AppTaskStartingPoint[];
    /** The default branch, when it resolves to a commit. */
    template?: AppTaskStartingPoint;
    /**
     * The promoted version, when one is promoted but its record has no source commit (an old or hand-made record): it
     * cannot be started from, so there is no `live`, though a version is promoted.
     */
    promoted_without_commit?: { id: string; version_id: string };
}

/**
 * A new task's branch, agent/<task_id>, exists already: the task exists. `task` is that task as it is now, so the
 * caller can say how to continue it (start it without a starting point) rather than create it again.
 */
export class AppTaskExistsError extends Error {
    constructor(
        public readonly task: AppDevelopmentTaskDetails,
        options?: { cause?: unknown },
    ) {
        super(
            `Development task ${task.id} already exists: its branch ${task.branch} is at ` +
                `${shortAppCommit(task.source_commit)}${task.agent_run ? '' : ', and no App Builder run has started on it yet'}.`,
            options,
        );
        this.name = 'AppTaskExistsError';
    }
}

/** A starting point that does not exist, or a value that names none. `choices` holds the ones that do. */
export class AppTaskStartError extends Error {
    constructor(
        message: string,
        public readonly choices: AppTaskStartingPoints,
    ) {
        super(message);
        this.name = 'AppTaskStartError';
    }
}

const TASK_BRANCH_PREFIX = 'agent/';

/** The accepted forms, for messages. */
export const APP_TASK_START_FORMS = ['live', 'version:<version_id>', 'task:<task_id>', 'template'] as const;

/** Read a starting point from its name (`live`, `version:<id>`, `task:<id>`, `template`); undefined if it is not one. */
export function parseAppTaskStart(value: string): AppTaskStart | undefined {
    const text = value.trim();
    if (text === 'live') return { kind: 'live' };
    if (text === 'template') return { kind: 'template' };
    const separator = text.indexOf(':');
    if (separator < 0) return undefined;
    const prefix = text.slice(0, separator);
    const id = text.slice(separator + 1).trim();
    if (!id) return undefined;
    if (prefix === 'version') return { kind: 'version', version: id };
    if (prefix === 'task') {
        const task = id.startsWith(TASK_BRANCH_PREFIX) ? id.slice(TASK_BRANCH_PREFIX.length) : id;
        return task ? { kind: 'task', task } : undefined;
    }
    return undefined;
}

/** The name of a starting point, the inverse of {@link parseAppTaskStart}. */
export function formatAppTaskStart(start: AppTaskStart): string {
    switch (start.kind) {
        case 'version':
            return `version:${start.version}`;
        case 'task':
            return `task:${start.task}`;
        default:
            return start.kind;
    }
}

function at(branch: string | undefined, commit: string): string {
    return branch ? `${branch}@${shortAppCommit(commit)}` : `commit ${shortAppCommit(commit)}`;
}

function isAfter(date: string | undefined, than: string | undefined): boolean {
    if (!date || !than) return false;
    const left = Date.parse(date);
    const right = Date.parse(than);
    return Number.isFinite(left) && Number.isFinite(right) && left > right;
}

/** A ready version with the commit it was built from, which a task branch can be created at. */
interface UsableVersion {
    record: AppVersionRecord;
    commit: string;
    branch?: string;
}

function versionPoint(
    { record: version, commit, branch }: UsableVersion,
    context: { templateCommit?: string; liveBuiltAt?: string },
): AppTaskStartingPoint {
    const builtAt = appVersionBuiltAt(version);
    const promoted = version.promoted === true;
    const sameAsTemplate = commit === context.templateCommit;
    const afterLive = !promoted && isAfter(builtAt, context.liveBuiltAt);
    const origin = version.development_task_id ? `, from task ${version.development_task_id}` : '';
    const notes = [
        ...(promoted ? [] : ['not promoted']),
        ...(afterLive ? ['built after the live version'] : []),
        ...(sameAsTemplate ? ['the same commit as the template: no work beyond the empty scaffold'] : []),
    ];
    return {
        from: promoted ? 'live' : `version:${version.version_id}`,
        kind: promoted ? 'live' : 'version',
        commit,
        branch,
        date: builtAt,
        version: {
            id: version.id,
            version_id: version.version_id,
            promoted,
            development_task_id: version.development_task_id,
            title: version.title,
        },
        same_as_template: sameAsTemplate,
        after_live: afterLive,
        summary:
            `${promoted ? 'live version' : 'version'} ${version.version_id} (${at(branch, commit)}, ` +
            `built ${builtAt}${origin})${notes.length ? `, ${notes.join(', ')}` : ''}`,
    };
}

function taskPoint(
    task: AppDevelopmentTaskList['tasks'][number],
    state: string | undefined,
    context: {
        templateCommit?: string;
        liveCommit?: string;
        liveBuiltAt?: string;
        versionByCommit: Map<string, string>;
    },
): AppTaskStartingPoint {
    const sameAsTemplate = task.source_commit === context.templateCommit;
    const afterLive = task.source_commit !== context.liveCommit && isAfter(task.commit_date, context.liveBuiltAt);
    const builtAs =
        task.source_commit === context.liveCommit ? undefined : context.versionByCommit.get(task.source_commit);
    const notes = [
        ...(state ? [`work ${state.replace(/_/g, ' ')}`] : []),
        ...(task.source_commit === context.liveCommit ? ['the same commit as the live version'] : []),
        ...(builtAs ? [`the same commit as version ${builtAs}`] : []),
        ...(afterLive ? ['changed after the live version was built'] : []),
        ...(sameAsTemplate ? ['the same commit as the template: no work beyond the empty scaffold'] : []),
    ];
    return {
        from: `task:${task.id}`,
        kind: 'task',
        commit: task.source_commit,
        branch: task.branch,
        date: task.commit_date,
        task: { id: task.id, branch: task.branch, ...(state ? { state } : {}) },
        same_as_template: sameAsTemplate,
        after_live: afterLive,
        summary:
            `latest work of task ${task.id} (${at(task.branch, task.source_commit)}` +
            `${task.commit_date ? `, last commit ${task.commit_date}` : ''})${notes.length ? `, ${notes.join(', ')}` : ''}`,
    };
}

/**
 * Build the starting points of an app from what the API returns: its versions, its development tasks with their
 * outcomes when read, and its git refs. Versions without a source commit (failed builds, old records) are left out;
 * a promoted one is named in `promoted_without_commit`.
 */
export function buildAppTaskStartingPoints(input: {
    app_id: string;
    versions: AppVersionRecord[];
    tasks: AppDevelopmentTaskList;
    refs?: AppRepoRefs;
    task_states?: ReadonlyMap<string, string>;
}): AppTaskStartingPoints {
    const defaultBranch = input.refs?.default_branch ?? input.tasks.default_branch;
    const templateRef = defaultBranch ? input.refs?.branches.find((ref) => ref.name === defaultBranch) : undefined;
    const templateCommit = templateRef?.commit;
    const ready = input.versions.filter((version) => version.kind === 'version' && version.state === 'ready');
    const usable = ready.sort(compareAppVersionsByBuild).flatMap((record): UsableVersion[] => {
        const { commit, branch } = appVersionSource(record);
        return commit ? [{ record, commit, ...(branch && { branch }) }] : [];
    });
    const promoted = usable.find((version) => version.record.promoted === true);
    const promotedRecord = ready.find((version) => version.promoted === true);
    const liveBuiltAt = promoted ? appVersionBuiltAt(promoted.record) : undefined;
    const live = promoted ? versionPoint(promoted, { templateCommit }) : undefined;
    const versions = usable
        .filter((version) => version !== promoted)
        .map((version) => versionPoint(version, { templateCommit, liveBuiltAt }));
    // Newest build first, so a commit built more than once names its latest version.
    const versionByCommit = new Map<string, string>();
    for (const point of versions) {
        if (point.version && !versionByCommit.has(point.commit))
            versionByCommit.set(point.commit, point.version.version_id);
    }
    const tasks = [...input.tasks.tasks]
        .sort((left, right) => (right.commit_date ?? '').localeCompare(left.commit_date ?? ''))
        .map((task) =>
            taskPoint(task, input.task_states?.get(task.id), {
                templateCommit,
                liveCommit: promoted?.commit,
                liveBuiltAt,
                versionByCommit,
            }),
        );
    const template: AppTaskStartingPoint | undefined =
        templateRef && defaultBranch
            ? {
                  from: 'template',
                  kind: 'template',
                  commit: templateRef.commit,
                  branch: defaultBranch,
                  date: templateRef.commit_date,
                  same_as_template: true,
                  after_live: false,
                  summary:
                      `the empty template the app was scaffolded from (${at(defaultBranch, templateRef.commit)}), ` +
                      'without any development task work',
              }
            : undefined;
    return {
        app_id: input.app_id,
        live,
        versions,
        tasks,
        template,
        ...(!promoted &&
            promotedRecord && {
                promoted_without_commit: { id: promotedRecord.id, version_id: promotedRecord.version_id },
            }),
    };
}

/** Every starting point, in the order a reader should consider them. */
export function listAppTaskStartingPoints(points: AppTaskStartingPoints): AppTaskStartingPoint[] {
    return [
        ...(points.live ? [points.live] : []),
        ...points.tasks,
        ...points.versions,
        ...(points.template ? [points.template] : []),
    ];
}

/** Pick the starting point a name refers to, or explain why there is none. */
export function selectAppTaskStartingPoint(points: AppTaskStartingPoints, from: string): AppTaskStartingPoint {
    const start = parseAppTaskStart(from);
    if (!start) {
        throw new AppTaskStartError(
            `"${from}" is not a starting point. Use one of: ${APP_TASK_START_FORMS.join(', ')}.`,
            points,
        );
    }
    switch (start.kind) {
        case 'live':
            if (points.live) return points.live;
            throw new AppTaskStartError(`${points.app_id} has no live version: ${noLiveReason(points)}.`, points);
        case 'template':
            if (points.template) return points.template;
            throw new AppTaskStartError(
                `The default branch of ${points.app_id} does not resolve to a commit, so "template" names nothing.`,
                points,
            );
        case 'version': {
            const found = [...(points.live ? [points.live] : []), ...points.versions].find(
                (point) => point.version?.version_id === start.version || point.version?.id === start.version,
            );
            if (found) return found;
            throw new AppTaskStartError(
                `${points.app_id} has no ready version ${start.version} with a source commit.`,
                points,
            );
        }
        case 'task': {
            const found = points.tasks.find((point) => point.task?.id === start.task);
            if (found) return found;
            throw new AppTaskStartError(`${points.app_id} has no development task ${start.task}.`, points);
        }
    }
}

/**
 * How many of an app's development tasks, newest commit first, have their details read for a listing. Each read is
 * several backend queries, so an app with many tasks lists the older ones without their outcome.
 */
export const APP_TASK_DETAILS_LIMIT = 20;

/** How many task details are read at the same time. */
const APP_TASK_DETAILS_CONCURRENCY = 4;

/**
 * The details of the most recent tasks, newest commit first: at most `limit`, a few at a time. A task that is not
 * read, or cannot be read, is left out.
 */
export async function readAppTaskDetails(
    tasks: AppDevelopmentTaskList['tasks'],
    getTask: (taskId: string) => Promise<AppDevelopmentTaskDetails>,
    limit = APP_TASK_DETAILS_LIMIT,
): Promise<Map<string, AppDevelopmentTaskDetails>> {
    const newest = [...tasks]
        .sort((left, right) => (right.commit_date ?? '').localeCompare(left.commit_date ?? ''))
        .slice(0, Math.max(0, limit));
    const read = pLimit(APP_TASK_DETAILS_CONCURRENCY);
    const details = await Promise.all(
        newest.map((task) =>
            read(async (): Promise<[string, AppDevelopmentTaskDetails][]> => {
                try {
                    return [[task.id, await getTask(task.id)]];
                } catch {
                    return [];
                }
            }),
        ),
    );
    return new Map(details.flat());
}

/** The work state of each task whose details were read, by task id: what a starting point of the task notes. */
export function appTaskStates(details: ReadonlyMap<string, AppDevelopmentTaskDetails>): Map<string, string> {
    const states = new Map<string, string>();
    for (const [taskId, task] of details) {
        const state = task.task_outcome?.state;
        if (state) states.set(taskId, state);
    }
    return states;
}

/** The work state of the most recent tasks (see {@link readAppTaskDetails}). Other tasks are left without one. */
export async function readAppTaskStates(
    tasks: AppDevelopmentTaskList['tasks'],
    getTask: (taskId: string) => Promise<AppDevelopmentTaskDetails>,
    limit = APP_TASK_DETAILS_LIMIT,
): Promise<Map<string, string>> {
    return appTaskStates(await readAppTaskDetails(tasks, getTask, limit));
}

/** Why an app has no live starting point. */
function noLiveReason(points: AppTaskStartingPoints): string {
    const promoted = points.promoted_without_commit;
    return promoted
        ? `the promoted version ${promoted.version_id} has no recorded source commit, so "live" names nothing; ` +
              'start from another version or a task'
        : 'no version is promoted, so "live" names nothing';
}

/**
 * Which starting point continues this app, in words, for the message that lists the choices. `name` writes a
 * starting point the way the caller passes it, such as `--from live` or `from "live"`.
 */
export function appTaskStartAdvice(points: AppTaskStartingPoints, name: (from: string) => string): string {
    const newestTask = points.tasks.find((point) => !point.same_as_template);
    const live = points.live && !points.live.same_as_template ? points.live : undefined;
    const lines = live
        ? [
              `To continue the app as end users have it, use ${name(live.from)}. To carry on with a task's work ` +
                  `that is not promoted yet, use ${name('task:<taskId>')} for that task.`,
          ]
        : [
              `${
                  points.live
                      ? 'The live version is only the empty template'
                      : points.promoted_without_commit
                        ? `The promoted version ${points.promoted_without_commit.version_id} has no recorded source commit`
                        : 'No version is promoted'
              }, so to ` +
                  'continue the app, start from the work you want to continue' +
                  (newestTask
                      ? `: the newest is ${name(newestTask.from)}.`
                      : ', a version or a task; this app has none with work beyond the template yet.'),
          ];
    lines.push(`${name('template')} is the empty scaffold: use it only to start over from nothing.`);
    return lines.join(' ');
}
