import { existsSync, readFileSync } from 'node:fs';
import { posix } from 'node:path';
import type { Finding } from './source.ts';

const PLURAL = /_(?:zero|one|two|few|many|other)$/;

type Strings = Map<string, string>;

/** The strings of a language, by key. Nested keys are joined with a dot. */
export function readStrings(file: string): Strings {
    const strings: Strings = new Map();
    const collect = (value: unknown, path: string[]) => {
        if (typeof value === 'string') strings.set(path.join('.'), value);
        else if (value && typeof value === 'object') {
            for (const [key, child] of Object.entries(value)) collect(child, [...path, key]);
        }
    };
    collect(JSON.parse(readFileSync(file, 'utf8')), []);
    return strings;
}

function placeholders(...texts: string[]): string[] {
    const names = texts.flatMap((text) => [...text.matchAll(/{{-?\s*([\w.]+)[^}]*}}/g)].map(([, name]) => name));
    return [...new Set(names)].sort();
}

/** The forms that a language has for the numbers of a user interface, such as `one` and `other`, or for a rank. */
function pluralForms(language: string, type: 'cardinal' | 'ordinal' = 'cardinal'): Set<string> {
    const rules = new Intl.PluralRules(language, { type });
    // Up to 100 (chosen): beyond, some languages have a form for millions, which i18next writes as `other` when missing.
    return new Set(Array.from({ length: 101 }, (_, count) => rules.select(count)));
}

/**
 * The keys with a plural, without its form: those with `_other` and a second form in a language. `reason_other` alone is
 * an ordinary key, unless no language of the app has a second form.
 */
function pluralKeys(byLanguage: ReadonlyMap<string, Strings>): Set<string> {
    const hasOneForm = [...byLanguage.keys()].every((language) => pluralForms(language).size === 1);
    return new Set(
        [...byLanguage.values()].flatMap((strings) => {
            const forms = [...strings.keys()].filter((key) => PLURAL.test(key)).map((key) => key.replace(PLURAL, ''));
            return forms.filter(
                (key, index) => strings.has(`${key}_other`) && (hasOneForm || forms.indexOf(key) !== index),
            );
        }),
    );
}

/** The key of a string, without the form of its plural, which depends on the language. */
function stem(key: string, plurals: ReadonlySet<string>): string {
    const name = key.replace(PLURAL, '');
    if (plurals.has(name)) return name;
    // i18next takes `rank` for a missing `rank_ordinal_other`.
    return plurals.has(`${key}_ordinal`) ? `${key}_ordinal` : key;
}

/**
 * Finds what is missing from the languages of an app: a file, a string, an empty string, or a value that the text shows
 * in one language and not in another.
 */
export function findMissingTranslations(root: string, folder: string, languages: readonly string[]): Finding[] {
    const findings: Finding[] = [];
    const byLanguage = new Map<string, Strings>();
    for (const language of languages) {
        const file = posix.join(folder, `${language}.json`);
        if (existsSync(posix.join(root, file))) byLanguage.set(language, readStrings(posix.join(root, file)));
        else findings.push({ file, message: `there is no file for the language "${language}"` });
    }
    const source = byLanguage.get('en') ?? byLanguage.values().next().value ?? new Map<string, string>();
    const plurals = pluralKeys(byLanguage);
    const stems = (strings: Strings) => new Set([...strings.keys()].map((key) => stem(key, plurals)));
    const keys = new Set([...byLanguage.values()].flatMap((strings) => [...stems(strings)]));
    /** The values of a plural in the source, in any of its forms: `one` may leave out what `other` shows. */
    const pluralValues = (name: string) =>
        placeholders(...[...source].filter(([key]) => stem(key, plurals) === name).map(([, text]) => text));
    for (const [language, strings] of byLanguage) {
        const file = posix.join(folder, `${language}.json`);
        const translated = stems(strings);
        for (const key of keys) {
            if (!translated.has(key)) findings.push({ file, message: `"${key}" is missing` });
            else if (plurals.has(key)) {
                for (const form of pluralForms(language, key.endsWith('_ordinal') ? 'ordinal' : 'cardinal')) {
                    // i18next takes the key without a form for the forms that are missing.
                    if (!strings.has(`${key}_${form}`) && !strings.has(key.replace(/_ordinal$/, '')))
                        findings.push({ file, message: `"${key}_${form}" is missing, a plural of this language` });
                }
            }
        }
        for (const [key, text] of strings) {
            const original = source.get(key);
            const name = stem(key, plurals);
            const values = placeholders(text);
            if (text.trim() === '') findings.push({ file, message: `"${key}" is empty` });
            else if (
                name !== key
                    ? values.some((value) => value !== 'count' && !pluralValues(name).includes(value))
                    : original && values.join() !== placeholders(original).join()
            ) {
                findings.push({
                    file,
                    message: `"${key}" does not have the same {{values}} as in the other languages`,
                });
            }
        }
    }
    return findings;
}

/**
 * Whether `t()` can find the key: as it is, with the form of a plural or a context after it (`recipient_female`), or, for
 * a key that ends with `*`, with anything after it. Which form a call needs is not checked: it depends on its values.
 */
export function isKnownKey(key: string, known: ReadonlySet<string>): boolean {
    if (known.has(key)) return true;
    const prefix = key.endsWith('*') ? key.slice(0, -1) : `${key}_`;
    return [...known].some((candidate) => candidate.startsWith(prefix));
}
