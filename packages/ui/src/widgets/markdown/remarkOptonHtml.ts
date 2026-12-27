import type { Element, ElementContent, Properties } from 'hast';
import { visit } from 'unist-util-visit';

type MdastNode = {
    type: string;
    value?: unknown;
    children?: MdastNode[];
    data?: Record<string, unknown>;
};

const ALLOWED_TABLE_HTML_TAGS = new Set([
    'table',
    'thead',
    'tbody',
    'tfoot',
    'tr',
    'th',
    'td',
    'caption',
    'colgroup',
    'col',
    'sup',
    'sub',
    'br',
    'b',
    'strong',
    'i',
    'em',
    'u',
    's',
    'del',
    'code',
    'mark',
    'p',
    'ul',
    'ol',
    'li',
    'span',
]);

const VOID_TAGS = new Set(['br', 'col']);

/** Tags whose inner content must be dropped entirely if encountered inside an HTML block. */
const DROP_CONTENT_TAGS = new Set(['script', 'style', 'iframe', 'object', 'embed', 'svg', 'math', 'template']);

/** Safe inline HTML tags paired across sibling mdast nodes (e.g. `Level 2 <sup>(1)</sup>`). */
const ALLOWED_INLINE_PAIR_TAGS = new Set(['sup', 'sub', 'u', 'mark', 'b', 'strong', 'i', 'em', 's', 'del']);

const ALLOWED_SCOPES = new Set(['col', 'row', 'colgroup', 'rowgroup']);
const ALLOWED_ALIGNS = new Set(['left', 'center', 'right', 'justify']);

const NAMED_HTML_ENTITIES: Record<string, string> = {
    amp: '&',
    lt: '<',
    gt: '>',
    quot: '"',
    apos: "'",
    nbsp: '\u00A0',
    mdash: '\u2014',
    ndash: '\u2013',
    hellip: '\u2026',
    times: '\u00D7',
    minus: '\u2212',
    plusmn: '\u00B1',
    deg: '\u00B0',
    copy: '\u00A9',
    reg: '\u00AE',
    trade: '\u2122',
    euro: '\u20AC',
    pound: '\u00A3',
    yen: '\u00A5',
    cent: '\u00A2',
    lsquo: '\u2018',
    rsquo: '\u2019',
    ldquo: '\u201C',
    rdquo: '\u201D',
    bull: '\u2022',
    middot: '\u00B7',
    check: '\u2713',
};

function decodeHtmlEntities(input: string): string {
    if (!input.includes('&')) return input;
    return input.replace(/&(?:#x([0-9a-fA-F]{1,6})|#([0-9]{1,7})|([a-zA-Z]{2,12}));/g, (full, hex, dec, named) => {
        if (hex) {
            const code = Number.parseInt(hex, 16);
            if (code >= 0x20 && code <= 0x10ffff && (code < 0xd800 || code > 0xdfff)) {
                return String.fromCodePoint(code);
            }
            return full;
        }
        if (dec) {
            const code = Number.parseInt(dec, 10);
            if (code >= 0x20 && code <= 0x10ffff && (code < 0xd800 || code > 0xdfff)) {
                return String.fromCodePoint(code);
            }
            return full;
        }
        if (named) {
            const lower = named.toLowerCase();
            if (Object.hasOwn(NAMED_HTML_ENTITIES, lower)) {
                return NAMED_HTML_ENTITIES[lower];
            }
        }
        return full;
    });
}

/**
 * Unescape Markdown punctuation escapes that OCR/Opton emits inside HTML table cells
 * (for example `<td>\$ 28,359</td>` or `<td>100\%</td>`).
 */
function normalizeHtmlCellText(raw: string): string {
    const decoded = decodeHtmlEntities(raw);
    return decoded.replace(/\\([$%_*#|])/g, '$1');
}

function parsePositiveSpan(raw: string): number | undefined {
    if (!/^[0-9]{1,3}$/.test(raw)) return undefined;
    const parsed = Number.parseInt(raw, 10);
    if (parsed < 1 || parsed > 100) return undefined;
    return parsed;
}

/** Parse attributes from a raw tag header using a linear scanner (no backtracking regexes). */
function parseSafeAttributes(tagName: string, rawAttrs: string): Properties {
    const props: Properties = {};
    let i = 0;
    const len = rawAttrs.length;

    while (i < len) {
        while (i < len && rawAttrs.charCodeAt(i) <= 32) i += 1;
        if (i >= len) break;

        const nameStart = i;
        while (i < len) {
            const ch = rawAttrs.charCodeAt(i);
            if (ch <= 32 || ch === 61 /* '=' */ || ch === 47 /* '/' */ || ch === 62 /* '>' */) break;
            i += 1;
        }
        const attrName = rawAttrs.slice(nameStart, i).toLowerCase();
        if (!attrName) {
            i += 1;
            continue;
        }

        while (i < len && rawAttrs.charCodeAt(i) <= 32) i += 1;
        let attrValue = '';
        if (i < len && rawAttrs.charCodeAt(i) === 61 /* '=' */) {
            i += 1;
            while (i < len && rawAttrs.charCodeAt(i) <= 32) i += 1;
            if (i < len && (rawAttrs[i] === '"' || rawAttrs[i] === "'")) {
                const quote = rawAttrs[i];
                i += 1;
                const valStart = i;
                while (i < len && rawAttrs[i] !== quote) i += 1;
                attrValue = rawAttrs.slice(valStart, i);
                if (i < len && rawAttrs[i] === quote) i += 1;
            } else {
                const valStart = i;
                while (i < len && rawAttrs.charCodeAt(i) > 32 && rawAttrs[i] !== '/' && rawAttrs[i] !== '>') i += 1;
                attrValue = rawAttrs.slice(valStart, i);
            }
        }

        const trimmedVal = decodeHtmlEntities(attrValue).trim();
        if ((tagName === 'td' || tagName === 'th') && attrName === 'colspan') {
            const span = parsePositiveSpan(trimmedVal);
            if (span !== undefined && span > 1) props.colSpan = span;
        } else if ((tagName === 'td' || tagName === 'th') && attrName === 'rowspan') {
            const span = parsePositiveSpan(trimmedVal);
            if (span !== undefined && span > 1) props.rowSpan = span;
        } else if ((tagName === 'col' || tagName === 'colgroup') && attrName === 'span') {
            const span = parsePositiveSpan(trimmedVal);
            if (span !== undefined && span > 1) props.span = span;
        } else if (tagName === 'th' && attrName === 'scope') {
            const lower = trimmedVal.toLowerCase();
            if (ALLOWED_SCOPES.has(lower)) props.scope = lower;
        } else if (
            (tagName === 'td' || tagName === 'th' || tagName === 'tr' || tagName === 'col') &&
            attrName === 'align'
        ) {
            const lower = trimmedVal.toLowerCase();
            if (ALLOWED_ALIGNS.has(lower)) {
                props.className = [`md-align-${lower}`];
                props['data-align'] = lower;
            }
        }
    }

    return props;
}

function findTagClose(html: string, start: number): number {
    let quote: string | null = null;
    for (let i = start; i < html.length; i += 1) {
        const ch = html[i];
        if (quote) {
            if (ch === quote) quote = null;
        } else if (ch === '"' || ch === "'") {
            quote = ch;
        } else if (ch === '>') {
            return i;
        }
    }
    return -1;
}

function autoCloseBeforeOpen(stack: Element[], incomingTag: string): void {
    const top = () => stack[stack.length - 1];
    if (incomingTag === 'td' || incomingTag === 'th') {
        while (stack.length > 1 && (top().tagName === 'td' || top().tagName === 'th' || top().tagName === 'p')) {
            stack.pop();
        }
    } else if (incomingTag === 'tr') {
        while (
            stack.length > 1 &&
            (top().tagName === 'td' || top().tagName === 'th' || top().tagName === 'tr' || top().tagName === 'p')
        ) {
            stack.pop();
        }
    } else if (incomingTag === 'thead' || incomingTag === 'tbody' || incomingTag === 'tfoot') {
        while (
            stack.length > 1 &&
            (top().tagName === 'td' ||
                top().tagName === 'th' ||
                top().tagName === 'tr' ||
                top().tagName === 'thead' ||
                top().tagName === 'tbody' ||
                top().tagName === 'tfoot' ||
                top().tagName === 'colgroup')
        ) {
            stack.pop();
        }
    } else if (incomingTag === 'li') {
        while (stack.length > 1 && top().tagName === 'li') {
            stack.pop();
        }
    }
}

/**
 * Safely parse an HTML table block emitted by Opton/OCR into a HAST `<table>` element using a strict
 * tag and attribute allowlist. Returns `null` if the input does not contain a valid `<table>` root.
 */
export function parseSafeHtmlTable(html: string): Element | null {
    const trimmed = html.trim();
    if (!/^<table(?:\s|>)/i.test(trimmed)) return null;

    const rootChildren: ElementContent[] = [];
    const stack: Element[] = [];
    let dropDepth = 0;
    let dropTag: string | null = null;
    let pos = 0;
    const len = trimmed.length;

    const appendNode = (node: ElementContent) => {
        if (stack.length > 0) {
            stack[stack.length - 1].children.push(node);
        } else {
            rootChildren.push(node);
        }
    };

    while (pos < len) {
        const lt = trimmed.indexOf('<', pos);
        if (lt === -1) {
            if (dropDepth === 0) {
                const text = normalizeHtmlCellText(trimmed.slice(pos));
                if (text) appendNode({ type: 'text', value: text });
            }
            break;
        }

        if (lt > pos && dropDepth === 0) {
            const text = normalizeHtmlCellText(trimmed.slice(pos, lt));
            if (text) appendNode({ type: 'text', value: text });
        }

        // Skip HTML comments
        if (trimmed.startsWith('<!--', lt)) {
            const commentEnd = trimmed.indexOf('-->', lt + 4);
            pos = commentEnd === -1 ? len : commentEnd + 3;
            continue;
        }

        const gt = findTagClose(trimmed, lt + 1);
        if (gt === -1) {
            if (dropDepth === 0) {
                const text = normalizeHtmlCellText(trimmed.slice(lt));
                if (text) appendNode({ type: 'text', value: text });
            }
            break;
        }

        const rawInside = trimmed.slice(lt + 1, gt).trim();
        pos = gt + 1;
        if (!rawInside) continue;

        const isClosing = rawInside.startsWith('/');
        const isSelfClosing = !isClosing && rawInside.endsWith('/');
        const body = isClosing ? rawInside.slice(1).trim() : isSelfClosing ? rawInside.slice(0, -1).trim() : rawInside;

        let nameEnd = 0;
        while (nameEnd < body.length && body.charCodeAt(nameEnd) > 32) nameEnd += 1;
        const tagName = body.slice(0, nameEnd).toLowerCase();
        const rawAttrs = body.slice(nameEnd);

        if (!/^[a-z][a-z0-9-]*$/.test(tagName)) continue;

        if (dropDepth > 0) {
            if (isClosing && tagName === dropTag) {
                dropDepth -= 1;
                if (dropDepth === 0) dropTag = null;
            } else if (!isClosing && !isSelfClosing && tagName === dropTag) {
                dropDepth += 1;
            }
            continue;
        }

        if (!isClosing && DROP_CONTENT_TAGS.has(tagName)) {
            if (!isSelfClosing) {
                dropDepth = 1;
                dropTag = tagName;
            }
            continue;
        }

        if (!ALLOWED_TABLE_HTML_TAGS.has(tagName)) {
            continue;
        }

        if (isClosing) {
            // Pop up to the matching tag (never popping past the root <table> unless closing <table> itself).
            for (let idx = stack.length - 1; idx >= 0; idx -= 1) {
                if (stack[idx].tagName === tagName) {
                    stack.length = idx;
                    break;
                }
            }
            continue;
        }

        autoCloseBeforeOpen(stack, tagName);
        const element: Element = {
            type: 'element',
            tagName,
            properties: parseSafeAttributes(tagName, rawAttrs),
            children: [],
        };
        appendNode(element);
        if (!isSelfClosing && !VOID_TAGS.has(tagName)) {
            stack.push(element);
        }
    }

    const table = rootChildren.find((node): node is Element => node.type === 'element' && node.tagName === 'table');
    if (!table) return null;

    // Strip whitespace-only text nodes directly inside table/thead/tbody/tfoot/tr so React never warns
    // about whitespace text nodes as children of <table>/<tr>, and group bare <tr> rows into <thead>/<tbody>.
    pruneTableStructuralWhitespace(table);
    wrapBareTableRows(table);
    return table;
}

const TABLE_STRUCTURE_TAGS = new Set(['table', 'thead', 'tbody', 'tfoot', 'tr', 'colgroup']);

function isHeaderOnlyRow(row: Element): boolean {
    if (row.tagName !== 'tr') return false;
    const cells = row.children.filter(
        (c): c is Element => c.type === 'element' && (c.tagName === 'th' || c.tagName === 'td'),
    );
    return cells.length > 0 && cells.every((c) => c.tagName === 'th');
}

/**
 * HTML requires `<tr>` inside `<thead>`, `<tbody>`, or `<tfoot>` (React warns if `<tr>` is a direct
 * child of `<table>`). Opton/OCR emits `<table><tr>...</tr></table>`, so group leading header-only
 * rows into `<thead>` and remaining bare rows into `<tbody>`.
 */
function wrapBareTableRows(table: Element): void {
    const hasBareTr = table.children.some((child) => child.type === 'element' && child.tagName === 'tr');
    if (!hasBareTr) return;

    const hasExplicitThead = table.children.some((child) => child.type === 'element' && child.tagName === 'thead');
    const nextChildren: ElementContent[] = [];
    let pendingRows: Element[] = [];
    let consumedHeader = hasExplicitThead;

    const flushPending = () => {
        if (pendingRows.length === 0) return;
        if (!consumedHeader) {
            const headerRows: Element[] = [];
            while (pendingRows.length > 0 && isHeaderOnlyRow(pendingRows[0])) {
                headerRows.push(pendingRows.shift() as Element);
            }
            if (headerRows.length > 0) {
                nextChildren.push({ type: 'element', tagName: 'thead', properties: {}, children: headerRows });
                consumedHeader = true;
            }
        }
        if (pendingRows.length > 0) {
            nextChildren.push({ type: 'element', tagName: 'tbody', properties: {}, children: pendingRows });
            consumedHeader = true;
        }
        pendingRows = [];
    };

    for (const child of table.children) {
        if (child.type === 'element' && child.tagName === 'tr') {
            pendingRows.push(child);
        } else {
            flushPending();
            nextChildren.push(child);
        }
    }
    flushPending();
    table.children = nextChildren;
}

function pruneTableStructuralWhitespace(el: Element): void {
    if (TABLE_STRUCTURE_TAGS.has(el.tagName)) {
        el.children = el.children.filter((child) => !(child.type === 'text' && child.value.trim() === ''));
    }
    for (const child of el.children) {
        if (child.type === 'element') {
            pruneTableStructuralWhitespace(child);
        }
    }
}

function matchSimpleOpenTag(raw: string): string | null {
    const m = /^<([a-z]+)\s*>$/i.exec(raw.trim());
    if (!m) return null;
    const tag = m[1].toLowerCase();
    return ALLOWED_INLINE_PAIR_TAGS.has(tag) ? tag : null;
}

function matchSimpleCloseTag(raw: string): string | null {
    const m = /^<\/([a-z]+)\s*>$/i.exec(raw.trim());
    if (!m) return null;
    const tag = m[1].toLowerCase();
    return ALLOWED_INLINE_PAIR_TAGS.has(tag) ? tag : null;
}

function isBrTag(raw: string): boolean {
    return /^<br\s*\/?>$/i.test(raw.trim());
}

/** Convert `<br>` and paired allowlisted inline HTML (`<sup>`, `<sub>`, `<u>`, etc.) inside a phrasing container. */
function transformInlineHtmlChildren(children: MdastNode[]): MdastNode[] {
    const out: MdastNode[] = [];
    let i = 0;

    while (i < children.length) {
        const node = children[i];
        if (node.type === 'html' && typeof node.value === 'string') {
            if (isBrTag(node.value)) {
                out.push({
                    type: 'optonHtmlBreak',
                    data: { hName: 'br', hProperties: {}, hChildren: [] },
                });
                i += 1;
                continue;
            }

            const openTag = matchSimpleOpenTag(node.value);
            if (openTag) {
                let closeIdx = -1;
                let depth = 1;
                for (let j = i + 1; j < children.length; j += 1) {
                    const candidate = children[j];
                    if (candidate.type === 'html' && typeof candidate.value === 'string') {
                        if (matchSimpleOpenTag(candidate.value) === openTag) {
                            depth += 1;
                        } else if (matchSimpleCloseTag(candidate.value) === openTag) {
                            depth -= 1;
                            if (depth === 0) {
                                closeIdx = j;
                                break;
                            }
                        }
                    }
                }
                if (closeIdx !== -1) {
                    const inner = transformInlineHtmlChildren(children.slice(i + 1, closeIdx));
                    out.push({
                        type: 'optonHtmlInline',
                        children: inner,
                        data: { hName: openTag, hProperties: {} },
                    });
                    i = closeIdx + 1;
                    continue;
                }
            }
        }

        if (Array.isArray(node.children) && node.children.length > 0) {
            node.children = transformInlineHtmlChildren(node.children);
        }
        out.push(node);
        i += 1;
    }

    return out;
}

/**
 * Remark plugin that safely renders Opton/OCR HTML tables (`<table>` with `colspan`/`rowspan`/`align`/`scope`,
 * `<sup>`/`<sub>`/`<br>` inside cells, and unescaped `\$` currency) and allowlisted inline HTML tags
 * (`<sup>`, `<sub>`, `<br>`, `<u>`, `<mark>`, `<b>`, `<i>`, `<em>`, `<strong>`, `<s>`, `<del>`)
 * into HAST nodes without enabling `rehype-raw`.
 */
export function remarkOptonHtml() {
    return (tree: MdastNode) => {
        // 1. Convert block HTML <table> nodes (including tables split by blank lines across adjacent html nodes).
        visit(tree, (node: MdastNode) => {
            if (!Array.isArray(node.children) || node.children.length === 0) return;

            for (let i = 0; i < node.children.length; i += 1) {
                const child = node.children[i];
                if (child.type !== 'html' || typeof child.value !== 'string') continue;
                const trimmed = child.value.trim();
                if (!/^<table(?:\s|>)/i.test(trimmed)) continue;

                let combinedHtml = child.value;
                let endIndex = i;
                if (!/<\/table\s*>/i.test(combinedHtml)) {
                    for (let j = i + 1; j < node.children.length; j += 1) {
                        const next = node.children[j];
                        if (next.type === 'html' && typeof next.value === 'string') {
                            combinedHtml += `\n${next.value}`;
                            endIndex = j;
                            if (/<\/table\s*>/i.test(next.value)) break;
                        } else {
                            break;
                        }
                    }
                }

                const parsedTable = parseSafeHtmlTable(combinedHtml);
                if (parsedTable) {
                    node.children.splice(i, endIndex - i + 1, {
                        type: 'optonHtmlTable',
                        data: {
                            hName: parsedTable.tagName,
                            hProperties: parsedTable.properties,
                            hChildren: parsedTable.children,
                        },
                    });
                }
            }
        });

        // 2. Convert allowlisted inline HTML tags (`<br>`, paired `<sup>`/`<sub>`/`<u>`/etc.) in phrasing containers.
        visit(tree, (node: MdastNode) => {
            if (
                Array.isArray(node.children) &&
                node.children.length > 0 &&
                (node.type === 'paragraph' ||
                    node.type === 'heading' ||
                    node.type === 'tableCell' ||
                    node.type === 'emphasis' ||
                    node.type === 'strong' ||
                    node.type === 'delete' ||
                    node.type === 'link')
            ) {
                node.children = transformInlineHtmlChildren(node.children);
            }
        });
    };
}
