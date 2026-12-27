/**
 * Markdown math delimiter preprocessor.
 *
 * Disambiguates `$` characters in markdown so that remark-math correctly
 * distinguishes LaTeX math (`$x = \frac{1}{2}$`) from currency (`$2,847,500`).
 *
 * Uses a three-pass priority algorithm over `$` positions:
 *   1. Commit pairs matching LaTeX patterns, unless they read as an amount followed by prose
 *   2. Pair remaining positions; escape currency patterns
 *   3. Escape lone `$` adjacent to committed LaTeX pairs
 *
 * Also normalizes `\$` inside LaTeX spans into a KaTeX-compatible form,
 * since remark-math does not treat `\$` as escaped within math delimiters.
 *
 * No-ops on input without `$`. Skips fenced code blocks and inline code spans.
 */

const FENCED_CODE_BLOCK_REGEX = /(^|\n)(`{3,}|~{3,})[^\n]*\n[\s\S]*?\n\2(?=\n|$)/g; // ```...``` or ~~~...~~~
const INLINE_CODE_REGEX = /`[^`\n]*`/g; // `...`
const ESCAPED_DOLLAR_REGEX = /\\\$/g; // \$ inside LaTeX spans

// LaTeX positive signals
const RE_BACKSLASH_CMD = /\\[^\s]/; // \command or \symbol (\frac, \%, \$, etc.)
const RE_BRACE_GROUP = /[{}]/; // brace groups
const RE_SUB_SUPERSCRIPT = /[_^][\w{]/; // sub/superscript
const RE_SINGLE_LETTER = /^[a-zA-Z]$/; // single letter variable ($r$, $x$, $t$)
const RE_VAR_ASSIGNMENT = /^[a-zA-Z]\s*=/; // variable assignment ($r = 0.235$, $n = 4$)

// LaTeX negative signals
const RE_LEADING_SPACE = /^\s/; // space after opening $
const RE_TRAILING_SPACE = /\s$/; // space before closing $
const RE_TRAILING_OPERATOR = /[+*/-]$/; // ends with bare operator
const RE_ION_NOTATION = /\^[+-]$/; // except ^+ or ^- (ion notation)
// A span that opens on an amount ($10, $49,137,431.65, $500K) and then reads as prose:
// either closed off by punctuation before a word ($10) vs ($20), **$10,710** in lost ... **$),
// or separated by whitespace/newline before a multi-letter word ($19,706.00\nTax (0%): $0.00).
const RE_AMOUNT_THEN_PROSE = /^\d[\d,]*(?:\.\d+)?[kKmMbB]?[)\]*_,;:.!?]*\s+[a-zA-Z]{2,}(?!\w)/;
const RE_LEADING_AMOUNT = /^\d/;
const RE_PARAGRAPH_BREAK = /\n[ \t]*\n/;

/**
 * Returns true if content between `$...$` contains LaTeX structural patterns.
 */
function hasLatexPattern(content: string): boolean {
    return (
        RE_BACKSLASH_CMD.test(content) ||
        RE_BRACE_GROUP.test(content) ||
        RE_SUB_SUPERSCRIPT.test(content) ||
        RE_SINGLE_LETTER.test(content) ||
        RE_VAR_ASSIGNMENT.test(content)
    );
}

/**
 * Returns true if content between `$...$` has structural tells of currency dollar signs.
 */
function hasCurrencyPattern(content: string): boolean {
    if (RE_LEADING_SPACE.test(content)) return true;
    if (RE_TRAILING_SPACE.test(content)) return true;
    if (RE_TRAILING_OPERATOR.test(content) && !RE_ION_NOTATION.test(content)) return true;
    return hasAmountShape(content);
}

/**
 * Returns true if content between `$...$` reads as an amount followed by prose. This outranks LaTeX
 * signals: markdown between two amounts (`[plan_a]`, a link URL, `{estimate}`) can look like math.
 */
function hasAmountShape(content: string): boolean {
    if (RE_AMOUNT_THEN_PROSE.test(content)) return true;
    return RE_LEADING_AMOUNT.test(content) && hasUnbalancedBrackets(content);
}

/**
 * True when `(`/`[` and `)`/`]` do not pair up, as in `10) equals (` between two parenthesized
 * amounts. Openers and closers are counted together so half-open intervals like `[0, 1)` balance.
 */
function hasUnbalancedBrackets(content: string): boolean {
    let depth = 0;
    for (const char of content) {
        if (char === '(' || char === '[') depth++;
        else if (char === ')' || char === ']') depth--;
        if (depth < 0) return true;
    }
    return depth !== 0;
}

/**
 * Find all single-$ positions in text (skipping \$ and $$).
 */
function findSingleDollarPositions(text: string): number[] {
    const positions: number[] = [];
    for (let i = 0; i < text.length; i++) {
        if (text[i] !== '$') continue;
        if (i > 0 && text[i - 1] === '\\') continue; // skip \$
        if (i + 1 < text.length && text[i + 1] === '$') {
            i++;
            continue;
        } // skip $$ (first)
        if (i > 0 && text[i - 1] === '$' && (i < 2 || text[i - 2] !== '\\')) continue; // skip $$ (second)
        positions.push(i);
    }
    return positions;
}

/**
 * Extract content between two $ positions. Returns null if the span is
 * empty or crosses a paragraph break (blank line). Single newlines are
 * soft line breaks inside one Markdown paragraph, so remark-math DOES pair
 * single `$` across them and currency spans across lines must be classified.
 */
function inlineMathContent(text: string, openPos: number, closePos: number): string | null {
    const content = text.slice(openPos + 1, closePos);
    if (content.length === 0 || RE_PARAGRAPH_BREAK.test(content)) return null;
    return content;
}

interface DollarReplacements {
    /** Replaces a currency `$` so remark-math does not pair it */
    currency: string;
    /** Replaces `\$` inside a LaTeX span */
    escapedInLatex: string;
}

const ESCAPING: DollarReplacements = { currency: '\\$', escapedInLatex: '\\text{\\textdollar}' };

/**
 * Classify `$` positions in a text segment, escape currency dollar signs,
 * and normalize `\$` inside LaTeX spans for remark-math compatibility.
 */
function processTextSegment(text: string, replacements: DollarReplacements): string {
    const positions = findSingleDollarPositions(text);
    if (positions.length < 2) return text;

    const committed = new Set<number>(); // position indices that are paired
    const toEscape = new Set<number>(); // character offsets in text to escape

    // Pre-compute content for each adjacent pair (avoids redundant slicing in Pass 1 & 2)
    const adjacentContent: (string | null)[] = new Array(positions.length - 1);
    for (let i = 0; i < positions.length - 1; i++) {
        adjacentContent[i] = inlineMathContent(text, positions[i], positions[i + 1]);
    }

    // Pass 1: commit definitely-LaTeX adjacent pairs and record their char boundaries
    const latexSpans: [number, number][] = [];
    for (let i = 0; i < positions.length - 1; i++) {
        if (committed.has(i)) continue;
        const content = adjacentContent[i];
        if (
            content !== null &&
            !RE_LEADING_SPACE.test(content) &&
            !RE_TRAILING_SPACE.test(content) &&
            hasLatexPattern(content) &&
            !hasAmountShape(content)
        ) {
            committed.add(i);
            committed.add(i + 1);
            latexSpans.push([positions[i], positions[i + 1]]);
        }
    }

    // Pass 2: pair remaining positions left-to-right
    let idx = 0;
    while (idx < positions.length) {
        if (committed.has(idx)) {
            idx++;
            continue;
        }

        // Find next uncommitted position
        let next = idx + 1;
        while (next < positions.length && committed.has(next)) next++;
        if (next >= positions.length) break;

        // If committed positions sit between idx and next, remark-math would
        // pair positions[idx] with the first committed $, breaking LaTeX.
        if (next > idx + 1) {
            toEscape.add(positions[idx]);
            idx++;
            continue;
        }

        // next === idx + 1, so we can reuse the pre-computed content
        const content = adjacentContent[idx];
        if (content === null) {
            // Cross-paragraph pair: remark-math processes per-paragraph, so these
            // can't actually pair. Don't consume either position.
            idx++;
            continue;
        }
        if (hasCurrencyPattern(content)) {
            toEscape.add(positions[idx]);
            toEscape.add(positions[next]);
        }
        committed.add(idx);
        committed.add(next);
        idx = next + 1;
    }

    // Pass 3: escape lone $ adjacent to committed LaTeX pairs
    for (let i = 0; i < positions.length; i++) {
        if (committed.has(i)) continue;
        if (i + 1 < positions.length && committed.has(i + 1)) {
            toEscape.add(positions[i]);
        }
    }

    if (toEscape.size === 0 && latexSpans.length === 0) return text;

    // Build result: escape false-positive $ and replace \$ inside LaTeX spans
    const parts: string[] = [];
    let segStart = 0;
    const escapePositions = Array.from(toEscape).sort((a, b) => a - b);
    let escIdx = 0;
    let spanIdx = 0;

    while (escIdx < escapePositions.length || spanIdx < latexSpans.length) {
        const escPos = escIdx < escapePositions.length ? escapePositions[escIdx] : Infinity;
        const spanOpen = spanIdx < latexSpans.length ? latexSpans[spanIdx][0] : Infinity;

        if (escPos < spanOpen) {
            if (escPos > segStart) parts.push(text.slice(segStart, escPos));
            parts.push(replacements.currency);
            segStart = escPos + 1;
            escIdx++;
        } else {
            const [open, close] = latexSpans[spanIdx];
            if (open > segStart) parts.push(text.slice(segStart, open));
            const spanContent = text.slice(open, close + 1);
            parts.push(spanContent.replace(ESCAPED_DOLLAR_REGEX, replacements.escapedInLatex));
            segStart = close + 1;
            while (escIdx < escapePositions.length && escapePositions[escIdx] <= close) escIdx++;
            spanIdx++;
        }
    }

    if (segStart < text.length) parts.push(text.slice(segStart));
    return parts.join('');
}

/**
 * Process text segments outside inline code spans.
 */
function processSkippingInlineCode(text: string, replacements: DollarReplacements): string {
    const parts: string[] = [];
    let lastIndex = 0;

    for (const match of text.matchAll(INLINE_CODE_REGEX)) {
        parts.push(processTextSegment(text.slice(lastIndex, match.index), replacements));
        parts.push(match[0]);
        lastIndex = match.index + match[0].length;
    }

    parts.push(processTextSegment(text.slice(lastIndex), replacements));
    return parts.join('');
}

/**
 * Disambiguate `$` outside fenced code blocks, applying `replacements` to the `$` signs that must
 * not reach remark-math as delimiters.
 */
function disambiguateDollars(markdown: string, replacements: DollarReplacements): string {
    const parts: string[] = [];
    let lastIndex = 0;

    for (const match of markdown.matchAll(FENCED_CODE_BLOCK_REGEX)) {
        parts.push(processSkippingInlineCode(markdown.slice(lastIndex, match.index), replacements));
        parts.push(match[0]);
        lastIndex = match.index + match[0].length;
    }

    parts.push(processSkippingInlineCode(markdown.slice(lastIndex), replacements));
    return parts.join('');
}

/**
 * Preprocess markdown to disambiguate `$` math delimiters from currency signs.
 *
 * Classification priority: LaTeX (preserve) > currency (escape) > uncertain (preserve).
 * Skips fenced code blocks and inline code spans.
 */
export function preprocessMathDelimiters(markdown: string): string {
    if (!markdown?.includes('$')) {
        return markdown;
    }
    return disambiguateDollars(markdown, ESCAPING);
}

// Mask candidates: currency symbols first (Unicode Sc, so markdown flanking rules treat them like
// `$`), then the private use area. All are a single UTF-16 code unit, like `$`.
const MASK_CANDIDATE_RANGES: [number, number][] = [
    [0x20a0, 0x20c0],
    [0xe000, 0xf8ff],
];

function pickMask(markdown: string): string | undefined {
    for (const [first, last] of MASK_CANDIDATE_RANGES) {
        for (let code = first; code <= last; code++) {
            const candidate = String.fromCharCode(code);
            if (!markdown.includes(candidate)) return candidate;
        }
    }
    return undefined;
}

export interface MaskedMathDelimiters {
    markdown: string;
    /** Stand-in used for disambiguated `$`; undefined when nothing was masked */
    mask?: string;
}

/**
 * Length-preserving variant of `preprocessMathDelimiters`, for when parser offsets must still
 * index into the original markdown. Disambiguated `$` become `mask`, a character absent from the
 * input, instead of `\$`; pass it to `remarkRestoreMaskedDollars` to turn it back after parsing.
 */
export function maskMathDelimiters(markdown: string): MaskedMathDelimiters {
    if (!markdown?.includes('$')) {
        return { markdown };
    }
    const mask = pickMask(markdown);
    if (!mask) {
        return { markdown };
    }
    return { markdown: disambiguateDollars(markdown, { currency: mask, escapedInLatex: `\\${mask}` }), mask };
}
