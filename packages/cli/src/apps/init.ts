import { readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { VertesiaClient } from '@vertesia/client';
import type { AppManifest, AppManifestData } from '@vertesia/common';
import { createProject, type PackageManager, parseModuleOption, validateProjectName } from '@vertesia/create-plugin';
import createPluginPackage from '@vertesia/create-plugin/package.json' with { type: 'json' };
import colors from 'ansi-colors';
import { type Command, Option } from 'commander';
import { parse as parseDotenv } from 'dotenv';
import enquirer from 'enquirer';
import { getClient } from '../client.js';
import { config, type Profile } from '../profiles/index.js';
import { getProfileOAuthServerUrlCandidates } from '../profiles/oauth.js';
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
"vertesia apps local link" in the folder once it is done.

Examples:
  vertesia apps local init my-app
  vertesia -p eu-prod apps local init my-app --title "My App" --modules assistant
  vertesia apps local init my-app --existing        # a new project for an app that exists already`;

export const LINK_HELP = `
"link" connects a project folder to its app in the profile's environment: run it in a teammate's clone,
after switching profiles, or when "init" could not finish. It reads the app name from VITE_APP_NAME in
.env.app, then:

  1. creates the app, private to your account, when the profile's environment has none of that name,
     and installs it in the profile's project when it is not;
  2. registers ${LOCALHOST_CALLBACK} as a callback when the app has no localhost callback;
  3. writes the account and project IDs, the app's client ID, VITE_APP_NAME when the project has none and,
     when .env.app points to another environment, the profile's URLs into .env.app.local.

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

/**
 * The auth broker of the deployment an STS host belongs to: a region serves every host under its domain, so
 * sts.<domain> and sts-preview.<domain> go with auth.<domain>, whether the domain is us1.vertesia.io or
 * us1.harness.vertesia.io. us1's sts.vertesia.io goes with auth.us1.vertesia.io. Other hosts have none known.
 */
export function authBrokerUrl(stsUrl: string): string | undefined {
    const host = new URL(stsUrl).hostname;
    if (host === 'sts.vertesia.io') return 'https://auth.us1.vertesia.io/';
    const domain = /^sts(?:-preview)?\.((?:[a-z0-9-]+\.)+vertesia\.io)$/.exec(host)?.[1];
    return domain ? `https://auth.${domain}/` : undefined;
}

/**
 * The Vertesia URLs of the profile's environment, as the template's variables. VERTESIA_TOKEN_SERVER_URL, which
 * redirects this CLI's own sign-in, does not change the environment the app is configured for.
 */
export function environmentAnswers(profile: Profile): EnvironmentAnswers {
    const stsUrl = getProfileOAuthServerUrlCandidates(profile)[0];
    if (!stsUrl) {
        throw new Error(
            `The profile ${profile.name} names no token service. Set oauth_server_url with "vertesia profiles edit".`,
        );
    }
    return {
        STUDIO_URL: profile.studio_server_url,
        ZENO_URL: profile.zeno_server_url,
        STS_URL: stsUrl,
        AUTH_SERVER_URL: authBrokerUrl(stsUrl) ?? DEFAULT_AUTH_SERVER_URL,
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

/** The settings of a dotenv file, read with the parser Vite uses. An absent file has none. */
export function parseEnv(content: string): Map<string, string> {
    return new Map(Object.entries(parseDotenv(content)));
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
    const block = `${content ? '\n' : ''}# Written by "vertesia apps local link"\n${lines.join('\n')}\n`;
    return { content: `${content}${separator}${block}`, written, kept };
}

function step(message: string): void {
    console.log(`${colors.green('✓')} ${message}`);
}

function warn(message: string): void {
    console.log(`${colors.yellow('!')} ${message}`);
}

/**
 * Whether the app lists a callback that sign-in from the template's development server can use: it serves HTTPS, and
 * the token service ignores a loopback callback's port but not its scheme.
 */
/** Whether a callback lets the dev server sign in: https://localhost/, which the token service accepts on any port. */
function isLocalhostCallback(url: string): boolean {
    try {
        const parsed = new URL(url);
        return (
            parsed.protocol === 'https:' && parsed.hostname === 'localhost' && parsed.pathname === '/' && !parsed.search
        );
    } catch {
        return false;
    }
}

function hasLocalhostCallback(app: AppManifest): boolean {
    return appCallbacks(app).some(isLocalhostCallback);
}

function titleCase(name: string): string {
    return name
        .split(/[-_\s]+/)
        .filter(Boolean)
        .map((word) => word[0].toUpperCase() + word.slice(1))
        .join(' ');
}

/** The account and project a command changes: those of the profile, which the client's credentials must select. */
function sameUrl(a: string, b: string): boolean {
    return a.replace(/\/+$/, '') === b.replace(/\/+$/, '');
}

interface Workspace {
    account: string;
    project: string;
}

/**
 * The profile's account and project, once checked against the client's credentials: VERTESIA_TOKEN and
 * VERTESIA_APIKEY take precedence over the profile, and must not create or install the app in another project than
 * the one written into .env.app.local.
 */
async function profileWorkspace(client: VertesiaClient, profile: Profile): Promise<Workspace> {
    // Without -p, VERTESIA_SERVER_URL and VERTESIA_STORE_URL redirect the client: the app would be changed in another
    // deployment than the one written into the project.
    const endpoints: [string, string, string][] = [
        ['VERTESIA_SERVER_URL', client.baseUrl, profile.studio_server_url],
        ['VERTESIA_STORE_URL', client.storeUrl, profile.zeno_server_url],
    ];
    for (const [variable, used, wanted] of endpoints) {
        if (sameUrl(used, wanted)) continue;
        throw new Error(
            `This command would call ${used}, but the profile ${profile.name} uses ${wanted}. Unset ${variable}, ` +
                'or pass -p <profile>.',
        );
    }
    const jwt = await client.getDecodedJWT();
    const account = jwt?.account?.id ?? profile.account;
    const project = jwt?.project?.id ?? profile.project;
    if (account !== profile.account || project !== profile.project) {
        throw new Error(
            `The credentials in use select the project ${project} of the account ${account}, but the profile ` +
                `${profile.name} selects the project ${profile.project} of the account ${profile.account}. ` +
                'Unset VERTESIA_TOKEN and VERTESIA_APIKEY, or select the matching profile.',
        );
    }
    return { account, project };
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
                    `to create it, then run "vertesia apps local link".`,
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
    workspace: Workspace,
    dir: string,
    name: string,
    options: { title?: string; description?: string; allowExisting: boolean; writeName?: boolean },
): Promise<{ complete: boolean }> {
    // Read first: a profile whose token service is unknown must fail before the app is created or changed.
    const answers = environmentAnswers(profile);
    let complete = true;
    let app = await findAppByName(client, name);
    if (app && !options.allowExisting) {
        // Created by someone else since "init" checked the name: their app is not this project's to change.
        throw new Error(`The app ${name} was created in the meantime by someone else. ${existingAppHint(name)}`);
    }
    if (app) {
        step(`App ${name} found`);
    } else {
        app = await createAppRecord(client, name, options);
        step(`App ${name} created`);
    }

    // Before installing: the server gives an installation the app's OAuth client only when the app has one then.
    let saved = false;
    if (hasLocalhostCallback(app)) {
        step('The app signs in from localhost');
    } else {
        try {
            app = await saveCallbacks(client, app, [...appCallbacks(app), LOCALHOST_CALLBACK]);
            saved = true;
            step(`Callback ${LOCALHOST_CALLBACK} added`);
        } catch (error: unknown) {
            complete = false;
            warn(errorMessage(error));
        }
    }

    // The installation this command reads back: after a refused grant, the caller may not read it again.
    let installation: { oauth_client_id?: string } | null = null;
    let denied = false;
    try {
        installation = await client.apps.getAppInstallationByName(name);
    } catch (error: unknown) {
        // Installed, but this user has no grant on the installation: the rest of the setup still applies.
        if (!hasStatus(error, 403)) throw error;
        denied = true;
    }
    if (denied) {
        complete = false;
        warn(
            `The app is installed in the project ${workspace.project}, but you have no access to it: ask an account ` +
                'administrator to give you access to the installation.',
        );
    } else if (installation) {
        step(`Installed in the project ${workspace.project}`);
    } else {
        const installed = await client.apps.install(app.id);
        installation = installed;
        step(`Installed in the project ${workspace.project}`);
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
    }

    // The installation's own client, kept by older installations, comes first: the server signs them in with it.
    let registration = await appRegistration(client, app);
    if (!installation?.oauth_client_id && !registration && !saved) {
        // An app saved before the shared client existed has none: saving its callbacks again provisions it, when
        // this user publishes the app. Otherwise the hint below applies.
        try {
            app = await saveCallbacks(client, app, appCallbacks(app));
            registration = await appRegistration(client, app);
        } catch {
            // Reported below as a client ID this command cannot read.
        }
    }
    const clientId = installation?.oauth_client_id ?? registration?.client_id;
    if (!clientId) {
        complete = false;
        warn(
            'Could not read the app client ID: it needs app:manage in the account that publishes the app. ' +
                'Ask its publisher, then set VITE_OAUTH_CLIENT_ID in .env.app.local.',
        );
    } else if (registration?.client_id === clientId && registration.status === 'disabled') {
        complete = false;
        warn('The app OAuth client is disabled: nobody can sign in with it until it is enabled again.');
    } else if (registration?.client_id !== clientId) {
        // An older installation's own client: this command cannot read its status or callbacks.
        warn(
            `The installation signs in with its own OAuth client ${clientId}, which this command cannot check: if ` +
                'sign-in fails, ask the app publisher whether that client is enabled and accepts ' +
                `${LOCALHOST_CALLBACK}.`,
        );
    } else if (!registration.redirect_uris.some(isLocalhostCallback)) {
        // A callback edited on the client itself is kept through manifest saves, so the client can differ from the app.
        complete = false;
        warn(
            `The app OAuth client does not accept ${LOCALHOST_CALLBACK}, although the app lists it: sign-in from ` +
                'localhost fails until its publisher adds it to the client.',
        );
    }

    // The profile's URLs go into .env.app.local when the committed .env.app names another environment, and are
    // compared with the ones .env.app.local already overrides, which Vite reads instead.
    const committed = parseEnv(await readOptional(path.join(dir, '.env.app')));
    const localFile = path.join(dir, '.env.app.local');
    const localContent = await readOptional(localFile);
    const local = parseEnv(localContent);
    const wanted: Record<string, string> = {
        VITE_VERTESIA_ACCOUNT_ID: workspace.account,
        VITE_VERTESIA_PROJECT_ID: workspace.project,
    };
    if (clientId) wanted.VITE_OAUTH_CLIENT_ID = clientId;
    // The UI opens the app named VITE_APP_NAME: a project without one gets the name it was linked to.
    if (options.writeName) wanted.VITE_APP_NAME = name;
    for (const [variable, key] of Object.entries(URL_VARIABLES) as [keyof EnvironmentAnswers, string][]) {
        if (committed.get(key) !== answers[variable] || local.has(key)) wanted[key] = answers[variable];
    }

    // Every setting the app needs, whether or not it is written: an exported variable overrides a matching file too.
    const effective: Record<string, string> = { ...wanted, VITE_APP_NAME: name };
    for (const [variable, key] of Object.entries(URL_VARIABLES) as [keyof EnvironmentAnswers, string][]) {
        effective[key] = answers[variable];
    }
    const overridden = exportedOverrides(effective);
    if (overridden.length) {
        complete = false;
        warn(
            `Your environment sets ${overridden.join(', ')}, which Vite uses instead of .env.app.local: unset ` +
                'them before running pnpm dev.',
        );
    }
    const merge = mergeEnv(localContent, wanted);
    if (merge.written.length) {
        await writeFile(localFile, merge.content, 'utf8');
        step(`.env.app.local: ${merge.written.join(', ')}`);
    } else {
        step('.env.app.local is up to date');
    }
    if (merge.kept.length) {
        warn(
            `.env.app.local keeps its own ${merge.kept.join(', ')}, which differ from the profile ${profile.name}. ` +
                'Remove those lines and run "vertesia apps local link" again to use the profile.',
        );
    }
    return { complete };
}

/**
 * Vite gives a VITE_APP_NAME already in the environment (exported by the shell or direnv) precedence over both env
 * files: linking another app than the one the UI opens would configure the wrong app.
 */
export function assertExportedAppName(name: string, env: NodeJS.ProcessEnv = process.env): void {
    // An empty export hides the name too: Vite uses it as it is.
    const exported = env.VITE_APP_NAME;
    if (exported !== undefined && exported !== name) {
        throw new Error(
            `VITE_APP_NAME=${exported} is set in your environment, and Vite opens that app instead of ${name}: ` +
                'unset it, or link that app.',
        );
    }
}

/** The settings that a variable of the environment overrides, as Vite reads it before both env files. */
export function exportedOverrides(wanted: Record<string, string>, env: NodeJS.ProcessEnv = process.env): string[] {
    return Object.keys(wanted).filter((key) => env[key] !== undefined && env[key] !== wanted[key]);
}

function existingAppHint(name: string): string {
    return (
        `To work on its code, clone it and run "vertesia apps local link" in the clone; to start a new project ` +
        `for ${name}, pass --existing.`
    );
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
    let name = nameArg?.trim();
    if (!name) {
        if (options.yes || !process.stdin.isTTY) throw new Error('Pass the app name: vertesia apps local init <name>.');
        name = await promptName();
    }
    assertExportedAppName(name);
    const invalid = validateProjectName(name);
    if (invalid) throw new Error(invalid);

    const client = await getClient(program);
    const workspace = await profileWorkspace(client, profile);
    const existing = await findAppByName(client, name);
    if (existing && !options.existing) {
        throw new Error(`The app ${name} exists already in this account. ${existingAppHint(name)}`);
    }
    console.log(`Creating ${name} against ${profile.name} (${profile.studio_server_url})\n`);

    // The app is linked before the dependencies install, so a registry failure leaves a project that can sign in.
    const link: { state: 'complete' | 'incomplete' | 'failed' } = { state: 'failed' };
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
        beforeInstall: async (projectPath, answers) => {
            step(`Project files written in ${projectPath}`);
            const prompted = answers.PROJECT_DESCRIPTION;
            const description =
                options.description ?? (typeof prompted === 'string' && prompted ? prompted : undefined);
            try {
                const { complete } = await linkProject(client, profile, workspace, projectPath, name, {
                    title: options.title,
                    description,
                    allowExisting: options.existing === true,
                });
                link.state = complete ? 'complete' : 'incomplete';
            } catch (error: unknown) {
                warn(errorMessage(error));
            }
            console.log();
        },
    });

    const relative = path.relative(process.cwd(), result.projectPath) || '.';
    const run = result.packageManager === 'npm' ? 'npm run' : 'pnpm';
    console.log();
    step(`Project created in ${result.projectPath}`);
    // A refused or failed step leaves a project that cannot sign in yet: scripts see it in the exit status.
    if (link.state !== 'complete') {
        process.exitCode = 1;
        console.log(`When that is done: cd ${relative} && vertesia -p ${profile.name} apps local link`);
    }
    if (!result.dependenciesInstalled) {
        console.log(`Install the dependencies: cd ${relative} && ${result.packageManager} install`);
    }
    console.log(`Start it: cd ${relative} && ${run} dev`);
}

export async function linkApp(program: Command, nameArg: string | undefined, options: LinkOptions): Promise<void> {
    const profile = requireProfile();
    const dir = path.resolve(options.dir ?? '.');
    // A mistyped folder must fail before the app is created or changed.
    const folder = await stat(dir).catch(() => undefined);
    if (!folder?.isDirectory()) {
        throw new Error(`${dir} is not a folder: run "link" in the project folder, or pass --dir <path>.`);
    }
    // The name Vite reads: .env.app.local overrides .env.app, even with an empty value.
    let envFile = path.join(dir, '.env.app.local');
    const override = parseEnv(await readOptional(envFile)).get('VITE_APP_NAME');
    if (override === '') {
        throw new Error(
            `${envFile} sets VITE_APP_NAME to nothing, which hides the app name: remove that line or fill it.`,
        );
    }
    let localName = override;
    if (!localName) {
        envFile = path.join(dir, '.env.app');
        localName = parseEnv(await readOptional(envFile)).get('VITE_APP_NAME') || undefined;
    }
    // Vite expands ${VAR} references, which this command does not: it would look up another name than the UI uses.
    if (localName?.includes('$')) {
        throw new Error(`${envFile} builds VITE_APP_NAME from other variables: write the app name there literally.`);
    }
    const name = nameArg?.trim() || localName;
    if (!name) {
        throw new Error(
            `No VITE_APP_NAME in ${path.join(dir, '.env.app')}: pass the app name, which link writes into .env.app.local.`,
        );
    }
    assertExportedAppName(name);
    // The UI looks for VITE_APP_NAME among the apps the client grants: another app's client signs in to Access Denied.
    if (localName && name !== localName) {
        throw new Error(
            `${envFile} names the app ${localName}, not ${name}. Change VITE_APP_NAME first, or link ${localName}.`,
        );
    }
    const client = await getClient(program);
    const workspace = await profileWorkspace(client, profile);
    const { complete } = await linkProject(client, profile, workspace, dir, name, {
        ...options,
        allowExisting: true,
        writeName: !localName,
    });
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
        .addOption(
            new Option('--package-manager <manager>', 'Default: pnpm when it is installed').choices(['pnpm', 'npm']),
        )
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
