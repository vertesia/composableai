import type { AppVersionRecord } from '@vertesia/common';

const DEVELOPMENT_TASK_BRANCH_PREFIX = 'agent/';

/** How many characters of a commit are shown. */
const SHORT_COMMIT_LENGTH = 12;

/** A commit as it is shown: its first 12 characters. */
export function shortAppCommit(commit: string): string {
    return commit.slice(0, SHORT_COMMIT_LENGTH);
}

/**
 * When a version was built. A failed build has no `built_at`, so it is dated by when it failed. Not `updated_at`,
 * which moves whenever the record does, a promotion of another version included.
 */
export function appVersionBuiltAt(version: AppVersionRecord): string {
    return version.built_at ?? version.checked_at ?? version.created_at;
}

/** Which line of work a version holds: its branch and commit, and the development task when there is one. */
export interface AppVersionSource {
    /** The branch it was built from, when it was built from one. */
    branch?: string;
    /** The commit it was built from. */
    commit?: string;
    /** `<branch>@<commit>`, or `commit <commit>` without a branch (commits shortened). */
    label?: string;
    /**
     * The development task whose work it holds: the task whose run built it, or, for a version built by hand from a
     * task's branch, that task.
     */
    development_task_id?: string;
    /** True when it holds a task's work but was built by hand from its branch, not by the task's run. */
    built_outside_task_run?: boolean;
}

/**
 * Where a version's source came from. A record names its branch in `source_git.branch`, or, when it was built from a
 * branch ref, in `source_git.ref`; its commit in `source_commit`, or in `source_git.commit`.
 */
export function appVersionSource(version: AppVersionRecord): AppVersionSource {
    const git = version.storage?.source_git;
    const branch = git?.branch || (git?.ref_type === 'branch' ? git.ref : undefined) || undefined;
    const commit = version.source_commit || git?.commit || undefined;
    const short = commit ? shortAppCommit(commit) : undefined;
    const label = branch ? `${branch}${short ? `@${short}` : ''}` : short && `commit ${short}`;
    const branchTask = branch?.startsWith(DEVELOPMENT_TASK_BRANCH_PREFIX)
        ? branch.slice(DEVELOPMENT_TASK_BRANCH_PREFIX.length)
        : undefined;
    return {
        ...(branch && { branch }),
        ...(commit && { commit }),
        ...(label && { label }),
        ...(version.development_task_id
            ? { development_task_id: version.development_task_id }
            : branchTask && { development_task_id: branchTask, built_outside_task_run: true }),
    };
}

/**
 * A version of an App Builder app as its owner is told about it: which line of work it holds, when and by whom it was
 * built, and whether it is the version the app's users get. The CLI's `apps versions list` and the MCP's
 * `list_app_versions` print it; Studio's App Builder reads its versions with the same helpers
 * ({@link appVersionSource}, {@link appVersionBuiltAt}, {@link compareAppVersionsByBuild}), so every surface describes
 * and orders a version the same way.
 */
export interface AppVersionSummary {
    /** The version's name, the build time it is called by (`20261130T100505919Z`). */
    version_id: string;
    /** The version's record id, which promoting and launching a version take. */
    record_id: string;
    state: AppVersionRecord['state'];
    /** True for the version the app's users get. */
    promoted: boolean;
    /**
     * The development task whose work it holds: the task whose run built it, or, for a version built by hand from a
     * task's branch, that task. Absent for a version of no task, such as the app's first build from its template.
     */
    development_task_id?: string;
    /** True when the version holds a task's work but was built by hand from its branch, not by the task's run. */
    built_outside_task_run?: boolean;
    /** Where its source came from: `<branch>@<commit>`, or `commit <commit>` without a branch (commits shortened). */
    source?: string;
    /** When it was built; for a failed build, when it failed. */
    built_at: string;
    /** Who it was built for: the user's name when it could be read, otherwise their principal ref. */
    built_by?: string;
    title?: string;
    /** The version's own address, which stays the same whichever version is promoted. */
    app_url?: string;
}

/** Newest build first, the order App Builder in Studio lists versions in. */
export function compareAppVersionsByBuild(left: AppVersionRecord, right: AppVersionRecord): number {
    return (
        Date.parse(appVersionBuiltAt(right)) - Date.parse(appVersionBuiltAt(left)) ||
        Date.parse(right.created_at) - Date.parse(left.created_at)
    );
}

/**
 * Who a version was built for. The server records the principal a build acts for; versions recorded earlier hold the
 * build's agent token ref, `agent:<account>:<project>:<issued-at>:<ref of the principal it acts for>`, whose last part
 * is the builder.
 */
export function appVersionBuilder(createdBy: string | undefined): string | undefined {
    if (!createdBy) return undefined;
    const parts = createdBy.split(':');
    return parts[0] === 'agent' && parts.length >= 6 ? parts.slice(4).join(':') : createdBy;
}

/**
 * Describe a version for its owner. `names` maps a builder's principal ref to a name to show instead (see
 * `RefsApi.userNames`).
 */
export function summarizeAppVersion(
    version: AppVersionRecord,
    names: ReadonlyMap<string, string> = new Map(),
): AppVersionSummary {
    const source = appVersionSource(version);
    const builder = appVersionBuilder(version.created_by);
    return {
        version_id: version.version_id,
        record_id: version.id,
        state: version.state,
        promoted: version.promoted === true,
        ...(source.development_task_id && { development_task_id: source.development_task_id }),
        ...(source.built_outside_task_run && { built_outside_task_run: true }),
        ...(source.label && { source: source.label }),
        built_at: appVersionBuiltAt(version),
        ...(builder && { built_by: names.get(builder) ?? builder }),
        ...(version.title && { title: version.title }),
        ...(version.urls?.app_url && { app_url: version.urls.app_url }),
    };
}
