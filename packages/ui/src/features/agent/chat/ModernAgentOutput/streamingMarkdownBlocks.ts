const REFERENCE_DEF_RE = /^[ ]{0,3}\[[^\]]+\]:/m;
const FENCE_OPEN_RE = /^[ ]{0,3}(`{3,}|~{3,})(.*)$/;
const DIRECTIVE_OPEN_RE = /^[ ]{0,3}(:{3,})[A-Za-z]/;
const DIRECTIVE_CLOSE_RE = /^[ ]{0,3}(:{3,})[ \t]*$/;
const DISPLAY_MATH_FENCE_RE = /^[ ]{0,3}\$\$[ \t]*$/;
const ATX_HEADING_RE = /^[ ]{0,3}#{1,6}(?:[ \t]|$)/;
// Lines that may continue an earlier block across a blank line (loose lists, blockquotes,
// tables, definition lists, indented code/continuations, setext underlines, directive closes).
const UNSAFE_SPLIT_NEXT_LINE_RE = /^(?:[ ]{0,3}(?:[-*+>|]|:[ \t]|:{3,}[ \t]*$|\d+[.)]|=+)| {2,}|\t)/;

/**
 * Splits a streaming markdown string into finalized top-level blocks plus the active tail block.
 *
 * Rendering each finalized block in its own memoized `MarkdownRenderer` keeps live streaming
 * O(tail) instead of O(L^2) as the response grows. Splitting is conservative: any construct that
 * can span blank lines (fenced code blocks, `:::` directives, `$$` math blocks, loose lists,
 * blockquotes, tables, definition lists, indented continuations) or cross-block references
 * (footnotes, reference-style link definitions) stays unsplit so rendered output stays faithful.
 */
export function splitStreamingMarkdownBlocks(text: string): string[] {
    if (!text) return [text];
    if (!text.includes('\n\n') && !text.includes('\r\n\r\n')) return [text];
    if (text.includes('[^') || REFERENCE_DEF_RE.test(text)) return [text];

    const lines = text.split(/\r?\n/);
    const blocks: string[] = [];

    let fenceChar: '`' | '~' | null = null;
    let fenceLength = 0;
    let directiveDepth = 0;
    let inDisplayMath = false;

    let blockStart = 0;
    let lastNonBlankIndex = -1;

    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];

        if (fenceChar !== null) {
            const closeMatch = /^[ ]{0,3}(`{3,}|~{3,})[ \t]*$/.exec(line);
            if (closeMatch && closeMatch[1][0] === fenceChar && closeMatch[1].length >= fenceLength) {
                fenceChar = null;
                fenceLength = 0;
            }
            if (line.trim().length > 0) lastNonBlankIndex = i;
            continue;
        }

        if (inDisplayMath) {
            if (DISPLAY_MATH_FENCE_RE.test(line)) {
                inDisplayMath = false;
            }
            if (line.trim().length > 0) lastNonBlankIndex = i;
            continue;
        }

        if (DIRECTIVE_OPEN_RE.test(line)) {
            directiveDepth += 1;
            lastNonBlankIndex = i;
            continue;
        }
        if (directiveDepth > 0 && DIRECTIVE_CLOSE_RE.test(line)) {
            directiveDepth -= 1;
            lastNonBlankIndex = i;
            continue;
        }

        const fenceMatch = FENCE_OPEN_RE.exec(line);
        if (fenceMatch) {
            const marker = fenceMatch[1];
            const info = fenceMatch[2];
            // CommonMark: backtick fence info strings cannot contain backticks.
            if (marker[0] !== '`' || !info.includes('`')) {
                fenceChar = marker[0] as '`' | '~';
                fenceLength = marker.length;
                lastNonBlankIndex = i;
                continue;
            }
        }

        if (DISPLAY_MATH_FENCE_RE.test(line)) {
            inDisplayMath = true;
            lastNonBlankIndex = i;
            continue;
        }

        if (line.trim().length === 0) {
            // Only split outside containers and once we have seen content in the current block.
            if (directiveDepth > 0 || lastNonBlankIndex < blockStart) {
                continue;
            }

            // Skip consecutive blank lines to inspect the first line of the next block.
            let nextNonBlank = i + 1;
            while (nextNonBlank < lines.length && lines[nextNonBlank].trim().length === 0) {
                nextNonBlank += 1;
            }

            // Do not split trailing blank lines with no following content yet.
            if (nextNonBlank >= lines.length) {
                break;
            }

            const prevLine = lines[lastNonBlankIndex];
            const nextLine = lines[nextNonBlank];
            const prevIsHeading = ATX_HEADING_RE.test(prevLine);
            const nextIsUnsafe = UNSAFE_SPLIT_NEXT_LINE_RE.test(nextLine);

            if (!prevIsHeading && !nextIsUnsafe) {
                blocks.push(lines.slice(blockStart, lastNonBlankIndex + 1).join('\n'));
                blockStart = nextNonBlank;
            }

            i = nextNonBlank - 1;
            continue;
        }

        lastNonBlankIndex = i;
    }

    if (blocks.length === 0) {
        if (
            fenceChar === null &&
            !inDisplayMath &&
            directiveDepth === 0 &&
            lastNonBlankIndex >= 0 &&
            lastNonBlankIndex < lines.length - 1
        ) {
            return [lines.slice(0, lastNonBlankIndex + 1).join('\n')];
        }
        return [text];
    }

    const tailEnd =
        fenceChar === null && !inDisplayMath && directiveDepth === 0 && lastNonBlankIndex >= blockStart
            ? lastNonBlankIndex + 1
            : lines.length;
    blocks.push(lines.slice(blockStart, tailEnd).join('\n'));
    return blocks;
}
