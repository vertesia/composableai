import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { adjustPackageJson } from '../lib/process-template.js';
import { promptUser } from '../lib/prompts.js';

const libIndex = fileURLToPath(new URL('../lib/index.js', import.meta.url));
const templateRoot = new URL('../../../templates/plugin-template/', import.meta.url);

function readTemplateConfig() {
    return JSON.parse(readFileSync(new URL('template.config.json', templateRoot), 'utf8'));
}

test('importing the library runs nothing', () => {
    // The command lives in lib/bin.js: importing the package root must not parse argv or create a project.
    const output = execFileSync(
        process.execPath,
        [
            '--input-type=module',
            '-e',
            `const m = await import(${JSON.stringify(libIndex)}); console.log(Object.keys(m).sort().join(','))`,
        ],
        { encoding: 'utf8', cwd: tmpdir() },
    ).trim();
    assert.equal(
        output,
        'createPluginConfig,createProject,getCreatePluginVersion,getTemplateVersions,parseModuleOption,validateProjectName',
    );
});

test('validateProjectName rejects bad, reserved and existing names', async () => {
    const { validateProjectName } = await import(libIndex);
    const directory = mkdtempSync(join(tmpdir(), 'create-plugin-name-'));
    const cwd = process.cwd();
    try {
        process.chdir(directory);
        mkdirSync('taken');
        assert.equal(validateProjectName('my-plugin'), undefined);
        assert.match(validateProjectName('My_Plugin') ?? '', /lowercase letters/);
        assert.match(validateProjectName('test') ?? '', /reserved name/);
        assert.match(validateProjectName('taken') ?? '', /already exists/);
    } finally {
        process.chdir(cwd);
        rmSync(directory, { recursive: true, force: true });
    }
});

test('preset answers skip their prompt and keep the derived values they set', async () => {
    const config = readTemplateConfig();
    const answers = await promptUser('example-app', config, true, false, {
        REGION: 'custom',
        STUDIO_URL: 'https://studio.example.test',
        ZENO_URL: 'https://zeno.example.test',
        STS_URL: 'https://sts.example.test',
        AUTH_SERVER_URL: 'https://auth.example.test/',
        PROJECT_NAME: 'ignored',
    });
    assert.equal(answers.PROJECT_NAME, 'example-app');
    assert.equal(answers.REGION, 'custom');
    assert.equal(answers.STUDIO_URL, 'https://studio.example.test');
    assert.equal(answers.AUTH_SERVER_URL, 'https://auth.example.test/');
    // Variables that were not preset are still derived.
    assert.equal(answers.PLUGIN_TITLE, 'Example App');
});

test('an explicit version map pins internal dependencies', () => {
    const root = mkdtempSync(join(tmpdir(), 'create-plugin-pins-'));
    try {
        writeFileSync(
            join(root, 'package.json'),
            JSON.stringify({
                name: 'template',
                dependencies: { '@vertesia/client': 'workspace:*', '@llumiverse/common': 'workspace:*' },
            }),
        );
        adjustPackageJson(root, { PROJECT_NAME: 'example-app' }, false, 'pnpm', 'pinned', {
            '@vertesia': '9.9.9',
            '@llumiverse': '8.8.8',
        });
        const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
        assert.equal(pkg.name, 'example-app');
        assert.equal(pkg.dependencies['@vertesia/client'], '9.9.9');
        assert.equal(pkg.dependencies['@llumiverse/common'], '8.8.8');
    } finally {
        rmSync(root, { recursive: true, force: true });
    }
});
