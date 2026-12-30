import { type Finding, isExempt } from './source.ts';

/** A node of the syntax tree (ESTree with JSX), as Rolldown parses it. */
interface SyntaxNode {
    type: string;
    start: number;
    // biome-ignore lint/suspicious/noExplicitAny: the shape depends on the type of the node
    [key: string]: any;
}

export interface UsedKey {
    key: string;
    line: number;
}

export type ParseSource = (source: string, lang: 'ts' | 'tsx') => unknown;

/** Properties whose text the user reads, or hears from a screen reader. */
const TEXT_PROPERTIES = new Set([
    'alt',
    'aria-description',
    'aria-label',
    'aria-placeholder',
    'aria-roledescription',
    'aria-valuetext',
    'confirmLabel',
    'cancelLabel',
    'description',
    'emptyMessage',
    'helpText',
    'label',
    'placeholder',
    'subtitle',
    'title',
    'tooltip',
]);

/** Attributes that a component shows, such as `buttonLabel` or `message`. */
const TEXT_ATTRIBUTE = /^(?:error|message|text)$|[a-z](?:Label|Message|Placeholder|Text|Title|Tooltip)$/;

/** Properties that hold the key of a text, such as `titleKey`. Not `dataKey` or `accessorKey`, which name a field. */
const TEXT_KEY_PROPERTY =
    /(?:^(?:alt|description|guidance|help|hint|label|message|placeholder|text|title|tooltip)|(?:Alt|Description|Guidance|Help|Hint|Label|Message|Placeholder|Text|Title|Tooltip))Key$/;

/** Elements that show code, which is not translated. */
const CODE_ELEMENTS = new Set(['code', 'kbd', 'pre', 'samp', 'script', 'style']);

const TRANSLATION_KEY = /^[\w-]+(?:\.[\w-]+)+$/;

function hasWords(text: string): boolean {
    const visible = text.replace(/&#?\w+;/g, '').trim();
    return /\p{L}{2}/u.test(visible) && !TRANSLATION_KEY.test(visible) && !/^(?:https?:|mailto:|\/)\S*$/.test(visible);
}

function isNode(value: unknown): value is SyntaxNode {
    return typeof value === 'object' && value !== null && typeof (value as SyntaxNode).type === 'string';
}

function childNodes(node: SyntaxNode): SyntaxNode[] {
    return Object.values(node).flatMap((value) =>
        Array.isArray(value) ? value.filter(isNode) : isNode(value) ? [value] : [],
    );
}

/** The strings an expression can produce: `'a'`, `busy ? 'a' : 'b'`, `name ?? 'a'`, `` `a ${b}` ``. */
function stringNodes(node: SyntaxNode | null | undefined): SyntaxNode[] {
    switch (node?.type) {
        case 'Literal':
            return typeof node.value === 'string' ? [node] : [];
        case 'TemplateLiteral':
            return [node];
        case 'ConditionalExpression':
            return [...stringNodes(node.consequent), ...stringNodes(node.alternate)];
        case 'LogicalExpression':
            return [...(node.operator === '&&' ? [] : stringNodes(node.left)), ...stringNodes(node.right)];
        // The default of a property: `({ title = 'a' })`.
        case 'AssignmentPattern':
            return stringNodes(node.right);
        case 'JSXExpressionContainer':
        case 'ParenthesizedExpression':
        case 'TSAsExpression':
        case 'TSSatisfiesExpression':
            return stringNodes(node.expression);
        default:
            return [];
    }
}

function templateParts(node: SyntaxNode): string[] {
    return node.quasis.map((part: SyntaxNode) => part.value.cooked ?? '');
}

function literals(node: SyntaxNode | null | undefined): { text: string; start: number }[] {
    return stringNodes(node).map((string) => ({
        text: string.type === 'Literal' ? string.value : templateParts(string).join(' '),
        start: string.start,
    }));
}

function propertyName(node: SyntaxNode): string | undefined {
    if (node.type === 'JSXAttribute') {
        return node.name.type === 'JSXNamespacedName' ? undefined : node.name.name;
    }
    if (node.type !== 'Property' || node.computed) return undefined;
    return node.key.type === 'Identifier' ? node.key.name : String(node.key.value);
}

function isTextProperty(node: SyntaxNode): boolean {
    const name = propertyName(node) ?? '';
    const isComponentText = node.type === 'JSXAttribute' || node.value?.type === 'AssignmentPattern';
    return TEXT_PROPERTIES.has(name) || (isComponentText && TEXT_ATTRIBUTE.test(name));
}

function isUntranslatedElement(node: SyntaxNode): boolean {
    const { name, attributes } = node.openingElement;
    return (
        CODE_ELEMENTS.has(name.name) ||
        attributes.some(
            (attribute: SyntaxNode) =>
                attribute.type === 'JSXAttribute' &&
                attribute.name.name === 'translate' &&
                attribute.value?.value === 'no',
        )
    );
}

/**
 * Finds the text of a `.ts` or `.tsx` file that is written in the code, and so stays in one language. Text that is right as it
 * is, such as a name, is marked with `translate="no"` on its element or `// i18n-ok: <reason>` above it.
 */
export function findHardCodedText(file: string, source: string, parse: ParseSource): Finding[] {
    const lines = source.split('\n');
    const found = new Map<number, string>();
    const report = (texts: { text: string; start: number }[]) => {
        for (const { text, start } of texts) {
            if (!hasWords(text)) continue;
            // JSX text starts with the line break and the spaces before it.
            const line = source.slice(0, start + (text.length - text.trimStart().length)).split('\n').length;
            if (!isExempt(lines, line, 'i18n-ok') && !found.has(start)) found.set(start, `${line}:${text.trim()}`);
        }
    };
    const visit = (node: SyntaxNode) => {
        if (node.type === 'JSXElement' && isUntranslatedElement(node)) return;
        // Its content is the text for a missing key.
        if (node.type === 'JSXElement' && node.openingElement.name.name === 'Trans') return;
        if (node.type === 'JSXText') {
            report([{ text: node.value, start: node.start }]);
        } else if (node.type === 'JSXElement' || node.type === 'JSXFragment') {
            for (const child of node.children) {
                if (child.type === 'JSXExpressionContainer') report(literals(child));
            }
        } else if (isTextProperty(node)) {
            const texts = literals(node.value);
            // A value such as `{ title: 'asc' }` in the data of a request is not a text.
            report(node.type === 'Property' ? texts.filter(({ text }) => !/^[a-z][\w-]*$/.test(text)) : texts);
        }
        childNodes(node).forEach(visit);
    };
    const program = parse(source, file.endsWith('.tsx') ? 'tsx' : 'ts');
    if (isNode(program)) visit(program);
    return [...found.values()].map((entry) => {
        const separator = entry.indexOf(':');
        const text = entry.slice(separator + 1).replace(/\s+/g, ' ');
        return {
            file,
            line: Number(entry.slice(0, separator)),
            message: `"${text.length > 60 ? `${text.slice(0, 60)}…` : text}" is not translated: use a key with t()`,
        };
    });
}

/** The translation keys that a file uses. A key built from parts ends with `*`. */
export function findUsedKeys(
    file: string,
    source: string,
    parse: ParseSource,
    known: ReadonlySet<string> = new Set(),
): UsedKey[] {
    // Else `t` may come from a caller, or from another library: only the known groups tell.
    const hasTranslations = /\b(?:useUITranslation|i18nInstance)\b/.test(source) && !/\buseTranslation\b/.test(source);
    const groups = new Set([...known].map((key) => key.split('.')[0]));
    const lines = source.split('\n');
    const keys: UsedKey[] = [];
    const isInKnownGroup = (text: string) => TRANSLATION_KEY.test(text) && groups.has(text.split('.')[0]);
    const add = (node: SyntaxNode | undefined, isKey: (key: string) => boolean) => {
        for (const string of stringNodes(node)) {
            const [start, ...rest] = string.type === 'Literal' ? [string.value] : templateParts(string);
            const line = source.slice(0, string.start).split('\n').length;
            if (isKey(start) && !isExempt(lines, line, 'i18n-ok'))
                keys.push({ key: rest.length > 0 ? `${start}*` : start, line });
        }
    };
    const visit = (node: SyntaxNode) => {
        const property = propertyName(node) ?? '';
        // The label of a route, which the sidebar translates. Only the known groups tell a key from a file name.
        if (TEXT_PROPERTIES.has(property)) add(node.value, isInKnownGroup);
        if (TEXT_KEY_PROPERTY.test(property)) add(node.value, (text) => TRANSLATION_KEY.test(text));
        if (node.type === 'CallExpression') {
            const { callee, arguments: args } = node;
            const isTranslation =
                (callee.type === 'Identifier' && callee.name === 't') ||
                (callee.type === 'MemberExpression' &&
                    callee.property.name === 't' &&
                    /i18n/i.test(callee.object.name ?? ''));
            const hasNamespace = args[1]?.properties?.some(
                (property: SyntaxNode) => propertyName(property) === 'ns' && property.value.name !== 'NAMESPACE',
            );
            // `t('other:key')` names the namespace in the key.
            const isOurs = (text: string) => !text.includes(':') && (hasTranslations || isInKnownGroup(text));
            if (isTranslation && !hasNamespace) add(args[0], isOurs);
        }
        childNodes(node).forEach(visit);
    };
    const program = parse(source, file.endsWith('.tsx') ? 'tsx' : 'ts');
    if (isNode(program)) visit(program);
    return keys;
}
