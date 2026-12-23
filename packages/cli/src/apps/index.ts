import type { AppManifestData } from '@vertesia/common';
import { Command, Option } from 'commander';
import { approvalModeOption } from '../utils/approval-mode.js';
import { registerAppCallbacksCommands } from './callbacks.js';
import {
    createApp,
    createDevelopmentTask,
    deleteAppInstallation,
    getApp,
    getAppInstallation,
    getDevelopmentTask,
    installApp,
    listApps,
    listDevelopmentTasks,
    listInstalledApps,
    scaffoldApp,
    scaffoldStatus,
    startDevelopmentTask,
    TASK_START_GUIDE,
    updateApp,
    updateAppInstallationSettings,
} from './commands.js';
import { registerAppCredentialsCommands } from './credentials.js';
import { registerAppGithubConnectionCommands } from './github-connection.js';
import { registerAppInitCommands } from './init.js';
import { registerAppPermissionsCommands } from './permissions.js';
import { registerAppSourceTokenCommand } from './source-token.js';
import { registerAppVanityNameCommands } from './vanity-names.js';
import { registerAppVersionCommands } from './versions.js';

const exampleManifest: AppManifestData = {
    name: 'my-app',
    title: 'My App',
    description: 'A sample app',
    publisher: 'your-org',
    visibility: 'private',
    status: 'beta',
    ui: {
        src: '/plugins/my-app',
        isolation: 'shadow',
    },
    tool_collections: [
        {
            url: 'https://example.com/tools',
            type: 'vertesia_sdk',
        },
        {
            url: 'https://example.com/mcp-server',
            type: 'mcp',
            id: 'example_mcp_server',
            name: 'example-mcp-server',
            description: 'Example MCP server for testing',
            namespace: 'example',
            auth: 'oauth',
        },
    ],
    settings_schema: {
        type: 'object',
        properties: {
            apiKey: { type: 'string' },
        },
    },
};

const TASK_START_HELP = `
Starting points for --from (each is resolved to an exact commit):
  live                  the version end users get now (the promoted version)
  task:<taskId>         the latest saved work of that task, promoted or not
  version:<versionId>   the source of that version, such as version:20261130T100505919Z (its name in
                        "apps builder versions list <appId>")
  template              the empty scaffold the app was created from, without any task's work

${TASK_START_GUIDE}
Without --from or --source-ref, a new task fails with this app's choices, each with its flag.`;

/** Two tasks' work in one app: the App Builder of one brings in the other's. */
const TASKS_COMBINE_HELP = `
To put the work of two tasks into one app (and one version), ask the App Builder of one of them to bring in the
other's work: agents message <runId> "Bring in the work of task <otherTaskId>, then build one version"
("development-tasks get <appId> <taskId>" prints the run id). It merges that task's saved work into its own branch,
checks the result, and builds a version when asked. The other task's branch is not changed. If that conversation has
ended, start a new task from one of them (--from task:<taskId>) with the same request.`;

const FROM_VALUES = 'live, task:<taskId>, version:<versionId> or template (see below)';

/** What `--json` does on a command that prints readable lines in a terminal. */
const JSON_OPTION =
    'Print the JSON on stdout and the readable lines on stderr, as the command does whenever its output is piped ' +
    'or redirected';

function fromOption(description: string): Option {
    return new Option('--from <start>', description).conflicts('sourceRef');
}

function sourceRefOption(description: string): Option {
    return new Option('--source-ref <ref>', description).conflicts('from');
}

export function registerAppsCommand(program: Command) {
    const apps = program
        .command('apps')
        .description(
            'Create and manage apps: develop one on your machine ("apps local"), build one with App Builder ' +
                '("apps builder"), manage app records (manifests) and their installations',
        );

    const local = apps
        .command('local')
        .description('Develop an app on your machine: your code, in your repository, signed in from localhost');
    registerAppInitCommands(local, program);

    const builder = apps
        .command('builder')
        .description('Build an app with App Builder: its code is hosted, developed and built in Vertesia');
    registerBuilderCommands(builder, program);
    // The App Builder commands were first under "apps" itself: scripts and App Builder agents still call them there.
    // Built on a copy of "apps" so they inherit its settings, then moved to "apps" itself, hidden from its help.
    const legacy = new Command('apps').copyInheritedSettings(apps);
    registerBuilderCommands(legacy, program);
    for (const command of [...legacy.commands]) apps.addCommand(command, { hidden: true });

    registerAppRecordCommands(apps, program);
    registerAppPermissionsCommands(apps, program);
    registerAppCallbacksCommands(apps, program);
    registerAppVanityNameCommands(apps, program);
    registerAppCredentialsCommands(apps, program);
    registerAppSourceTokenCommand(apps, program);
    registerAppGithubConnectionCommands(apps, program);
    groupAppsHelp(apps);
}

/** The App Builder commands: scaffolds, development tasks and versions, under `apps`. */
function registerBuilderCommands(apps: Command, program: Command) {
    const scaffolds = apps.command('scaffolds').description('Create source-backed App Builder applications');
    scaffolds
        .command('create <appName>')
        .description(
            'Create and scaffold a new app package from the template, then follow the scaffold and the initial ' +
                'version build of the template until that build completes or fails. With --description, the scaffold ' +
                'also starts development task "initial", which builds what the description asks for and then a ' +
                'version of the app. The task starts once the scaffold is ready, and this command does not wait ' +
                'for it: follow it with "apps builder development-tasks get <appName> initial" until it says the work is done ' +
                '(task_outcome.state "done" in its JSON; before the task starts, that command says whether the ' +
                'scaffold is still running or failed). ' +
                'If the scaffold fails, run the same create command again: it reuses the app and retries the scaffold',
        )
        .option('--title <title>', 'App title')
        .option(
            '--description <description>',
            'What the app is and does. Unless --no-develop, it is the request of the first development task. ' +
                "A new app with a description asks to read the project's content (content:read) besides signing " +
                'people in; without one, it only signs people in. A Studio session of a user who holds ' +
                'content:read can allow it, and so can a CLI token that holds both app:manage and content:read; ' +
                'an older Vertesia release allows it from Studio only and creates the app without it. The output ' +
                'gives what the app got (oauth_scopes) and, when content:read was left out, how to allow it ' +
                '(permissions_note). A page that saves to the project also needs content:write, which a new app ' +
                'never gets by default: see "apps permissions --help"',
        )
        .option('--no-develop', 'Only scaffold the template: do not start a development task from --description')
        .option(
            '-e, --env <environment>',
            'Execution environment of the development task (see "envs"). Default: the project agent default',
        )
        .option(
            '-m, --model <model>',
            'Model of the development task, as listed by "envs models <environment>". Default: the project agent default',
        )
        .option(
            '--modules <modules>',
            'Comma-separated modules to add: service (app-gateway runtime and routes), ' +
                'assistant (assistant chat UI), content-app (content types, interactions and a process under ' +
                '/content), examples (sample resources). service is always included; with no --modules the app ' +
                'has only service. Modules are template code to start from, not features: the development task ' +
                'builds what --description asks for either way',
        )
        .option(
            '--no-create-version',
            'Do not build an initial immutable version of the template. The development task builds its own',
        )
        .option(
            '--no-follow',
            'Print workflow_id and run_id and return; check later with "apps builder scaffolds status <workflowId> <runId>"',
        )
        .option('--json', JSON_OPTION)
        .addHelpText(
            'after',
            '\nstdout starts with the scaffold run as JSON. In a terminal, the lines that say what to do next follow ' +
                'it on stdout; piped, redirected or with --json, they go to stderr, so stdout parses as JSON with ' +
                '--no-follow.',
        )
        .action(async (appName: string, options) => scaffoldApp(program, appName, options));
    scaffolds
        .command('status <workflowId> <runId>')
        .description(
            'Show a scaffold run, its first development task and its initial version build (status, step, ' +
                'version_id, app_url) once it has started. A failed scaffold says why and how to retry it. In a ' +
                'terminal it prints a line each; piped, redirected or with --json, stdout is the JSON ' +
                '{ scaffold, build } and those lines go to stderr',
        )
        .option('--json', JSON_OPTION)
        .action(async (workflowId: string, runId: string, options: { json?: boolean }) =>
            scaffoldStatus(program, workflowId, runId, options),
        );

    const developmentTasks = apps
        .command('development-tasks')
        .description(
            'Manage App Builder development tasks. A task is an agent/<taskId> branch: create the branch first, ' +
                'then start the App Builder on it',
        )
        .addHelpText('after', TASKS_COMBINE_HELP);
    developmentTasks
        .command('create <appId> <taskId>')
        .description(
            'Create the agent/<taskId> branch of a new task (step 1 of a new task). Say where it starts with ' +
                '--from or --source-ref: one of them is required',
        )
        .addOption(fromOption(`Where the task starts: ${FROM_VALUES}`))
        .addOption(sourceRefOption('Where the task starts, as a raw git ref: a branch, tag or commit'))
        .option('--json', JSON_OPTION)
        .addHelpText(
            'after',
            `${TASK_START_HELP}\nIt says where the branch starts and how to start the task. Piped, redirected or with ` +
                '--json, stdout is the branch as JSON (name, commit, source_ref) and those lines go to stderr. If the ' +
                'task exists already, it fails and says how to continue it.',
        )
        .action(async (appId: string, taskId: string, options) =>
            createDevelopmentTask(program, appId, taskId, options),
        );
    developmentTasks
        .command('start <appId> <taskId>')
        .description(
            'Start the App Builder on an existing agent/<taskId> branch and follow its live agent stream. ' +
                'The branch must exist: run "create" first, or pass --from or --source-ref to create it in this call',
        )
        .requiredOption('--prompt <prompt>', 'Development request')
        .option(
            '-e, --env <environment>',
            'Execution environment id (see "envs"). Default: the project agent inference profile environment',
        )
        .option(
            '-m, --model <model>',
            'Model id, as listed by "envs models <environment>". Default: the project agent inference profile model',
        )
        .addOption(
            fromOption(
                `Create the task branch from this starting point before starting: ${FROM_VALUES}. Only for a new ` +
                    'task: it fails if the branch exists',
            ),
        )
        .addOption(
            sourceRefOption(
                'Create the task branch from this raw git ref (branch, tag or commit) before starting. Only for a ' +
                    'new task: it fails if the branch exists',
            ),
        )
        .option('--build-version', 'Build one immutable version after validation')
        .addOption(approvalModeOption())
        .option('--no-follow', 'Return after starting instead of following live progress')
        .addHelpText('after', `${TASK_START_HELP}\n${TASKS_COMBINE_HELP}`)
        .action(async (appId: string, taskId: string, options) =>
            startDevelopmentTask(program, appId, taskId, options),
        );
    developmentTasks
        .command('list <appId>')
        .description('List development-task branches')
        .action(async (appId: string) => listDevelopmentTasks(program, appId));
    developmentTasks
        .command('get <appId> <taskId>')
        .description(
            'Show whether the work of a development task is done, what it is doing now, which version holds the ' +
                'work, and what to do next. The Task line says whether the work is done; Next says what to do; Run ' +
                'only says whether the run doing the work ended, and the Conversation with the App Builder can stay ' +
                'open after the work is done. Piped, redirected or with --json, those lines go to stderr and stdout ' +
                'is the task as JSON: task_outcome.state says whether the work is done (in_progress, done, blocked, ' +
                'failed or cancelled; task_outcome.now, .left and .version say the rest), and agent_run.id is the ' +
                'App Builder conversation',
        )
        .option('--json', JSON_OPTION)
        .action(async (appId: string, taskId: string, options: { json?: boolean }) =>
            getDevelopmentTask(program, appId, taskId, options),
        );

    registerAppVersionCommands(apps, program);
}

/** The commands on app records and their installations, under `apps`. */
function registerAppRecordCommands(apps: Command, program: Command) {
    apps.command('list')
        .description(
            'List all available app manifests: a few lines each in a terminal; piped, redirected or with --json, ' +
                'the manifests as JSON.',
        )
        .option('--json', JSON_OPTION)
        .action(async (options: { json?: boolean }) => {
            await listApps(program, options);
        });

    apps.command('get <appId>')
        .description('Get an app manifest by ID or name, as JSON')
        .option('--json', 'Print the manifest as JSON, as the command always does')
        .action(async (appId: string, options: Record<string, unknown>) => {
            await getApp(program, appId, options);
        });

    apps.command('create')
        .description('Create a new app manifest')
        .option('-m, --manifest <json>', 'Manifest as JSON string')
        .option('-f, --manifest-file <file>', 'Manifest from a JSON file')
        .option('-i, --install', 'Install the app after creation and grant permissions to the creator')
        .addHelpText(
            'after',
            `
Example manifest.json:

${JSON.stringify(exampleManifest, null, 2)}
`,
        )
        .action(async (options: Record<string, unknown>) => {
            await createApp(program, options);
        });

    apps.command('update <appId>')
        .description('Update an existing app manifest')
        .option('-m, --manifest <json>', 'Manifest as JSON string')
        .option('-f, --manifest-file <file>', 'Manifest from a JSON file')
        .addHelpText(
            'after',
            `
Example manifest.json:

${JSON.stringify(exampleManifest, null, 2)}
`,
        )
        .action(async (appId: string, options: Record<string, unknown>) => {
            await updateApp(program, appId, options);
        });

    apps.command('install <appId>')
        .description('Install an app in the current project')
        .option('--instance-key <key>', 'Immutable installation key; omitted for the default instance')
        .option('--display-name <name>', 'Display label for this installation')
        .option('--namespaces <json>', 'JSON map of MCP collection IDs to permanent tool prefixes')
        .option('--namespaces-file <file>', 'Namespace map from a JSON file')
        .option(
            '--credentials-file <file>',
            'JSON file containing oauth_params, oauth_provider_params and/or api_key_params',
        )
        .option('--mcp-parameters <json>', 'MCP parameter overrides keyed by collection ID')
        .option('--mcp-parameters-file <file>', 'MCP collection parameter overrides from a JSON file')
        .option('--mcp-shared-parameters <json>', 'Shared MCP parameter overrides')
        .option('--mcp-shared-parameters-file <file>', 'Shared MCP parameter overrides from a JSON file')
        .option('-s, --settings <json>', 'Settings as JSON string')
        .option('-f, --settings-file <file>', 'Settings from a JSON file')
        .action(async (appId: string, options: Record<string, unknown>) => {
            await installApp(program, appId, options);
        });

    apps.command('uninstall <installationId>')
        .alias('remove')
        .description('Uninstall an app from the current project')
        .action(async (installationId: string, options: Record<string, unknown>) => {
            await deleteAppInstallation(program, installationId, options);
        });

    apps.command('list-installed')
        .description('List installed apps you have access to in the current project')
        .option('-k, --kind <kind>', 'Filter by installation kind (e.g., agent, tool)')
        .option('--json', 'Output complete installation records as JSON')
        .action(async (options: Record<string, unknown>) => {
            await listInstalledApps(program, options);
        });

    apps.command('get-installation <appNameOrId>')
        .description('Get the default installation by app name, or select an exact instance')
        .option('--id', 'Treat the argument as an installation ID')
        .option('--instance-key <key>', 'Select this instance of the named app (or manifest ID)')
        .action(async (appName: string, options: Record<string, unknown>) => {
            await getAppInstallation(program, appName, options);
        });

    apps.command('settings <installationId>')
        .description('Update an installation by ID; omitted fields remain unchanged')
        .option('--display-name <name>', 'Update the display label')
        .option(
            '--namespaces <json>',
            'Allocate namespaces for newly added collections; existing prefixes cannot change',
        )
        .option('--namespaces-file <file>', 'Namespace allocations from a JSON file')
        .option('--mcp-parameters <json>', 'MCP parameters by collection ID; null clears a value')
        .option('--mcp-parameters-file <file>', 'MCP collection parameter overrides from a JSON file')
        .option('--mcp-shared-parameters <json>', 'Shared MCP parameters; null clears a value')
        .option('--mcp-shared-parameters-file <file>', 'Shared MCP parameter overrides from a JSON file')
        .option('--access-control <policy>', 'Policy: all, ui, none; null restores the manifest policy')
        .option('-s, --settings <json>', 'Settings as JSON string')
        .option('-f, --settings-file <file>', 'Settings from a JSON file')
        .action(async (appId: string, options: Record<string, unknown>) => {
            await updateAppInstallationSettings(program, appId, options);
        });
}

/**
 * The sections of "apps --help", by subcommand: the three ways to make an app (on your machine, with App Builder,
 * or as a bare manifest) and the installations, each under its own heading. A subcommand left out is listed under
 * the default heading.
 */
export const APPS_HELP_GROUPS: Record<string, readonly string[]> = {
    'Develop an app on your machine (your code, your repository):': ['local'],
    'Build an app with App Builder (code hosted and built in Vertesia):': ['builder', 'github-connection'],
    'Manage app records (manifests), whoever builds the code:': [
        'list',
        'get',
        'create',
        'update',
        'permissions',
        'callbacks',
        'vanity-names',
        'source-token',
    ],
    'Manage installations in the current project:': [
        'install',
        'uninstall',
        'list-installed',
        'get-installation',
        'settings',
        'api-key',
        'connections',
    ],
};

/** Shorter lines for "apps --help" where a command's description runs over several lines. */
const APPS_HELP_SUMMARIES: Record<string, string> = {
    local: 'init: create a local app project and register the app; link: connect a project to its app',
    builder: 'scaffolds, development-tasks, versions: create and develop an app in App Builder',
    list: 'List the app manifests you can see',
    get: 'Get an app manifest by ID or name',
    create: 'Register an app from a manifest, without creating code (see "local init" for a local project)',
    permissions: "List, allow or remove an app's permissions, such as content:read",
};

function groupAppsHelp(apps: Command): void {
    const builderGroup = Object.entries(APPS_HELP_GROUPS).find(([, names]) => names.includes('builder'))?.[0];
    for (const command of apps.commands) {
        const name = command.name();
        const group = Object.entries(APPS_HELP_GROUPS).find(([, names]) => names.includes(name))?.[0];
        // A hidden command still orders the sections of the help: the App Builder aliases go with "builder".
        if (group) command.helpGroup(group);
        else if (builderGroup && ['scaffolds', 'development-tasks', 'versions'].includes(name)) {
            command.helpGroup(builderGroup);
        }
        const summary = APPS_HELP_SUMMARIES[name];
        if (summary) command.summary(summary);
    }
}
