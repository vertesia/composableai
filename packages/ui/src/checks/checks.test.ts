// @vitest-environment node
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { parseAst } from 'rolldown/parseAst';
import { afterEach, describe, expect, it } from 'vitest';
import { findDirectionalClasses } from './rtl';
import { findHardCodedText, findUsedKeys, type ParseSource } from './text';
import { checkApp, createAppChecksPlugin } from './vite';

const parse: ParseSource = (source, lang) => parseAst(source, { lang });
const lines = (findings: { line?: number }[]) => findings.map(({ line }) => line);

describe('findHardCodedText', () => {
    const texts = (source: string) =>
        findHardCodedText('a.tsx', source, parse).map(({ message }) => message.match(/^"(.*)" is not/)?.[1]);

    it.each([
        ['the text of an element', '<p>Hello</p>', ['Hello']],
        ['an attribute that is read out', '<button aria-label="Close" />', ['Close']],
        ['both sides of a choice', "<p>{busy ? 'Saving' : 'Save'}</p>", ['Saving', 'Save']],
        ['a default', "<Input placeholder={hint ?? 'Your name'} />", ['Your name']],
        [
            'the default of a property',
            "function Page({ title = 'Not found', actionLabel = 'Go back', size = 'Large' }) {}",
            ['Not found', 'Go back'],
        ],
        ['a text with a value', '<p>{`Hello ${name}`}</p>', ['Hello']],
        ['a text of a component', '<DropZone message="Drop files" buttonLabel="Select" />', ['Drop files', 'Select']],
        ['the options of a message', "toast({ title: 'Saved', status: 'success' })", ['Saved']],
    ])('finds %s', (_name, source, expected) => {
        expect(texts(source)).toEqual(expected);
    });

    it.each([
        ['a translated text', "<p title={t('a.b')}>{t('a.c')}</p>"],
        ['a key', "const route = { label: 'nav.home' }"],
        ['a class, an id or a condition', '<p className="flex" id="name">{status === \'open\' && <b />}</p>'],
        ['a value of a request', "const sort = { title: 'asc' }"],
        ['numbers and punctuation', '<p>12 · 3%&nbsp;</p>'],
        ['a link', '<img alt="" title="https://example.com/help" />'],
        ['code', '<code>npm install</code>'],
        ['an element that is not translated', '<b translate="no">Vertesia</b>'],
        ['a marked line', '<p>\n{/* i18n-ok: a name */}\nVertesia</p>'],
    ])('accepts %s', (_name, source) => {
        expect(texts(source)).toEqual([]);
    });

    it('reads the hooks and the functions of a .ts file too', () => {
        const source = "const id = <T>(value: T) => value;\ntoast({ title: 'Saved' });";
        expect(lines(findHardCodedText('a.ts', source, parse))).toEqual([2]);
    });

    it('gives the line of the text itself', () => {
        expect(lines(findHardCodedText('a.tsx', '<p>\n\n    Hello\n</p>', parse))).toEqual([3]);
    });
});

describe('findUsedKeys', () => {
    it('reads whole keys and the start of built ones', () => {
        const source = `import { useUITranslation } from '@vertesia/ui/i18n';
            t('a.b'); t(open ? 'a.open' : 'a.closed'); t(\`status.\${status}\`); t(key); t('x', { ns: 'other' });
            i18nInstance.t('a.ours', { ns: NAMESPACE });`;
        expect(findUsedKeys('a.tsx', source, parse).map(({ key }) => key)).toEqual([
            'a.b',
            'a.open',
            'a.closed',
            'status.*',
            'a.ours',
        ]);
    });

    it('reads the label of a route, which the sidebar translates, but not a file name', () => {
        const source = "const routes = [{ label: 'nav.reports' }, { title: 'report.pdf' }];";
        const known = new Set(['nav.home']);
        expect(findUsedKeys('a.tsx', source, parse, known).map(({ key }) => key)).toEqual(['nav.reports']);
    });

    it('reads each side of a choice, built keys included', () => {
        const source =
            "import { useUITranslation } from '@vertesia/ui/i18n'; t(status ? `status.${status}` : 'status.open'); t(name ?? `kind.${kind}`);";
        expect(findUsedKeys('a.tsx', source, parse).map(({ key }) => key)).toEqual([
            'status.*',
            'status.open',
            'kind.*',
        ]);
    });

    it('reads the key of a text, but not the name of a field', () => {
        const source = `const a = [{ titleKey: 'stor.title', accessorKey: 'store.count', contextKey: 'a.b' }];
            const b = <Line dataKey="store.count" />;
            // i18n-ok: a field
            const c = { label: 'store.count' };`;
        const known = new Set(['store.name']);
        expect(findUsedKeys('a.tsx', source, parse, known)).toEqual([{ key: 'stor.title', line: 1 }]);
    });

    it('reads a .ts file, where <T> is no element', () => {
        const source =
            "import { i18nInstance } from '@vertesia/ui/i18n';\nconst first = <T>(list: T[]) => <T>list[0]; i18nInstance.t('a.b');";
        expect(findUsedKeys('a.ts', source, parse)).toEqual([{ key: 'a.b', line: 2 }]);
    });

    it('reads the t that a caller gives, but not that of another library', () => {
        const source = "const label = (t) => t('status.typo'); t('a.b'); t('other:status.x');";
        const known = new Set(['status.open']);
        const keys = (code: string) => findUsedKeys('a.ts', code, parse, known).map(({ key }) => key);
        expect(keys(source)).toEqual(['status.typo']);
        expect(keys(`import { useLocaleFormat } from '@vertesia/ui/i18n'; ${source}`)).toEqual(['status.typo']);
        const ours = "import { useUITranslation } from '@vertesia/ui/i18n'; t('other:status.x'); t('a.b');";
        expect(keys(ours)).toEqual(['a.b']);
    });
});

describe('findDirectionalClasses', () => {
    it('suggests the class that follows the language', () => {
        const [finding, ...others] = findDirectionalClasses('a.tsx', '<p className="flex hover:-ml-2" />');
        expect(finding.message).toContain('use "hover:-ms-2"');
        expect(others).toEqual([]);
    });

    it.each([
        ['ml-1.5', 'ms-1.5'],
        ['right-1/2', 'end-1/2'],
        ['pl-[3px]', 'ps-[3px]'],
    ])('keeps the size of %s', (name, replacement) => {
        const [finding] = findDirectionalClasses('a.tsx', `<p className="${name} flex" />`);
        expect(finding.message).toBe(`"${name}" does not follow the direction of the language: use "${replacement}"`);
    });

    it.each([
        '<p className="ms-2 slide-in-from-left-2" />',
        '<p className="ltr:left-0 rtl:right-0" />',
        '<p className="absolute left-1/2 -translate-x-1/2" />',
        '// rtl-ok: a chart\n<p className="ml-2" />',
    ])('accepts %s', (source) => {
        expect(findDirectionalClasses('a.tsx', source)).toEqual([]);
    });
});

describe('checks of an app', () => {
    let root = '';
    function app(files: Record<string, string>) {
        root = mkdtempSync(join(tmpdir(), 'app-checks-'));
        for (const [file, content] of Object.entries({ 'package.json': '{}', ...files })) {
            mkdirSync(dirname(join(root, file)), { recursive: true });
            writeFileSync(join(root, file), content);
        }
        return root;
    }
    afterEach(() => rmSync(root, { recursive: true, force: true }));

    const locale = (language: string) => `src/ui/i18n/locales/${language}.json`;
    const page = "import { useUITranslation } from '@vertesia/ui/i18n';\n";
    const messages = (files: Record<string, string>, languages: string[]) =>
        checkApp(app(files), { languages }, parse).map(({ file, message }) => `${file}: ${message}`);

    it('finds what is missing from a language', () => {
        const found = messages(
            {
                [locale('en')]: JSON.stringify({
                    'a.b': 'Hi {{name}}',
                    'a.c': 'C',
                    'a.d': 'D',
                    'a.n_one': '1',
                    'a.n_other': 'n',
                }),
                [locale('fr')]: JSON.stringify({ 'a.b': 'Salut', 'a.c': ' ', 'a.n_other': 'n' }),
            },
            ['en', 'fr', 'de'],
        );
        expect(found).toEqual([
            `${locale('de')}: there is no file for the language "de"`,
            `${locale('fr')}: "a.d" is missing`,
            `${locale('fr')}: "a.n_one" is missing, a plural of this language`,
            `${locale('fr')}: "a.b" does not have the same {{values}} as in the other languages`,
            `${locale('fr')}: "a.c" is empty`,
        ]);
    });

    it('finds a key without a text, and knows the texts of the components', () => {
        const strings = { [locale('en')]: '{"a.b":"B"}', [locale('fr')]: '{"a.b":"B"}' };
        const source = `${page}t('a.b'); t('language.label'); t('a.typo'); t(\`a.\${b}\`); t(\`z.\${b}\`);`;
        expect(messages({ ...strings, 'src/page.tsx': source }, ['en', 'fr'])).toEqual([
            'src/page.tsx: there is no text for the key "a.typo"',
            'src/page.tsx: there is no text for the key "z.*"',
        ]);
    });

    it('finds the text that a hook in a .ts file writes', () => {
        const strings = { [locale('en')]: '{"a.b":"B"}', [locale('fr')]: '{"a.b":"B"}' };
        const hook =
            "import { useToast } from '@vertesia/ui/core';\nconst toast = useToast();\ntoast({ title: 'Saved' });";
        const tool = "export default { name: 'save', title: 'Save a document' };";
        const quoted = hook.replace(/ '(@vertesia[^']*)'/, '"$1"');
        const found = messages(
            { ...strings, 'src/useSave.ts': hook, 'src/useQuoted.ts': quoted, 'src/tools/save.ts': tool },
            ['en', 'fr'],
        );
        const problem = '"Saved" is not translated: use a key with t()';
        expect(found.sort()).toEqual([`src/useQuoted.ts: ${problem}`, `src/useSave.ts: ${problem}`]);
    });

    it('tells a plural from an ordinary key that ends like one', () => {
        const ordinary = JSON.stringify({ 'why.spam': 'Spam', 'why.reason_other': 'Other', 'why.reason_bad': 'Bad' });
        expect(messages({ [locale('en')]: ordinary, [locale('fr')]: ordinary }, ['en', 'fr'])).toEqual([]);
    });

    it('asks for the forms of a rank as each language writes them', () => {
        const rank = (...forms: string[]) =>
            JSON.stringify(Object.fromEntries(forms.map((form) => [`a.rank_ordinal_${form}`, '{{count}}.'])));
        const files = { [locale('en')]: rank('one', 'two', 'few', 'other'), [locale('de')]: rank('other') };
        expect(messages(files, ['en', 'de'])).toEqual([]);
        const withoutForm = { ...files, [locale('de')]: JSON.stringify({ 'a.rank': '{{count}}.' }) };
        expect(messages(withoutForm, ['en', 'de'])).toEqual([]);
    });

    it('accepts the single plural form of languages that have no other', () => {
        const strings = JSON.stringify({ 'a.n_other': '{{count}}' });
        const files = {
            [locale('ja')]: strings,
            [locale('zh')]: strings,
            'src/page.tsx': `${page}t('a.n', { count });`,
        };
        expect(messages(files, ['ja', 'zh'])).toEqual([]);
    });

    it('takes a text without a form for all the forms of a plural', () => {
        const files = {
            [locale('en')]: JSON.stringify({ 'a.n_one': '1', 'a.n_other': 'n' }),
            [locale('ja')]: JSON.stringify({ 'a.n': 'n' }),
        };
        expect(messages(files, ['en', 'ja'])).toEqual([]);
    });

    it('knows the texts of a context', () => {
        const strings = JSON.stringify({ 'a.guest_male': 'Invité', 'a.guest_female': 'Invitée' });
        const source = `${page}t('a.guest', { context });`;
        const files = { [locale('en')]: strings, [locale('fr')]: strings, 'src/page.tsx': source };
        expect(messages(files, ['en', 'fr'])).toEqual([]);
    });

    it('finds a value that a plural does not have, and accepts one that a form leaves out', () => {
        const files = {
            [locale('en')]: JSON.stringify({
                'a.n_one': '{{count}} of {{owner}}',
                'a.n_other': '{{count}} of {{owner}}',
            }),
            [locale('fr')]: JSON.stringify({ 'a.n_one': 'un seul', 'a.n_other': '{{count}} de {{proprio}}' }),
        };
        expect(messages(files, ['en', 'fr'])).toEqual([
            `${locale('fr')}: "a.n_other" does not have the same {{values}} as in the other languages`,
        ]);
    });

    it('accepts a value written with other spaces, and knows only the texts of the languages of the app', () => {
        const strings = {
            [locale('en')]: '{"a.b":"Hi {{name}}"}',
            [locale('fr')]: '{"a.b":"Salut {{ name }}"}',
            [locale('de')]: '{"a.b":"Hallo {{name}}","a.c":"C"}',
        };
        expect(messages({ ...strings, 'src/lib/page.tsx': `${page}t('a.c');` }, ['en', 'fr'])).toEqual([
            'src/lib/page.tsx: there is no text for the key "a.c"',
        ]);
    });

    it('asks nothing of an app in one language', () => {
        expect(messages({ 'src/page.tsx': '<p className="ml-2">Hello</p>' }, ['en'])).toEqual([]);
    });

    it('checks the direction of the layout only for a language that needs it', () => {
        const files = {
            [locale('en')]: '{}',
            [locale('fr')]: '{}',
            [locale('ar')]: '{}',
            'src/page.tsx': '<p className="ml-2" />',
        };
        expect(messages(files, ['en', 'fr'])).toEqual([]);
        rmSync(root, { recursive: true, force: true });
        expect(messages(files, ['en', 'ar'])).toHaveLength(1);
    });

    it('leaves out the widgets of skills, which have no access to the texts of the app', () => {
        const files = { [locale('en')]: '{}', [locale('fr')]: '{}' };
        const widget = 'src/modules/app/resources/skills/pick/pick.tsx';
        const content = '<p title="user.json">Hello</p>';
        expect(messages({ ...files, [widget]: content }, ['en', 'fr'])).toEqual([]);
        rmSync(root, { recursive: true, force: true });
        const other = 'src/modules/app/ui/resources/ResourcePage.tsx';
        expect(messages({ ...files, [other]: '<p>Hello</p>' }, ['en', 'fr'])).toHaveLength(1);
    });

    it('stops a production build, and only that', () => {
        const plugin = createAppChecksPlugin({ languages: ['en', 'fr'] });
        const config = { root: app({ 'src/page.tsx': '<p>Hello</p>' }), command: 'serve' };
        plugin.configResolved(config);
        const fail = (message: string): never => {
            throw new Error(message);
        };
        const start = () => plugin.buildStart.call({ parse: parseAst, error: fail });
        expect(start).not.toThrow();
        plugin.configResolved({ ...config, command: 'build' });
        expect(start).toThrow('src/page.tsx:1 "Hello" is not translated');
    });
});
