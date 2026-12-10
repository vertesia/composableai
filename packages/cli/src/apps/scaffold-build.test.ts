import type { AppBuildProgress } from '@vertesia/common';
import { Command } from 'commander';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { followAppBuild, scaffoldApp } from './commands.js';

const mocks = vi.hoisted(() => ({ getClient: vi.fn() }));
vi.mock('../client.js', () => ({ getClient: mocks.getClient }));
vi.mock('node:timers/promises', () => ({ setTimeout: vi.fn(async () => undefined) }));

function progress(status: AppBuildProgress['status'], step: string, extra: Partial<AppBuildProgress> = {}) {
    return { status, step, updated_at: '2026-11-25T14:35:00Z', ...extra } as AppBuildProgress;
}

function sequence(...items: AppBuildProgress[]) {
    let index = 0;
    return async () => items[Math.min(index++, items.length - 1)];
}

describe('followAppBuild', () => {
    it('reports each change of step and returns the completed build with its version', async () => {
        const seen: string[] = [];
        const done = await followAppBuild(
            sequence(
                progress('queued', 'queued'),
                progress('queued', 'queued'),
                progress('building', 'building source'),
                progress('completed', 'built', { version_id: 'v1', app_url: 'https://app.example.test/x' }),
            ),
            (update) => seen.push(`${update.status}:${update.step}`),
            0,
        );
        expect(seen).toEqual(['queued:queued', 'building:building source', 'completed:built']);
        expect(done).toMatchObject({ status: 'completed', version_id: 'v1' });
    });

    it('gives up on a build that never leaves the queue', async () => {
        await expect(
            followAppBuild(sequence(progress('queued', 'waiting for workflow worker')), () => undefined, 0, 0),
        ).rejects.toThrow('"waiting for workflow worker" after 0 minutes; it looks stuck');
    });

    it('returns a failed build instead of polling forever', async () => {
        const done = await followAppBuild(
            sequence(progress('building', 'building'), progress('failed', 'failed', { error: 'npm ci exited 1' })),
            () => undefined,
            0,
        );
        expect(done).toMatchObject({ status: 'failed', error: 'npm ci exited 1' });
    });
});

describe('scaffoldApp', () => {
    it('exits with the build error when the initial version build fails', async () => {
        vi.spyOn(console, 'log').mockImplementation(() => undefined);
        const build = { workflow_id: 'AppBuild:1', run_id: 'run-1', app_id: 'site' };
        mocks.getClient.mockResolvedValue({
            apps: {
                startScaffold: vi.fn(async () => ({ workflow_id: 'AppScaffold:1', run_id: 'run-0', app_id: 'site' })),
                getBuildProgress: sequence(progress('failed', 'failed', { error: 'tsc found 2 errors' })),
            },
            workflows: {
                streamMessages: vi.fn(async (_workflowId: string, _runId: string, onMessage: (m: object) => void) => {
                    onMessage({
                        details: {
                            app_scaffold_progress: {
                                status: 'completed',
                                step: 'completed; initial version build started',
                                initial_version_build: build,
                            },
                        },
                    });
                }),
            },
        });

        await expect(scaffoldApp(new Command(), 'site', {})).rejects.toThrow(
            'Initial version build failed: tsc found 2 errors',
        );
    });
});

const stdoutIsTTY = process.stdout.isTTY;

describe('scaffoldApp with a description', () => {
    afterEach(() => {
        process.exitCode = undefined;
    });

    const build = { workflow_id: 'AppBuild:1', run_id: 'run-1', app_id: 'site' };
    const description = 'A recipe blog with one page per recipe';

    function client(options: { startScaffold: ReturnType<typeof vi.fn>; developmentTask?: object }) {
        // Everything printed in order, notes on stderr included, and what reached stdout alone.
        const logs: string[] = [];
        const stdout: string[] = [];
        vi.spyOn(console, 'log').mockImplementation((line: unknown) => {
            logs.push(String(line));
            stdout.push(String(line));
        });
        vi.spyOn(console, 'error').mockImplementation((line: unknown) => {
            logs.push(String(line));
        });
        const fake = {
            getProject: vi.fn(async () => ({ id: 'project-1' })),
            projects: { retrieve: vi.fn(async () => ({ id: 'project-1', configuration: {} })) },
            inferenceProfiles: { getDefault: vi.fn(async () => ({ environment: 'env-1', model: 'model-1' })) },
            apps: {
                startScaffold: options.startScaffold,
                getBuildProgress: sequence(progress('completed', 'built', { version_id: '20260101T000000000Z' })),
                getDevelopmentTask: vi.fn(async () => ({
                    id: 'initial',
                    branch: 'agent/initial',
                    agent_run: { id: 'run-9', status: 'running' },
                })),
            },
            workflows: {
                streamMessages: vi.fn(async (_workflowId: string, _runId: string, onMessage: (m: object) => void) => {
                    onMessage({
                        details: {
                            app_scaffold_progress: {
                                status: 'completed',
                                step: 'completed',
                                initial_version_build: build,
                                ...(options.developmentTask ? { development_task: options.developmentTask } : {}),
                            },
                        },
                    });
                }),
            },
        };
        mocks.getClient.mockResolvedValue(fake);
        return { fake, logs, stdout };
    }
    const started = { workflow_id: 'AppScaffold:1', run_id: 'run-0', app_id: 'site', create_version: true };
    const announced = { ...started, development_task: { task_id: 'initial', branch: 'agent/initial' } };

    it('asks the scaffold to build the description, names the task, and calls the first version the template', async () => {
        const startScaffold = vi.fn(async () => announced);
        const { logs } = client({
            startScaffold,
            developmentTask: { task_id: 'initial', branch: 'agent/initial', agent_run_id: 'run-9' },
        });

        await scaffoldApp(new Command(), 'site', { description });

        expect(startScaffold).toHaveBeenCalledWith(
            expect.objectContaining({ description, development_task: { environment: 'env-1', model: 'model-1' } }),
        );
        const output = logs.join('\n');
        expect(output).toContain('Development task initial (branch agent/initial) will build your description');
        expect(output).toContain('Follow it: apps builder development-tasks get site initial');
        expect(output).toContain(
            'Template version: 20260101T000000000Z. It is the template the app starts from, not your description',
        );
    });

    it('says so when the app was created without a permission it is allowed by default', async () => {
        const permissions_note = 'The app site was created without "Read content" (content:read).';
        const { logs } = client({
            startScaffold: vi.fn(async () => ({
                ...announced,
                oauth_scopes: ['openid', 'profile', 'offline_access'],
                permissions_note,
            })),
        });

        await scaffoldApp(new Command(), 'site', { description, follow: false });

        expect(logs).toContain(permissions_note);
    });

    it('says to follow the scaffold first, and the task once the scaffold is ready, when it does not follow', async () => {
        const { logs } = client({ startScaffold: vi.fn(async () => announced) });

        await scaffoldApp(new Command(), 'site', { description, follow: false });

        expect(logs.at(-1)).toBe(
            'Follow the scaffold: apps builder scaffolds status AppScaffold:1 run-0\n' +
                'Once the scaffold is completed, follow the task: apps builder development-tasks get site initial. Until then ' +
                'that command says whether the scaffold is still running or failed, and how to retry a failed one.',
        );
        // The task does not exist before the scaffold is ready, so nothing reads as if it did.
        expect(logs.join('\n')).toContain('will build your description once the scaffold is ready');
    });

    it('prints only the scaffold run as JSON on stdout when piped or with --json, and the notes on stderr', async () => {
        const permissions_note = 'The app site was created without "Read content" (content:read).';
        const startScaffold = vi.fn(async () => ({ ...announced, permissions_note }));
        for (const [isTTY, json] of [
            [false, undefined],
            [true, true],
        ] as const) {
            Object.defineProperty(process.stdout, 'isTTY', { value: isTTY, configurable: true, writable: true });
            try {
                const { logs, stdout } = client({ startScaffold });
                await scaffoldApp(new Command(), 'site', { description, follow: false, json });
                expect(stdout).toHaveLength(1);
                expect(JSON.parse(stdout[0])).toMatchObject({ workflow_id: 'AppScaffold:1', permissions_note });
                expect(logs.slice(1).join('\n')).toContain(permissions_note);
                expect(logs.at(-1)).toContain('Follow the scaffold: apps builder scaffolds status AppScaffold:1 run-0');
            } finally {
                Object.defineProperty(process.stdout, 'isTTY', {
                    value: stdoutIsTTY,
                    configurable: true,
                    writable: true,
                });
            }
        }
    });

    it('prints the notes on stdout after the JSON in a terminal', async () => {
        Object.defineProperty(process.stdout, 'isTTY', { value: true, configurable: true, writable: true });
        try {
            const { stdout } = client({ startScaffold: vi.fn(async () => announced) });
            await scaffoldApp(new Command(), 'site', { description, follow: false });
            expect(JSON.parse(stdout[0])).toMatchObject({ workflow_id: 'AppScaffold:1' });
            expect(stdout.at(-1)).toContain('Follow the scaffold: apps builder scaffolds status AppScaffold:1 run-0');
        } finally {
            Object.defineProperty(process.stdout, 'isTTY', { value: stdoutIsTTY, configurable: true, writable: true });
        }
    });

    it('says why a scaffold failed and how to retry it, and does not send the reader to the task', async () => {
        const { fake, logs } = client({ startScaffold: vi.fn(async () => announced) });
        fake.workflows.streamMessages.mockImplementation(
            async (_workflowId: string, _runId: string, onMessage: (m: object) => void) => {
                onMessage({
                    details: {
                        app_scaffold_progress: {
                            status: 'failed',
                            step: 'failed',
                            error: 'The platform could not start a workspace for the scaffold: timed out',
                            next_step: 'To try again, create the app again with the same name and options.',
                        },
                    },
                });
            },
        );

        await scaffoldApp(new Command(), 'site', { description });

        expect(logs.at(-1)).toBe(
            'Scaffold failed: The platform could not start a workspace for the scaffold: timed out\n' +
                'Next: To try again, create the app again with the same name and options.\n' +
                `  Run: apps builder scaffolds create site --description '${description}'`,
        );
        expect(fake.apps.getDevelopmentTask).not.toHaveBeenCalled();
        expect(process.exitCode).toBe(1);
    });

    it('only scaffolds the template with --no-develop, and asks for no model', async () => {
        const startScaffold = vi.fn(async () => started);
        const { fake, logs } = client({ startScaffold });

        await scaffoldApp(new Command(), 'site', { description, develop: false });

        expect(startScaffold).toHaveBeenCalledWith(
            expect.not.objectContaining({ development_task: expect.anything() }),
        );
        expect(fake.inferenceProfiles.getDefault).not.toHaveBeenCalled();
        expect(logs.at(-1)).toContain('To build your app, start a development task');
    });

    it('says how to start the task by hand when the server scaffolds only the template', async () => {
        // An older server refuses the field; the client scaffolds without it and the response announces no task.
        const startScaffold = vi.fn(async () => started);
        const { logs } = client({ startScaffold });

        await scaffoldApp(new Command(), 'site', { description, follow: false });

        expect(logs.join('\n')).toContain(
            `build your description with: apps builder development-tasks start site initial --from template --build-version --prompt '${description}'`,
        );
    });

    it('fails before creating the app when the project has no agent model, and names --no-develop', async () => {
        const startScaffold = vi.fn();
        const { fake } = client({ startScaffold });
        fake.inferenceProfiles.getDefault.mockResolvedValue(undefined as never);

        await expect(scaffoldApp(new Command(), 'site', { description })).rejects.toThrow(
            /pass -e <environment>.*to only scaffold the template, pass --no-develop/s,
        );
        expect(startScaffold).not.toHaveBeenCalled();
    });

    it('says why the task did not start, and how to start it on the branch the scaffold made', async () => {
        const { logs } = client({
            startScaffold: vi.fn(async () => announced),
            developmentTask: { task_id: 'initial', branch: 'agent/initial', error: 'Model not found' },
        });

        await scaffoldApp(new Command(), 'site', { description });

        const output = logs.join('\n');
        expect(output).toContain('Development task initial did not start: Model not found');
        expect(output).toContain(
            'Start it with: apps builder development-tasks start site initial --build-version --prompt',
        );
        expect(output).toContain('To build your app, start a development task');
        expect(process.exitCode).toBe(1);
    });
});
