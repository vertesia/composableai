import type { VertesiaClient } from '@vertesia/client';
import type { AgentRunSearchHit, AppDevelopmentTaskDetails } from '@vertesia/common';
import { describe, expect, it, vi } from 'vitest';
import { developmentTaskLines, resolveDevelopmentTaskRuntime } from './commands.js';

function fakeClient(profile: { environment: string; model?: string } | undefined) {
    const getDefault = vi.fn(async () => profile);
    const client = {
        getProject: vi.fn(async () => ({ id: 'project-1' })),
        projects: { retrieve: vi.fn(async () => ({ id: 'project-1', configuration: { inference: {} } })) },
        inferenceProfiles: { getDefault },
    };
    return { client: client as unknown as VertesiaClient, project: client.getProject, getDefault };
}

describe('resolveDevelopmentTaskRuntime', () => {
    it('uses the flags as given without reading the project', async () => {
        const { client, project } = fakeClient(undefined);
        expect(await resolveDevelopmentTaskRuntime(client, { env: 'env-1', model: 'model-1' })).toEqual({
            environment: 'env-1',
            model: 'model-1',
        });
        expect(project).not.toHaveBeenCalled();
    });

    it('takes the environment and model of the project agent default when the flags are omitted', async () => {
        const { client, getDefault } = fakeClient({ environment: 'env-default', model: 'model-default' });
        expect(await resolveDevelopmentTaskRuntime(client, {})).toEqual({
            environment: 'env-default',
            model: 'model-default',
        });
        expect(getDefault).toHaveBeenCalledWith({ inference: {} }, 'agent');
    });

    it('treats a blank flag, such as an unset shell variable, as omitted', async () => {
        const { client } = fakeClient({ environment: 'env-default', model: 'model-default' });
        expect(await resolveDevelopmentTaskRuntime(client, { env: ' ', model: '' })).toEqual({
            environment: 'env-default',
            model: 'model-default',
        });
    });

    it('lets a flag override the default for one value only', async () => {
        const { client } = fakeClient({ environment: 'env-default', model: 'model-default' });
        expect(await resolveDevelopmentTaskRuntime(client, { model: 'model-1' })).toEqual({
            environment: 'env-default',
            model: 'model-1',
        });
    });

    it('says which flag to pass and how to find its value when the project has no default', async () => {
        const { client } = fakeClient(undefined);
        await expect(resolveDevelopmentTaskRuntime(client, {})).rejects.toThrow('pass -e <environment>');
    });

    it('names the environment to list models for when only the model is missing', async () => {
        const { client } = fakeClient({ environment: 'env-default' });
        await expect(resolveDevelopmentTaskRuntime(client, {})).rejects.toThrow('envs models env-default');
    });
});

describe('developmentTaskLines', () => {
    const conversation: AgentRunSearchHit = {
        id: 'agent-run-1',
        score: 1,
        status: 'running',
        started_at: '2026-11-27T09:47:00.000Z',
        started_by: 'user-1',
        interactive: true,
        created_at: '2026-11-27T09:47:00.000Z',
        updated_at: '2026-11-27T09:47:18.000Z',
    };
    const task: AppDevelopmentTaskDetails = {
        id: 'blog',
        branch: 'agent/blog',
        source_commit: 'c'.repeat(40),
        agent_run: conversation,
    };

    it('says whether the work is done apart from whether its runs ended', () => {
        const lines = developmentTaskLines(
            {
                ...task,
                task_outcome: {
                    state: 'blocked',
                    reason: 'The checks could not run.',
                    failed_checks: ['Automated tests (unit tests)'],
                    summary: "No version has been built from this task's work yet.",
                    process_run_id: 'process-1',
                    process_run_status: 'completed',
                },
            },
            'site',
        );
        expect(lines).toEqual([
            'Task: blocked (The checks could not run.)',
            'Checks that failed: Automated tests (unit tests)',
            "Site: No version has been built from this task's work yet.",
            'Next: to try again, run: apps builder development-tasks start site blog --build-version --prompt "<what to change>"',
            'Run: ended (the run doing the work: process-1)',
            "Conversation: open. Read the App Builder's replies: agents messages agent-run-1; " +
                'message it: agents message agent-run-1 "<message>"',
        ]);
        expect(lines.join('\n')).not.toMatch(/completed/);
    });

    it('says to start the same request again when the platform, not the request, stopped the work', () => {
        const lines = developmentTaskLines(
            {
                ...task,
                task_outcome: {
                    state: 'blocked',
                    reason: 'The platform could not start a workspace for this task.',
                    retry_same_request: { prompt: 'A blog with "ten fish" ratings', build_version: true },
                    summary: "No version has been built from this task's work yet.",
                    process_run_id: 'process-1',
                    process_run_status: 'completed',
                },
            },
            'site',
        );
        expect(lines).toContain(
            'Next: start the task again with the same request: apps builder development-tasks start site blog ' +
                `--build-version --prompt 'A blog with "ten fish" ratings'`,
        );
        expect(lines.join('\n')).not.toContain('<what to change>');
    });

    // The App Builder was waiting in the open conversation, and the Next line said to start the task again.
    it('says to tell a waiting App Builder what to do, not to start the task again', () => {
        const lines = developmentTaskLines(
            {
                ...task,
                task_outcome: {
                    state: 'blocked',
                    reason: 'The platform could not run these checks: App browser tests.',
                    retry_same_request: { prompt: 'A quiz calendar', build_version: false },
                    summary: "No version has been built from this task's work yet.",
                    process_run_id: 'agent-run-1',
                    process_run_status: 'running',
                },
            },
            'site',
        );
        expect(lines).toContain(
            'Next: the App Builder is waiting for your message in the open conversation (the Task line says what ' +
                'to tell it): agents message agent-run-1 "<message>"',
        );
        expect(lines.join('\n')).not.toContain('development-tasks start');
    });

    // A done task's App Builder stays open for the next message, and "Run: running" read as unfinished work.
    it('says the run waits for the next message when it is idle, and that it works when it is', () => {
        const runLine = (process_run_activity_state?: 'working' | 'idle') =>
            developmentTaskLines(
                {
                    ...task,
                    task_outcome: {
                        state: 'done',
                        summary: 'Version v1 holds this work, and it is not promoted.',
                        process_run_id: 'agent-run-1',
                        process_run_status: 'running',
                        ...(process_run_activity_state && { process_run_activity_state }),
                    },
                },
                'site',
            ).find((line) => line.startsWith('Run: '));
        expect(runLine('idle')).toBe(
            'Run: waiting for your next message, with the conversation open (the run doing the work: agent-run-1)',
        );
        expect(runLine('working')).toBe('Run: working (the run doing the work: agent-run-1)');
        // An older server does not say.
        expect(runLine()).toBe('Run: running (the run doing the work: agent-run-1)');
    });

    it('names what is happening now, the version that holds the work and what is left', () => {
        const lines = developmentTaskLines(
            {
                ...task,
                agent_run: { ...conversation, status: 'completed' },
                task_outcome: {
                    state: 'in_progress',
                    summary: 'Version v1 holds an earlier commit.',
                    now: 'Write the changes (attempt 2 of up to 3): Fix what the checks found',
                    left: ['Save and check the changes', 'Build a version of the app'],
                    version: { id: 'record-1', version_id: 'v1', app_url: 'https://apps.example.test/v1/' },
                    process_run_id: 'process-1',
                    process_run_status: 'running',
                },
            },
            'site',
        );
        expect(lines).toEqual([
            'Task: in progress',
            'Now: Write the changes (attempt 2 of up to 3): Fix what the checks found',
            'Site: Version v1 holds an earlier commit.',
            'Version: v1, open it at https://apps.example.test/v1/ (record record-1 for versions launch or promote)',
            'Left:',
            '  - Save and check the changes',
            '  - Build a version of the app',
            'Run: running (the run doing the work: process-1)',
            'Conversation: ended (App Builder run agent-run-1)',
        ]);
    });

    it('offers to build the saved work of a blocked task as it is', () => {
        const lines = developmentTaskLines(
            {
                ...task,
                task_outcome: {
                    state: 'blocked',
                    reason: 'The checks could not run.',
                    summary: "No version has been built from this task's work yet.",
                    work_commit: 'c'.repeat(40),
                    process_run_id: 'process-1',
                    process_run_status: 'completed',
                },
            },
            'site',
        );
        expect(lines).toContain(
            '  or build a version from the saved work as it is: apps builder versions build site --source-ref agent/blog',
        );
    });

    it('says how to promote a finished version that end users do not get yet', () => {
        const lines = developmentTaskLines(
            {
                ...task,
                task_outcome: {
                    state: 'done',
                    summary: 'Version v2 holds this work, and it is not promoted.',
                    version: { id: 'record-2', version_id: 'v2', promoted: false },
                    process_run_id: 'process-1',
                    process_run_status: 'completed',
                },
            },
            'site',
        );
        expect(lines).toContain(
            'Next: to make it the version end users get, run: apps builder versions promote record-2',
        );
        // Whether promotion can be undone, said where the customer is told to promote.
        expect(lines.join('\n')).toMatch(/To go back, promote another one, such as the version promoted before/);
    });

    it("does not read an older server's open conversation as work in progress", () => {
        const lines = developmentTaskLines(task, 'site');
        expect(lines[0]).toMatch(/^Task: unknown\. This server does not report whether the work is done/);
        expect(lines[1]).toMatch(/^Conversation: open/);
    });

    it('says a task with no run has not started', () => {
        const { agent_run: _conversation, ...branchOnly } = task;
        expect(developmentTaskLines(branchOnly, 'site')).toEqual([
            'Task: not started. No App Builder run has been started on agent/blog.',
        ]);
    });
});
