import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { VertesiaClient } from '@vertesia/client';
import type { AppManifest, AppManifestData } from '@vertesia/common';
import { createProject, type PackageManager, parseModuleOption, validateProjectName } from '@vertesia/create-plugin';
import createPluginPackage from '@vertesia/create-plugin/package.json' with { type: 'json' };
import colors from 'ansi-colors';
import type { Command } from 'commander';
import enquirer from 'enquirer';
import { getClient } from '../client.js';
import { config, type Profile } from '../profiles/index.js';
import { getOAuthServerUrlCandidates } from '../profiles/oauth.js';
import { errorMessage, hasErrorCode, hasStatus } from '../utils/options.js';
import { appCallbacks, appRegistration, LOCALHOST_CALLBACK, saveCallbacks } from './callbacks.js';
import { grantAppMember } from './commands.js';

/** The broker the app's UI falls back to for sign-in when no region is known, as @vertesia/ui does. */
const DEFAULT_AUTH_SERVER_URL = 'https://auth.vertesia.io/';

/** The Vertesia URLs of the generated `.env.app`, with the template variable each one comes from. */
const URL_VARIABLES = {
    STUDIO_URL: 'VITE_VERTESIA_STUDIO_URL',
    ZENO_URL: 'VITE_VERTESIA_ZENO_URL',
    STS_URL: 'VITE_VERTESIA_STS_URL',
    AUTH_SERVER_URL: 'VITE_AUTH_SERVER_URL',
} as const;

type EnvironmentAnswers = Record<keyof typeof URL_VARIABLES, string>;

export const INIT_HELP = `
"init" does everything a new app needs to run on your machine, against the profile's environment:

  1. creates the project folder <name> from the app template, with that environment's URLs in .env.app;
  2. creates the app <name> in Vertesia and installs it in the profile's project;
  3. registers ${LOCALHOST_CALLBACK} as a callback, so "pnpm dev" can sign in on any port;
  4. writes the account and project IDs and the app's client ID into .env.app.local;
  5. installs the dependencies.

Then: cd <name> && pnpm dev

Creating the app needs app:manage; giving yourself access to the installation needs account:admin or
account:membership:manage. When a step is refused, the command says what is left and goes on: run
"vertesia apps link" in the folder once it is done.

Examples:
  vertesia apps init my-app
  vertesia -p eu-prod apps init my-app --title "My App" --modules assistant
  vertesia apps init my-app --existing        # a new project for an app that exists already`;

export const LINK_HELP = `
"link" connects a project folder to its app in the profile's environment: run it in a teammate's clone,
after switching profiles, or when "init" could not finish. It reads the app name from VITE_APP_NAME in
.env.app, then:

  1. creates the app when it does not exist, and installs it in the profile's project when it is not;
  2. registers ${LOCALHOST_CALLBACK} as a callback when the app has no localhost callback;
  3. writes the account and project IDs, the app's client ID and, when .env.app points to another
     environment, the profile's URLs into .env.app.local.

Values already in .env.app.local are kept; the command says which ones differ from the profile.`;

interface InitOptions {
    title?: string;
    description?: string;
    existing?: boolean;
    modules?: string[];
    packageManager?: PackageManager;
    install?: boolean;
    yes?: boolean;
    branch?: string;
}

interface LinkOptions {
    dir?: string;
    title?: string;
    description?: string;
}

/** The selected profile: `init` and `link` read the environment's URLs and the project from it. */
function requireProfile(): Profile {
    const profile = config.current;
    if (!profile) {
        throw new Error('No profile is selected. Create one with "vertesia profiles create", or pass -p <profile>.');
    }
    return profile;
}

/** The region an STS host serves: sts.<region>.vertesia.io, sts-preview.<region>.vertesia.io, or us1's sts.vertesia.io. */
export function stsRegion(stsUrl: string): string | undefined {
    const host = new URL(stsUrl).hostname;
    if (host === 'sts.vertesia.io') return 'us1';
    return /^sts(?:-preview)?\.([a-z]+\d+)\.vertesia\.io$/.exec(host)?.[1];
}

/** The Vertesia URLs of the profile's environment, as the template's variables. */
export function environmentAnswers(profile: Profile): EnvironmentAnswers {
    const stsUrl = getOAuthServerUrlCandidates(profile)[0];
    if (!stsUrl) {
        throw new Error(
            `The profile ${profile.name} names no token service. Set oauth_server_url with "vertesia profiles edit".`,
        );
    }
    const region = stsRegion(stsUrl);
    return {
        STUDIO_URL: profile.studio_server_url,
        ZENO_URL: profile.zeno_server_url,
        STS_URL: stsUrl,
        AUTH_SERVER_URL: region ? `https://auth.${region}.vertesia.io/` : DEFAULT_AUTH_SERVER_URL,
    };
}

/**
 * The package versions a new project pins: the cohort this CLI was released with. A build from source has none,
 * and the template then takes the latest published versions.
 */
function templateVersions(): Record<string, string> | undefined {
    const versions = (createPluginPackage as { templateVersions?: Record<string, string> }).templateVersions;
    return versions && Object.values(versions).some((version) => version !== '0.0.0') ? versions : undefined;
}

/** `KEY=value` lines of a dotenv file, without comments; an absent file has none. */
export function parseEnv(content: string): Map<string, string> {
    const values = new Map<string, string>();
    for (const line of content.split(/\r?\n/)) {
        const match = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/.exec(line);
        if (!match) continue;
        values.set(match[1], match[2].replace(/^(['"])(.*)\1$/, '$2'));
    }
    return values;
}

async function readOptional(file: string): Promise<string> {
    try {
        return await readFile(file, 'utf8');
    } catch (error: unknown) {
        if (hasErrorCode(error, 'ENOENT')) return '';
        throw error;
    }
}

interface EnvMerge {
    content: string;
    written: string[];
    /** Keys whose value in the file differs from the wanted one, and is kept. */
    kept: string[];
}

/** Appends the missing keys to a dotenv file's content, leaving every existing line as it is. */
export function mergeEnv(content: string, wanted: Record<string, string>): EnvMerge {
    const current = parseEnv(content);
    const written = Object.keys(wanted).filter((key) => !current.has(key));
    const kept = Object.keys(wanted).filter((key) => current.has(key) && current.get(key) !== wanted[key]);
    if (!written.length) return { content, written, kept };
    const lines = written.map((key) => `${key}=${wanted[key]}`);
    const separator = content && !content.endsWith('\n') ? '\n' : '';
    const block = `${content ? '\n' : ''}# Written by "vertesia apps link"\n${lines.join('\n')}\n`;
    return { content: `${content}${separator}${block}`, written, kept };
}

function step(message: string): void {
    console.log(`${colors.green('✓')} ${message}`);
}

function warn(message: string): void {
    console.log(`${colors.yellow('!')} ${message}`);
}

/** Whether the app lists a callback that sign-in from a local development server can use. */
function hasLocalhostCallback(app: AppManifest): boolean {
    return appCallbacks(app).some((url) => {
        try {
            const parsed = new URL(url);
            return parsed.hostname === 'localhost' && parsed.pathname === '/' && !parsed.search;
        } catch {
            return false;
        }
    });
}

function titleCase(name: string): string {
    return name
        .split(/[-_\s]+/)
        .filter(Boolean)
        .map((word) => word[0].toUpperCase() + word.slice(1))
        .join(' ');
}

async function findAppByName(client: VertesiaClient, name: string): Promise<AppManifest | undefined> {
    return (await client.apps.list()).find((app) => app.name === name);
}

async function createAppRecord(
    client: VertesiaClient,
    name: string,
    options: { title?: string; description?: string },
): Promise<AppManifest> {
    const jwt = await client.getDecodedJWT();
    const manifest: AppManifestData = {
        name,
        title: options.title ?? titleCase(name),
        description: options.description ?? `${titleCase(name)} app`,
        publisher: jwt?.account?.name ?? 'unknown',
        visibility: 'private',
        status: 'beta',
        // The capabilities of the template; "ui" is also what lets the app sign people in from localhost.
        capabilities: ['ui', 'tools', 'interactions'],
    };
    try {
        return await client.apps.create(manifest);
    } catch (error: unknown) {
        if (hasStatus(error, 403)) {
            throw new Error(
                `Could not create the app ${name}: creating an app needs app:manage. Ask an account administrator ` +
                    `to create it, then run "vertesia apps link".`,
                { cause: error },
            );
        }
        throw error;
    }
}

/**
 * Connects the project in `dir` to the app `name` in the profile's environment: the app exists and is installed in
 * the profile's project, signs in from localhost, and `.env.app.local` holds what `pnpm dev` needs.
 * Steps that need a permission the user lacks are reported and skipped.
 */
async function linkProject(
    client: VertesiaClient,
    profile: Profile,
    dir: string,
    name: string,
    options: { title?: string; description?: string },
): Promise<{ complete: boolean }> {
    let complete = true;
    let app = await findAppByName(client, name);
    if (app) {
        step(`App ${name} found`);
    } else {
        app = await createAppRecord(client, name, options);
        step(`App ${name} created`);
    }

    let installation = await client.apps.getAppInstallationByName(name);
    if (installation) {
        step(`Installed in the project ${profile.project}`);
    } else {
        const installed = await client.apps.install(app.id);
        step(`Installed in the project ${profile.project}`);
        try {
            const user = await grantAppMember(client, installed.id);
            if (user) step(`Access to the app given to ${user}`);
        } catch (error: unknown) {
            complete = false;
            warn(
                `Could not give you access to the installation: ${errorMessage(error)}\n` +
                    '  This needs account:admin or account:membership:manage: ask an account administrator.',
            );
        }
        installation = await client.apps.getAppInstallationByName(name);
    }

    if (hasLocalhostCallback(app)) {
        step('The app signs in from localhost');
    } else {
        try {
            app = await saveCallbacks(client, app, [...appCallbacks(app), LOCALHOST_CALLBACK]);
            step(`Callback ${LOCALHOST_CALLBACK} added`);
        } catch (error: unknown) {
            complete = false;
            warn(errorMessage(error));
        }
    }

    const registration = await appRegistration(client, app);
    const clientId = registration?.client_id ?? installation?.oauth_client_id;
    if (!clientId) {
        complete = false;
        warn(
            'Could not read the app client ID: it needs app:manage in the account that publishes the app. ' +
                'Ask its publisher, then set VITE_OAUTH_CLIENT_ID in .env.app.local.',
        );
    } else if (registration?.status === 'disabled') {
        warn('The app OAuth client is disabled: nobody can sign in with it until it is enabled again.');
    }

    // The profile's URLs go into .env.app.local only when the committed .env.app names another environment.
    const committed = parseEnv(await readOptional(path.join(dir, '.env.app')));
    const wanted: Record<string, string> = {
        VITE_VERTESIA_ACCOUNT_ID: profile.account,
        VITE_VERTESIA_PROJECT_ID: profile.project,
    };
    if (clientId) wanted.VITE_OAUTH_CLIENT_ID = clientId;
    const answers = environmentAnswers(profile);
    for (const [variable, key] of Object.entries(URL_VARIABLES) as [keyof EnvironmentAnswers, string][]) {
        if (committed.get(key) !== answers[variable]) wanted[key] = answers[variable];
    }

    const localFile = path.join(dir, '.env.app.local');
    const merge = mergeEnv(await readOptional(localFile), wanted);
    if (merge.written.length) {
        await writeFile(localFile, merge.content, 'utf8');
        step(`.env.app.local: ${merge.written.join(', ')}`);
    } else {
        step('.env.app.local is up to date');
    }
    if (merge.kept.length) {
        warn(
            `.env.app.local keeps its own ${merge.kept.join(', ')}, which differ from the profile ${profile.name}. ` +
                'Remove those lines and run "vertesia apps link" again to use the profile.',
        );
    }
    return { complete };
}

async function promptName(): Promise<string> {
    const { name } = await enquirer.prompt<{ name: string }>({
        type: 'input',
        name: 'name',
        message: 'App name (kebab case)',
        initial: 'my-app',
    });
    return name.trim();
}

export async function initApp(program: Command, nameArg: string | undefined, options: InitOptions): Promise<void> {
    const profile = requireProfile();
    const name = nameArg?.trim() || (await promptName());
    const invalid = validateProjectName(name);
    if (invalid) throw new Error(invalid);

    const client = await getClient(program);
    const existing = await findAppByName(client, name);
    if (existing && !options.existing) {
        throw new Error(
            `The app ${name} exists already in this account. To work on its code, clone it and run ` +
                `"vertesia apps link" in the clone; to start a new project for it, pass --existing.`,
        );
    }
    console.log(`Creating ${name} against ${profile.name} (${profile.studio_server_url})\n`);

    const result = await createProject({
        projectName: name,
        nonInteractive: options.yes,
        modules: options.modules,
        packageManager: options.packageManager,
        branch: options.branch,
        skipInstall: options.install === false,
        answers: {
            REGION: 'profile',
            ...environmentAnswers(profile),
            ...(options.description ? { PROJECT_DESCRIPTION: options.description } : {}),
        },
        version: createPluginPackage.version,
        templateVersions: templateVersions(),
    });
    console.log();
    step(`Project created in ${result.projectPath}`);

    const relative = path.relative(process.cwd(), result.projectPath) || '.';
    let complete = false;
    try {
        ({ complete } = await linkProject(client, profile, result.projectPath, name, options));
    } catch (error: unknown) {
        warn(errorMessage(error));
    }
    const run = result.packageManager === 'npm' ? 'npm run' : 'pnpm';
    console.log();
    if (!complete) {
        console.log(`When that is done: cd ${relative} && vertesia -p ${profile.name} apps link`);
    }
    if (!result.dependenciesInstalled) {
        console.log(`Install the dependencies: cd ${relative} && ${result.packageManager} install`);
    }
    console.log(`Start it: cd ${relative} && ${run} dev`);
}

export async function linkApp(program: Command, nameArg: string | undefined, options: LinkOptions): Promise<void> {
    const profile = requireProfile();
    const dir = path.resolve(options.dir ?? '.');
    const name = nameArg?.trim() || parseEnv(await readOptional(path.join(dir, '.env.app'))).get('VITE_APP_NAME');
    if (!name) {
        throw new Error(`No VITE_APP_NAME in ${path.join(dir, '.env.app')}: pass the app name.`);
    }
    const client = await getClient(program);
    const { complete } = await linkProject(client, profile, dir, name, options);
    if (!complete) process.exitCode = 1;
}

export function registerAppInitCommands(apps: Command, program: Command): void {
    apps.command('init [name]')
        .description(
            'Create a local app project, register the app in Vertesia and configure sign-in, in one command. ' +
                'Uses the profile environment and project',
        )
        .option('--title <title>', 'App title. Default: the name in title case')
        .option('--description <description>', 'App description')
        .option('--existing', 'Start a new project for an app that exists already, instead of failing')
        .option(
            '--modules <modules>',
            'Comma-separated template modules to add: assistant, content-app, examples, service',
            (value: string, previous: string[] = []) => parseModuleOption([...previous, value]),
        )
        .option('--package-manager <manager>', 'pnpm or npm. Default: pnpm when it is installed')
        .option('--no-install', 'Do not install the dependencies')
        .option('-y, --yes', 'Accept the default answer of every template question')
        .option('--branch <ref>', 'Take the template from this git branch or tag of the template repository')
        .addHelpText('after', INIT_HELP)
        .action(async (name: string | undefined, options: InitOptions) => initApp(program, name, options));

    apps.command('link [name]')
        .description(
            'Connect a local app project to its app in the profile environment: install it, allow localhost ' +
                'sign-in and write .env.app.local. <name> defaults to VITE_APP_NAME in .env.app',
        )
        .option('--dir <path>', 'Project folder. Default: the current folder')
        .option('--title <title>', 'Title of the app, when it has to be created')
        .option('--description <description>', 'Description of the app, when it has to be created')
        .addHelpText('after', LINK_HELP)
        .action(async (name: string | undefined, options: LinkOptions) => linkApp(program, name, options));
}
