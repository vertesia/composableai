#!/usr/bin/env node
/**
 * Checks this package and the app template with the checks that a generated app runs in its build (src/checks):
 * each language has every text, no text of the components is left in the code, and no Tailwind class names a side of the
 * page. The template checks its own text in its build.
 */
import { readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { parseAst } from 'rolldown/parseAst';
import { findDirectionalClasses } from '../src/checks/rtl.ts';
import { listSourceFiles } from '../src/checks/source.ts';
import { findHardCodedText } from '../src/checks/text.ts';
import { findMissingTranslations } from '../src/checks/translations.ts';
import { SUPPORTED_LANGUAGES } from '../src/i18n/rtl.ts';

const root = resolve(import.meta.dirname, '..', '..', '..');
const sources = ['packages/ui/src', 'templates/plugin-template/src'];
const locales = ['packages/ui/src/i18n/locales', 'templates/plugin-template/src/ui/i18n/locales'];

const parse = (source, lang) => parseAst(source, { lang });

const findings = [
    ...locales.flatMap((folder) => findMissingTranslations(root, folder, SUPPORTED_LANGUAGES)),
    ...listSourceFiles(resolve(root, 'packages/ui/src'), /\.tsx?$/).flatMap((path) =>
        findHardCodedText(relative(root, path), readFileSync(path, 'utf8'), parse),
    ),
    ...sources
        .flatMap((folder) => listSourceFiles(resolve(root, folder), /\.(?:tsx?|css)$/))
        // The list of these classes itself.
        .filter((path) => !path.endsWith(join('checks', 'rtl.ts')))
        .flatMap((path) => findDirectionalClasses(relative(root, path), readFileSync(path, 'utf8'))),
];
for (const { file, line, message } of findings) console.error(`${file}${line ? `:${line}` : ''} ${message}`);
if (findings.length > 0) process.exit(1);
console.log('Each language has every text, the code has none, and no class names a side of the page.');
