import { readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { VertesiaClient } from '@vertesia/client';
import {
    type AppInstallation,
    type AppManifest,
    type AppManifestData,
    hasAppInstallationAccess,
    PrincipalType,
    SystemRoles,
} from '@vertesia/common';
import { createProject, type PackageManager, parseModuleOption, validateProjectName } from '@vertesia/create-plugin';
import createPluginPackage from '@vertesia/create-plugin/package.json' with { type: 'json' };
import colors from 'ansi-colors';
import { type Command, Option } from 'commander';
import { parse as parseDotenv } from 'dotenv';
import enquirer from 'enquirer';
import { getClient } from '../client.js';
import type { Profile } from '../profiles/index.js';
import { getProfileOAuthServerUrlCandidates } from '../profiles/oauth.js';
import { errorMessage, hasErrorCode, hasStatus } from '../utils/options.js';
import { appCallbacks, appRegistration, callbacksToKeep, LOCALHOST_CALLBACK, saveCallbacks } from './callbacks.js';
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

const CLIENT_ID = 'VITE_OAUTH_CLIENT_ID';

type EnvironmentAnswers = Record<keyof typeof URL_VARIABLES, string>;

export const INIT_HELP = `
"init" does everything a new app needs to run on your machine, against the profile's environment:

  1. creates the project folder <name> from the app template, with that environment's URLs in .env.app;
  2. creates the app <name> in Vertesia and installs it in the profile's project;
  3. registers ${LOCALHOST_CALLBACK} as a callback, so "pnpm dev" can sign in on any port;
  4. writes the account and project IDs and the app's client ID into .env.app.local;
  5. installs the dependencies.

Then: cd <name> && pnpm dev

Creating the app, installing it and changing its callbacks need app:manage; giving yourself access to the
installation needs account:admin and every permission of the app_member role. When a step is refused, the
command says what is left and goes on: run "vertesia apps local link" in the folder once it is done.

Examples:
  vertesia apps local init my-app
  vertesia -p eu-prod apps local init my-app --title "My App" --modules assistant
  vertesia apps local init my-app --existing        # a new project for an app that exists already`;

export const LINK_HELP = `
"link" connects a project folder to its app in the profile's environment: run it in a teammate's clone,
after switching profiles, or when "init" could not finish. It reads the app name from VITE_APP_NAME in
.env.app.local, or else in .env.app, then:

  1. creates the app, private to your account, when the profile's environment has none of that name,
     and installs it in the profile's project when it is not;
  2. registers ${LOCALHOST_CALLBACK} as a callback when the app has no localhost callback;
  3. writes the account and project IDs, the app's client ID, VITE_APP_NAME when the project has none and,
     when .env.app has other URLs than the profile, the profile's into .env.app.local.

Values already in .env.app.local are never replaced. When one differs from the profile, the command names it
and writes nothing to the file; a different environment, account or project also leaves the app unchanged.`;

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
async function requireProfile(): Promise<Profile> {
    // Loaded here because the module reads, and may migrate, the user's profile file as it loads.
    const { config } = await import('../profiles/index.js');
    const profile = config.current;
    if (!profile) {
        throw new Error('No profile is selected. Create one with "vertesia profiles create", or pass -p <profile>.');
    }
    // A copy: refreshing the token stores the token service this process used, VERTESIA_TOKEN_SERVER_URL included.
    return { ...profile };
}

/**
 * The auth broker of the deployment an STS host belongs to: a region serves every host under its domain, so
 * sts.<domain>, sts-preview.<domain> and sts-preprod.<domain> go with auth.<domain>, whether the domain is
 * us1.vertesia.io or us1.harness.vertesia.io.
 * us1's sts.vertesia.io goes with auth.us1.vertesia.io. Other hosts have none known.
 */
export function authBrokerUrl(stsUrl: string): string | undefined {
    const host = new URL(stsUrl).hostname;
    if (host === 'sts.vertesia.io') return 'https://auth.us1.vertesia.io/';
    const domain = /^sts(?:-preview|-preprod)?\.((?:[a-z0-9-]+\.)+vertesia\.io)$/.exec(host)?.[1];
    return domain ? `https://auth.${domain}/` : undefined;
}

/**
 * The Vertesia URLs of the profile's environment, as the template's variables. VERTESIA_TOKEN_SERVER_URL, which
 * redirects this CLI's own sign-in, does not change the environment the app is configured for.
 */
export function environmentAnswers(profile: Profile): EnvironmentAnswers {
    const profileStsUrl = getProfileOAuthServerUrlCandidates(profile)[0];
    // us1's token service answers on both hosts but names itself sts.vertesia.io, and the app's sign-in refuses a
    // service that names itself otherwise than the URL it is configured with.
    const stsUrl = profileStsUrl === 'https://sts.us1.vertesia.io' ? 'https://sts.vertesia.io' : profileStsUrl;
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

function sameUrl(a: string, b: string): boolean {
    return a.replace(/\/+$/, '') === b.replace(/\/+$/, '');
}

/** The account and project a command changes: those of the profile, which the client's credentials must select. */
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
    // A token that selects no project can create the app but not install it: it is refused like another project's.
    const project = jwt ? jwt.project?.id : profile.project;
    if (account !== profile.account || project !== profile.project) {
        throw new Error(
            `The credentials in use select ${project ? `the project ${project}` : 'no project'} of the account ${account}, but the profile ` +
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
    options: { title?: string; description?: string; again: string },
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
                    `to create it, then ${options.again}.`,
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
    options: {
        title?: string;
        description?: string;
        allowExisting: boolean;
        writeName?: boolean;
        /** How to finish what a refused step left: "init" cannot run twice on the same folder, "link" can. */
        again: string;
    },
): Promise<{ complete: boolean }> {
    // Read first: a profile whose token service is unknown must fail before the app is created or changed.
    const answers = environmentAnswers(profile);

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
    // The UI opens the app named VITE_APP_NAME: a project without one gets the name it was linked to.
    if (options.writeName) wanted.VITE_APP_NAME = name;
    for (const [variable, key] of Object.entries(URL_VARIABLES) as [keyof EnvironmentAnswers, string][]) {
        if (committed.get(key) !== answers[variable] || local.has(key)) wanted[key] = answers[variable];
    }
    const warnKept = (kept: string[]) =>
        warn(
            `.env.app.local sets ${kept.join(', ')} to other values than the profile ${profile.name}, so it ` +
                `was left unchanged. To use the profile, remove those lines${kept.includes(CLIENT_ID) ? '' : `, and ${CLIENT_ID} if it belongs to another environment`}, ` +
                `then ${options.again}.`,
        );
    // Before the app is created or changed: a file set up for another environment may mean the wrong profile.
    const conflicts = mergeEnv(localContent, wanted).kept;
    if (conflicts.length) {
        warnKept(conflicts);
        return { complete: false };
    }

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
    if (hasLocalhostCallback(app)) {
        step('The app signs in from localhost');
    } else {
        try {
            app = await saveCallbacks(client, app, [
                ...(await callbacksToKeep(client, app)).filter((url) => url !== LOCALHOST_CALLBACK),
                LOCALHOST_CALLBACK,
            ]);
            step(`Callback ${LOCALHOST_CALLBACK} added`);
        } catch (error: unknown) {
            complete = false;
            warn(errorMessage(error));
        }
    }

    // The installation this command reads back: after a refused grant, the caller may not read it again.
    let installation: Pick<AppInstallation, 'id' | 'oauth_client_id' | 'access_control' | 'instance_key'> | null = null;
    let denied = false;
    // An installation can give everyone its tools and only its members its UI, which signs in to nothing then.
    const uiRefused = async (installed: { id: string; instance_key?: string }) => {
        const jwt = await client.getDecodedJWT();
        const target = { ...installed, project: workspace.project, manifest: { name } };
        return !!jwt && hasAppInstallationAccess(jwt, target) && !hasAppInstallationAccess(jwt, target, true);
    };
    // A token holds the access given before it was issued. Without a stored sign-in to renew, it stays as it is.
    const renewToken = async () => {
        const { refreshProfileAccessToken } = await import('../profiles/auth.js');
        await refreshProfileAccessToken(profile).catch(() => undefined);
    };
    try {
        installation = await client.apps.getAppInstallationByName(name);
    } catch (error: unknown) {
        // Installed, but this user has no grant on the installation: the rest of the setup still applies.
        if (!hasStatus(error, 403)) throw error;
        denied = true;
    }
    if (denied) {
        // Installed, but not given to this user: give it, as after a new install, which an account administrator may.
        let lookup = '';
        const installations = await client.apps.getAllAppInstallations().catch((error: unknown) => {
            lookup = ` Looking it up was refused or failed (it needs project:admin): ${errorMessage(error)}`;
            return [];
        });
        const existing = installations.find(
            // A named instance of the app is another installation: standalone sign-in uses the default one.
            (entry) => entry.manifest?.name === name && (entry.instance_key ?? 'default') === 'default',
        );
        const noAccess = `The app is installed in the project ${workspace.project}, but you have no access to it`;
        if (!existing) {
            complete = false;
            warn(`${noAccess}: ask an account administrator to give you access to the installation.${lookup}`);
        } else if (
            await giveAccess(client, existing.id, profile.name, `${noAccess}, and giving it failed`, options.again)
        ) {
            step(`Installed in the project ${workspace.project}`);
        } else {
            complete = false;
        }
        // Whoever gives the access, sign-in then uses this installation's client.
        if (existing) installation = existing;
    } else if (installation) {
        step(`Installed in the project ${workspace.project}`);
        let refused = await uiRefused(installation);
        if (refused) {
            await renewToken();
            const jwt = await client.getDecodedJWT();
            const target = { ...installation, project: workspace.project, manifest: { name } };
            refused = !jwt || !hasAppInstallationAccess(jwt, target, true);
        }
        // Reported, not given: a new grant would replace one the token may not show yet, with its expiry.
        if (refused) {
            complete = false;
            warn(
                'You have no access to the UI of the app: ask an account administrator to give you access to the ' +
                    'installation. If you were given it already, run ' +
                    `"vertesia -p ${profile.name} auth refresh", then ${options.again}.`,
            );
        }
    } else {
        try {
            installation = await client.apps.install(app.id);
        } catch (error: unknown) {
            if (!hasStatus(error, 403)) throw error;
            complete = false;
            warn(
                `Could not install the app in the project ${workspace.project}: ${errorMessage(error)}\n` +
                    '  Installing an app needs app:manage: ask someone who holds it in this project.',
            );
        }
        if (installation) {
            step(`Installed in the project ${workspace.project}`);
            const lead = 'Could not confirm your access to the installation, and giving it failed';
            // `none` opens the app to the whole project, without a grant.
            const open = (installation.access_control ?? app.access_control) === 'none';
            // Installing can give access by itself, to a group of developers for example.
            if (!open) await renewToken();
            const readable = await client.apps.getAppInstallationByName(name).then(Boolean, () => false);
            const hasAccess = open || (readable && !(await uiRefused(installation)));
            if (!hasAccess && !(await giveAccess(client, installation.id, profile.name, lead, options.again)))
                complete = false;
        }
    }

    // The installation's own client, kept by older installations, comes first: the server signs them in with it.
    // For another account's app the server answers 404 whether or not a client exists.
    let registration = app.account === workspace.account ? await appRegistration(client, app) : undefined;
    if (!installation?.oauth_client_id && registration === null && hasLocalhostCallback(app)) {
        // The app lists its callbacks but was not saved since the server creates clients: saving it unchanged does.
        try {
            app = await saveCallbacks(client, app, appCallbacks(app));
            registration = await appRegistration(client, app);
        } catch (error: unknown) {
            warn(errorMessage(error));
        }
    }
    const clientId = installation?.oauth_client_id ?? registration?.client_id;
    if (clientId) wanted[CLIENT_ID] = clientId;
    if (!clientId && registration === null) {
        complete = false;
        warn('The app has no OAuth client yet: it gets one when its localhost callback is saved.');
    } else if (!clientId && !app.account) {
        complete = false;
        warn('This catalog app has no OAuth client in this region: its publisher must register it here first.');
    } else if (!clientId) {
        complete = false;
        warn(
            'Could not read the app client ID: it needs app:manage in the account that publishes the app. ' +
                'Ask its publisher, then set VITE_OAUTH_CLIENT_ID in .env.app.local.',
        );
    } else if (registration === undefined) {
        // Only the publisher may read the client: nothing more to check.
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
    } else if (hasLocalhostCallback(app) && !registration.redirect_uris.some(isLocalhostCallback)) {
        // A callback edited on the client itself is kept through manifest saves, so the client can differ from the app.
        complete = false;
        warn(
            `The app OAuth client does not accept ${LOCALHOST_CALLBACK}, although the app lists it: sign-in from ` +
                'localhost fails until its publisher changes the callbacks in the app manifest, which updates the client.',
        );
    }

    // Read again: the file may have been edited while the server was called.
    const merge = mergeEnv(await readOptional(localFile), wanted);
    if (merge.kept.length) {
        // Writing the rest would mix two environments' settings: nothing is written until the file is consistent.
        warnKept(merge.kept);
        return { complete: false };
    }
    if (merge.written.length) {
        await writeFile(localFile, merge.content, 'utf8');
        step(`.env.app.local: ${merge.written.join(', ')}`);
    } else {
        step('.env.app.local is up to date');
    }
    return { complete };
}

/** Gives the signed-in user the app_member role on the installation, or says why it could not and what to do. */
async function giveAccess(
    client: VertesiaClient,
    installationId: string,
    profileName: string,
    refusal: string,
    again: string,
): Promise<boolean> {
    try {
        const user = await grantAppMember(client, installationId);
        if (user) step(`Access to the app given to ${user}`);
        return true;
    } catch (error: unknown) {
        const jwt = await client.getDecodedJWT().catch(() => null);
        let hint = `To try again, ${again}.`;
        if (jwt?.type === PrincipalType.ApiKey) hint = 'An API key has no personal access: sign in as a user.';
        else if (hasStatus(error, 403)) hint = grantRefusalHint(jwt?.account_roles, profileName, again);
        warn(`${refusal}: ${errorMessage(error)}\n  ${hint}`);
        return false;
    }
}

/**
 * What to do when giving yourself access to the installation is refused. An account administrator holds the right,
 * so the refusal comes from the sign-in: the token holds only the permissions approved at sign-in, and giving the
 * app_member role needs every permission of that role.
 */
export function grantRefusalHint(
    accountRoles: readonly string[] | undefined,
    profileName: string,
    again: string,
): string {
    if (accountRoles?.some((role) => role === SystemRoles.admin || role === SystemRoles.owner)) {
        return (
            'Your sign-in did not approve every permission the app_member role needs. Approve them with ' +
            `"vertesia profiles edit ${profileName}", selecting all the permissions, then ${again}.`
        );
    }
    return (
        'This needs account:admin and every permission of the app_member role: approve them with ' +
        `"vertesia profiles edit ${profileName}" if you hold them, or ask an account administrator.`
    );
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
    const profile = await requireProfile();
    let name = nameArg?.trim();
    if (!name) {
        if (options.yes || !process.stdin.isTTY) throw new Error('Pass the app name: vertesia apps local init <name>.');
        name = await promptName();
    }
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
                    again: `run "vertesia -p ${profile.name} apps local link" in the project folder`,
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
    const profile = await requireProfile();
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
        again: 'run this command again',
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
                'sign-in and write .env.app.local. <name> defaults to VITE_APP_NAME in .env.app.local, or else in .env.app',
        )
        .option('--dir <path>', 'Project folder. Default: the current folder')
        .option('--title <title>', 'Title of the app, when it has to be created')
        .option('--description <description>', 'Description of the app, when it has to be created')
        .addHelpText('after', LINK_HELP)
        .action(async (name: string | undefined, options: LinkOptions) => linkApp(program, name, options));
}
