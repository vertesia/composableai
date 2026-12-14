#!/usr/bin/env node

/**
 * The `create-plugin` command: creates Vertesia plugin projects from GitHub templates.
 * Reads template.config.json from the template to determine prompts and file replacements.
 */

import chalk from 'chalk';
import { Command, Option } from 'commander';
import { config, validation } from './configuration.js';
import { createProject, type DependencyMode, validateProjectName } from './create-project.js';
import { appendModuleOption, parseModuleOption } from './modules.js';
import type { PackageManager } from './package-manager.js';

/**
 * Main entry point
 */
async function main() {
    const program = new Command()
        .name('create-plugin')
        .description('CLI to create Vertesia plugins: UI plugins or tool servers')
        .argument('[project-name]', 'Name of the project to create')
        .option('-b, --branch <branch>', 'Use a specific template branch')
        .option('-t, --template <name>', 'Template name (skips interactive selection)')
        .option('-y, --yes', 'Non-interactive mode: use defaults for all prompts', false)
        .option('--dev', 'Apply template development settings (dependencies default to the dev tag)', false)
        .addOption(
            new Option(
                '--dependency-mode <mode>',
                'Resolve internal dependencies from the CLI-pinned version map or the dev npm tag',
            ).choices(['pinned', 'dev']),
        )
        .option('--local-templates <path>', 'Use local template directory instead of fetching from GitHub')
        .option('--skip-install', 'Skip dependency installation after copying and configuring the template', false)
        .option(
            '--module <name>',
            'Template module to enable. Can be repeated or comma-separated; defaults to the template module named "default".',
            appendModuleOption,
            [],
        )
        .option(
            '--package-manager <manager>',
            'Package manager to use: pnpm or npm (overrides template default and interactive selection)',
        )
        .addHelpText(
            'after',
            `
Available Templates:
${config.templates.map((t) => `  - ${t.name}`).join('\n')}

Documentation: ${config.docsUrl}
`,
        )
        .parse();

    let projectName = program.args[0];
    const opts = program.opts<{
        branch?: string;
        template?: string;
        yes: boolean;
        dev: boolean;
        dependencyMode?: DependencyMode;
        localTemplates?: string;
        skipInstall: boolean;
        module: string[];
        packageManager?: string;
    }>();

    // Prompt for project name if not provided as CLI argument
    if (!projectName) {
        const { default: prompts } = await import('prompts');
        const answer = await prompts(
            {
                type: 'text',
                name: 'projectName',
                message: 'Project name:',
                validate: (v: string) => validation.projectNamePattern.test(v) || validation.projectNameError,
            },
            {
                onCancel: () => {
                    console.log(chalk.red('\n❌ Installation cancelled.\n'));
                    process.exit(1);
                },
            },
        );
        projectName = answer.projectName;
    }

    const invalidName = validateProjectName(projectName);
    if (invalidName) {
        console.log(chalk.red(`❌ ${invalidName}\n`));
        process.exit(1);
    }

    try {
        const result = await createProject({
            projectName,
            branch: opts.branch,
            template: opts.template,
            nonInteractive: opts.yes,
            dev: opts.dev,
            dependencyMode: opts.dependencyMode,
            localTemplates: opts.localTemplates,
            skipInstall: opts.skipInstall,
            modules: parseModuleOption(opts.module),
            packageManager: opts.packageManager as PackageManager | undefined,
        });
        showSuccess(projectName, result.packageManager, result.template.name, result.template.repository);
    } catch (error) {
        console.log(
            chalk.red(`\n❌ Installation failed: ${error instanceof Error ? error.message : 'Unknown error'}\n`),
        );

        process.exit(1);
    }
}

/**
 * Show success message
 */
function showSuccess(projectName: string, packageManager: string, templateName: string, repository: string): void {
    console.log(chalk.green.bold('✅ Project created successfully!\n'));
    console.log(chalk.gray('Next steps:\n'));
    console.log(chalk.cyan(`  cd ${projectName}`));
    console.log(chalk.cyan(`  ${packageManager} run dev`));
    console.log();
    console.log(chalk.gray(`Documentation: ${config.docsUrl}`));
    console.log(chalk.gray(`Template: ${templateName}`));
    console.log(chalk.gray(`Repository: ${repository}\n`));
}

// Run the installer
main().catch((error) => {
    console.error(chalk.red(`\n❌ Fatal error: ${error.message}\n`));
    process.exit(1);
});
