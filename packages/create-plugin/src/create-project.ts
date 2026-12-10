/**
 * Creates a Vertesia plugin project from a template.
 *
 * This is the scaffolding engine behind the `create-plugin` command. Other tools, such as the Vertesia
 * CLI, call it directly so that every entry point creates projects the same way.
 */

import { execSync } from 'node:child_process';
import fs from 'node:fs';
import chalk from 'chalk';
import { validation } from './configuration.js';
import { downloadTemplate } from './download-template.js';
import { runTemplateCodegen, type ScaffoldContext } from './modules.js';
import { installDependencies, type PackageManager, selectPackageManager } from './package-manager.js';
import { runPostInstallHooks, runPreInstallHooks } from './post-install.js';
import {
    adjustPackageJson,
    applyDevModeAnswers,
    applyDevModePackageManagerConfig,
    handleConditionalRemoves,
    normalizePackageManagerScripts,
    removeMetaFiles,
    renameFiles,
    replaceVariables,
} from './process-template.js';
import { promptUser } from './prompts.js';
import { readTemplateConfig } from './template-config.js';
import { selectTemplate } from './template-selector.js';

export type DependencyMode = 'pinned' | 'dev';

export interface CreateProjectOptions {
    /** Name of the project, and of the directory created for it in the current working directory. */
    projectName: string;
    /** Template branch or tag. Defaults to the tag of this package's version, or `main` for a dev version. */
    branch?: string;
    /** Template name; required only when several templates are available and the caller cannot prompt. */
    template?: string;
    /** Use defaults instead of prompting. */
    nonInteractive?: boolean;
    /** Apply the template's development settings. */
    dev?: boolean;
    /** Resolve internal dependencies from the pinned version map or the dev npm tag. Defaults from `dev`. */
    dependencyMode?: DependencyMode;
    /** Copy the template from this local directory instead of downloading it. */
    localTemplates?: string;
    /** Do not install dependencies (nor run the install hooks that need them). */
    skipInstall?: boolean;
    /** Template modules to enable; defaults to the module named "default". */
    modules?: string[];
    /** Package manager; overrides the template's default and the interactive choice. */
    packageManager?: PackageManager;
    /**
     * Values for template variables, set before the prompts. A prompt whose variable is set here is not
     * asked, and a derived variable set here is not derived.
     */
    answers?: Record<string, unknown>;
    /**
     * Version that selects the template ref when `branch` is not set. Defaults to this package's version.
     * A caller that ships its own version map passes the version it was built with.
     */
    version?: string;
    /** Exact versions of the internal packages, by scope. Defaults to this package's `templateVersions`. */
    templateVersions?: Record<string, string>;
    /**
     * Runs once the project files are written, before the install hooks and the dependency installation, with the
     * project's absolute path and the template variables. A rejection stops the creation before anything is
     * installed.
     */
    beforeInstall?: (projectPath: string, answers: Record<string, unknown>) => Promise<void>;
}

export interface CreateProjectResult {
    /** Absolute path of the created project. */
    projectPath: string;
    packageManager: PackageManager;
    template: { name: string; repository: string };
    /** The template variables, after prompts and derivations. */
    answers: Record<string, unknown>;
    /** Whether dependencies were installed. */
    dependenciesInstalled: boolean;
}

/**
 * Returns why a project name cannot be used, or undefined when it can.
 * The directory check is relative to the current working directory.
 */
export function validateProjectName(projectName: string): string | undefined {
    if (!validation.projectNamePattern.test(projectName)) {
        return validation.projectNameError;
    }
    if (validation.reservedNames.includes(projectName)) {
        return `"${projectName}" is a reserved name. Please choose a different name.`;
    }
    if (fs.existsSync(projectName)) {
        return `Directory "${projectName}" already exists.`;
    }
    return undefined;
}

/**
 * Creates a project in `./<projectName>`: downloads the template, asks for its variables, configures the
 * files, runs the template's code generation and install hooks, and installs the dependencies.
 * Throws when a step fails.
 */
export async function createProject(options: CreateProjectOptions): Promise<CreateProjectResult> {
    const {
        projectName,
        branch,
        template,
        nonInteractive = false,
        dev = false,
        localTemplates,
        skipInstall = false,
        packageManager: packageManagerOverride,
    } = options;
    const dependencyMode = options.dependencyMode ?? (dev ? 'dev' : 'pinned');
    const modules = options.modules && options.modules.length > 0 ? options.modules : ['default'];

    const invalidName = validateProjectName(projectName);
    if (invalidName) {
        throw new Error(invalidName);
    }

    // Step 1: Select template (only prompts if multiple templates are available)
    const selectedTemplate = await selectTemplate(branch, template, options.version);

    // Show the selected template name with branch if specified
    const branchInfo = branch ? chalk.gray(` (branch: ${branch})`) : '';
    console.log(`${chalk.blue.bold(`\n🚀 Create ${selectedTemplate.name}`) + branchInfo}\n`);

    // Step 2: Download template from GitHub (or copy from local path)
    await downloadTemplate(projectName, selectedTemplate.repository, localTemplates);

    // Step 3: Read template configuration
    const templateConfig = readTemplateConfig(projectName);

    // Step 4: Detect and select package manager (CLI flag overrides template default)
    const packageManager = await selectPackageManager(
        packageManagerOverride ?? templateConfig.packageManager,
        nonInteractive,
    );

    // Step 5: Prompt user for configuration
    const answers = await promptUser(projectName, templateConfig, nonInteractive, undefined, options.answers);

    // Inject package-manager metadata so templates can reference it via {{PM}}, {{PM_RUN}}, {{PM_VERSION}}
    answers.PM = packageManager;
    answers.PM_RUN = `${packageManager} run`;
    answers.PM_VERSION = execSync(`${packageManager} --version`, { encoding: 'utf8' }).trim();

    if (dev) {
        applyDevModeAnswers(templateConfig, answers);
    }

    // Step 5: Replace variables in files
    replaceVariables(projectName, templateConfig, answers);

    // Step 6: Adjust package.json (name and workspace dependencies)
    adjustPackageJson(projectName, answers, dev, packageManager, dependencyMode, options.templateVersions);

    // Step 7: Handle conditional removes
    if (templateConfig.conditionalRemove) {
        handleConditionalRemoves(projectName, templateConfig, answers);
    }

    // Step 8: Rename files (e.g., .env.template -> .env)
    renameFiles(projectName, templateConfig);

    // Step 8b: Apply package-manager configuration that depends on renamed files.
    applyDevModePackageManagerConfig(projectName, templateConfig, dev, packageManager);

    // Step 9: Run template-specific code generation
    const projectPath = fs.realpathSync(projectName);
    const scaffoldContext: ScaffoldContext = {
        projectName,
        projectPath,
        modules,
        answers,
        packageManager,
        template: {
            name: selectedTemplate.name,
            repository: selectedTemplate.repository,
        },
    };
    runTemplateCodegen(projectName, templateConfig, scaffoldContext);

    const scriptReplacements = normalizePackageManagerScripts(projectName, packageManager);
    if (scriptReplacements > 0) {
        console.log(chalk.gray(`   Updated ${scriptReplacements} scripts for ${packageManager}\n`));
    }

    // Step 10: Remove meta files
    removeMetaFiles(projectName, templateConfig);

    if (options.beforeInstall) {
        await options.beforeInstall(projectPath, answers);
    }

    // Step 11: Run pre-install hooks (if any) - e.g., CLI authentication for private registries
    let skipDependencyInstall = false;
    if (templateConfig.preInstall) {
        const preInstallSuccess = await runPreInstallHooks(
            projectName,
            templateConfig.preInstall,
            packageManager,
            nonInteractive,
        );
        if (!preInstallSuccess) {
            console.log(chalk.yellow('⚠️  Pre-install hooks failed. Skipping dependency installation.\n'));
            console.log(chalk.gray('You can install dependencies manually after resolving the issue:\n'));
            console.log(chalk.gray(`  cd ${projectName}`));
            console.log(chalk.gray(`  ${packageManager} install\n`));
            skipDependencyInstall = true;
        }
    }

    // Step 12: Install dependencies
    if (skipInstall) {
        console.log(chalk.yellow('Skipping dependency installation (--skip-install).\n'));
        console.log(chalk.gray('You can install dependencies manually when needed:\n'));
        console.log(chalk.gray(`  cd ${projectName}`));
        console.log(chalk.gray(`  ${packageManager} install\n`));
        skipDependencyInstall = true;
    }

    if (!skipDependencyInstall) {
        await installDependencies(projectName, packageManager);
    }

    // Step 13: Run post-install hooks (if any)
    if (!skipDependencyInstall && templateConfig.postInstall) {
        await runPostInstallHooks(projectName, templateConfig.postInstall, packageManager, nonInteractive);
    }

    return {
        projectPath,
        packageManager,
        template: { name: selectedTemplate.name, repository: selectedTemplate.repository },
        answers,
        dependenciesInstalled: !skipDependencyInstall,
    };
}
