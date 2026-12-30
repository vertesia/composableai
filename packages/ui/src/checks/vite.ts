/** Node-only. Import from @vertesia/ui/checks/vite, never from browser code. */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isRTL, SUPPORTED_LANGUAGES } from '../i18n/rtl.ts';
import { findDirectionalClasses } from './rtl.ts';
import { type Finding, listSourceFiles } from './source.ts';
import { findHardCodedText, findUsedKeys, type ParseSource } from './text.ts';
import { findMissingTranslations, isKnownKey, readStrings } from './translations.ts';

export interface AppChecksOptions {
    /** The languages of the app, as in its branding. Every supported language by default. */
    languages?: readonly string[];
    /** The folder of the code, from the root of the app. */
    source?: string;
    /** The folder with one JSON file per language, from the root of the app. */
    locales?: string;
}

/** Runs the checks of the text and of the layout. An app in one language needs no translation. */
export function checkApp(root: string, options: AppChecksOptions, parse: ParseSource): Finding[] {
    const { source = 'src', locales = 'src/ui/i18n/locales' } = options;
    const languages = options.languages?.length ? options.languages : SUPPORTED_LANGUAGES;
    const isTranslated = languages.length > 1;
    const findings: Finding[] = [];

    const files = listSourceFiles(join(root, source), /\.(?:tsx?|css)$/).map((path) => ({
        file: relative(root, path).replaceAll('\\', '/'),
        text: readFileSync(path, 'utf8'),
    }));
    if (languages.some(isRTL)) {
        findings.push(...files.flatMap(({ file, text }) => findDirectionalClasses(file, text)));
    }
    if (!isTranslated) return findings;

    findings.push(...findMissingTranslations(root, locales, languages));
    const ours = fileURLToPath(new URL('../i18n/locales/en.json', import.meta.url));
    const known = new Set(
        [ours, ...languages.map((language) => join(root, locales, `${language}.json`))]
            .filter((path) => existsSync(path))
            .flatMap((path) => [...readStrings(path).keys()]),
    );
    for (const { file, text } of files) {
        // The widget of a skill is drawn in a chat, without the texts of the app.
        if (file.endsWith('.css') || /\/modules\/[^/]+\/resources\//.test(file)) continue;
        // The other `.ts` files are for the server: the titles of tools, types and interactions are not in the interface.
        if (file.endsWith('.tsx') || /from\s*['"]@vertesia\/ui\//.test(text)) {
            findings.push(...findHardCodedText(file, text, parse));
        }
        for (const { key, line } of findUsedKeys(file, text, parse, known)) {
            if (!isKnownKey(key, known))
                findings.push({ file, line, message: `there is no text for the key "${key}"` });
        }
    }
    return findings;
}

/** Runs Biome with our accessibility rules, those of this version. Returns its report when it finds something. */
function runAccessibilityLint(root: string, source: string): string | undefined {
    let biome: string;
    try {
        biome = createRequire(join(root, 'package.json')).resolve('@biomejs/biome/bin/biome');
    } catch {
        return 'Biome runs these checks: add @biomejs/biome to the devDependencies of the app.';
    }
    const config = fileURLToPath(new URL('../../biome-a11y.json', import.meta.url));
    try {
        const args = [biome, 'lint', `--config-path=${config}`, '--diagnostic-level=error', '--colors=off', source];
        execFileSync(process.execPath, args, { cwd: root, encoding: 'utf8', stdio: 'pipe' });
        return undefined;
    } catch (error: unknown) {
        const { stdout = '', stderr = '' } = error as { stdout?: string; stderr?: string };
        if (!stdout && !stderr) throw error;
        return `${stdout}${stderr}`.trim();
    }
}

const MAX_LISTED = 50;

function describe(findings: Finding[]): string {
    const listed = findings
        .slice(0, MAX_LISTED)
        .map(({ file, line, message }) => `  ${file}${line ? `:${line}` : ''} ${message}`);
    const rest = findings.length - listed.length;
    return [...listed, ...(rest > 0 ? [`  … and ${rest} more`] : [])].join('\n');
}

interface BuildContext {
    parse: (source: string, options: { lang: 'ts' | 'tsx' }) => unknown;
    error: (message: string) => never;
}

/**
 * Fails a production build when the app has an accessibility error that the code shows, a text that is not translated
 * into each of its languages, or a class that does not follow the direction of the language.
 */
export function createAppChecksPlugin(options: AppChecksOptions = {}) {
    let root = process.cwd();
    let isBuild = false;
    return {
        name: 'vertesia-app-checks',
        configResolved(config: { root: string; command: string }) {
            root = config.root;
            isBuild = config.command === 'build';
        },
        buildStart(this: BuildContext) {
            if (!isBuild) return;
            const accessibility = runAccessibilityLint(root, options.source ?? 'src');
            const findings = checkApp(root, options, (source, lang) => this.parse(source, { lang }));
            const problems = [
                ...(accessibility ? [`Accessibility errors:\n${accessibility}`] : []),
                ...(findings.length > 0
                    ? [
                          `Language errors (${findings.length}):\n${describe(findings)}\n\n` +
                              'Translate the app into the languages it offers, or offer fewer: set `languages` in ' +
                              "src/modules/app/branding/index.ts, such as ['en']. Mark a text that is right as it is, " +
                              'such as a name, with `// i18n-ok: <reason>` above it, and a class with `// rtl-ok: <reason>`.',
                      ]
                    : []),
            ];
            if (problems.length > 0) this.error(problems.join('\n\n'));
        },
    };
}
