#!/usr/bin/env node
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
/**
 * Smoke test for create-plugin: scaffolds a project from the local plugin
 * template into a random tmpdir, then deletes it. Avoiding the repo
 * working tree keeps the generated tree out of biome's nested-config scanner
 * and out of `git status`.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const pkgDir = resolve(__dirname, '..');
const cliPath = resolve(pkgDir, 'lib/bin.js');
const localTemplates = resolve(pkgDir, '../../templates');
const localUiPackage = resolve(pkgDir, '../ui');
const cliPackage = JSON.parse(readFileSync(join(pkgDir, 'package.json'), 'utf8'));

const tmpRoot = mkdtempSync(join(tmpdir(), 'vertesia-create-plugin-'));
const projectName = 'test-project';
const projectPath = join(tmpRoot, projectName);

let exitCode = 0;
try {
    const result = spawnSync(
        process.execPath,
        [
            cliPath,
            projectName,
            '--yes',
            '--template',
            'Vertesia Plugin',
            '--local-templates',
            localTemplates,
            '--skip-install',
            '--dev',
            '--dependency-mode',
            'pinned',
        ],
        { cwd: tmpRoot, stdio: 'inherit' },
    );
    if (result.status !== 0) {
        exitCode = result.status ?? 1;
    } else if (!existsSync(join(projectPath, 'package.json'))) {
        console.error(`smoke test: expected ${projectPath}/package.json to exist`);
        exitCode = 1;
    } else {
        const generatedEnv = readFileSync(join(projectPath, '.env.app'), 'utf8');
        assert.match(generatedEnv, /^VITE_AUTH_SERVER_URL=https:\/\/auth\.dev1\.vertesia\.io\/$/m);
        assert.match(generatedEnv, /^# VITE_OAUTH_CLIENT_ID=vts_app_client_id$/m);
        assert.match(generatedEnv, /^# VITE_OAUTH_REDIRECT_URI=https:\/\/localhost:5173\/$/m);
        assert.doesNotMatch(generatedEnv, /^\s*VITE_OAUTH_CLIENT_ID=/m);
        assert.match(generatedEnv, /^VITE_AUTH_MODE=central$/m);
        assert.equal(existsSync(join(projectPath, 'api/oauth-client.ts')), true);
        assert.equal(existsSync(join(projectPath, 'api/oauth-client.js')), false);
        const generatedPackage = JSON.parse(readFileSync(join(projectPath, 'package.json'), 'utf8'));
        const internalDependencies = Object.entries({
            ...generatedPackage.dependencies,
            ...generatedPackage.devDependencies,
            ...generatedPackage.peerDependencies,
            ...generatedPackage.optionalDependencies,
        }).filter(
            ([name]) => name.startsWith('@vertesia/') || name.startsWith('@llumiverse/') || name.startsWith('@dglabs/'),
        );
        const privateDependency = internalDependencies.find(([name]) => name.startsWith('@dglabs/'));
        const mismatchedDependency = internalDependencies.find(([name, version]) => {
            const scope = name.slice(0, name.indexOf('/'));
            return !cliPackage.templateVersions?.[scope] || version !== cliPackage.templateVersions[scope];
        });
        if (privateDependency) {
            console.error(`smoke test: generated app unexpectedly contains private dependency ${privateDependency[0]}`);
            exitCode = 1;
        } else if (mismatchedDependency) {
            const [name, version] = mismatchedDependency;
            const scope = name.slice(0, name.indexOf('/'));
            console.error(
                `smoke test: expected ${name}@${cliPackage.templateVersions?.[scope] ?? '<missing>'}, found ${version}`,
            );
            exitCode = 1;
        } else {
            // Check the generated source, since substitutions can introduce lint errors
            // that are absent from the template itself (for example unused imports).
            // The scaffold is not installed, but its biome.json extends @vertesia/ui/biome-a11y:
            // link the workspace package so Biome can resolve the shared configuration.
            mkdirSync(join(projectPath, 'node_modules/@vertesia'), { recursive: true });
            symlinkSync(localUiPackage, join(projectPath, 'node_modules/@vertesia/ui'), 'dir');
            const lint = spawnSync('biome', ['lint', 'src'], { cwd: projectPath, stdio: 'inherit' });
            if (lint.status !== 0) {
                console.error('smoke test: generated source failed lint', lint.error ?? '');
                exitCode = lint.status ?? 1;
            } else {
                console.log(`smoke test: scaffolded and linted at ${projectPath} OK`);
            }
        }
    }
} finally {
    rmSync(tmpRoot, { recursive: true, force: true });
}

process.exit(exitCode);
