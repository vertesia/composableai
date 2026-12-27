import { describe, expect, it } from 'vitest';
import { splitStreamingMarkdownBlocks } from './streamingMarkdownBlocks';

describe('splitStreamingMarkdownBlocks', () => {
    it('returns a single block when there are no blank-line boundaries', () => {
        expect(splitStreamingMarkdownBlocks('')).toEqual(['']);
        expect(splitStreamingMarkdownBlocks('Hello world')).toEqual(['Hello world']);
        expect(splitStreamingMarkdownBlocks('Line 1\nLine 2')).toEqual(['Line 1\nLine 2']);
    });

    it('splits finalized paragraphs from the active streaming tail', () => {
        expect(splitStreamingMarkdownBlocks('First paragraph.\n\nSecond paragraph.\n\nThird')).toEqual([
            'First paragraph.',
            'Second paragraph.',
            'Third',
        ]);
        expect(splitStreamingMarkdownBlocks('First\r\n\r\nSecond')).toEqual(['First', 'Second']);
    });

    it('keeps a heading attached to its following paragraph and splits before the next section', () => {
        const text = '### Section 1\n\nBody of section 1.\n\n### Section 2\n\nBody of section 2.';
        expect(splitStreamingMarkdownBlocks(text)).toEqual([
            '### Section 1\n\nBody of section 1.',
            '### Section 2\n\nBody of section 2.',
        ]);
    });

    it('trims trailing blank lines outside containers so finalized blocks stay byte-identical when the next block starts', () => {
        const beforeNextStarts = splitStreamingMarkdownBlocks('First paragraph.\n\n');
        const afterNextStarts = splitStreamingMarkdownBlocks('First paragraph.\n\nSecond');
        expect(beforeNextStarts).toEqual(['First paragraph.']);
        expect(afterNextStarts).toEqual(['First paragraph.', 'Second']);
        expect(afterNextStarts[0]).toBe(beforeNextStarts[0]);
    });

    it('never splits inside fenced code blocks (backticks or tildes, closed or open)', () => {
        const closedFence = 'Intro.\n\n```ts\nconst a = 1;\n\nconst b = 2;\n```\n\nOutro.';
        expect(splitStreamingMarkdownBlocks(closedFence)).toEqual([
            'Intro.',
            '```ts\nconst a = 1;\n\nconst b = 2;\n```',
            'Outro.',
        ]);

        const openFence = 'Intro.\n\n~~~python\ndef f():\n\n    return 1\n\n';
        expect(splitStreamingMarkdownBlocks(openFence)).toEqual(['Intro.', '~~~python\ndef f():\n\n    return 1\n\n']);
    });

    it('never splits inside directive containers or display math blocks', () => {
        const directive = 'Before.\n\n:::note\nLine one.\n\nLine two.\n:::\n\nAfter.';
        expect(splitStreamingMarkdownBlocks(directive)).toEqual([
            'Before.',
            ':::note\nLine one.\n\nLine two.\n:::',
            'After.',
        ]);

        const math = 'Before.\n\n$$\nx = 1\n\ny = 2\n$$\n\nAfter.';
        expect(splitStreamingMarkdownBlocks(math)).toEqual(['Before.', '$$\nx = 1\n\ny = 2\n$$', 'After.']);
    });

    it('keeps loose lists, blockquotes, tables, and indented continuations intact', () => {
        const looseList = '1. First item\n\n2. Second item\n\nClosing paragraph.';
        expect(splitStreamingMarkdownBlocks(looseList)).toEqual([
            '1. First item\n\n2. Second item',
            'Closing paragraph.',
        ]);

        const blockquote = '> Quote one\n\n> Quote two\n\nAfter quote.';
        expect(splitStreamingMarkdownBlocks(blockquote)).toEqual(['> Quote one\n\n> Quote two', 'After quote.']);

        const indented = '1. Item\n\n    Indented continuation\n\nAfter list.';
        expect(splitStreamingMarkdownBlocks(indented)).toEqual(['1. Item\n\n    Indented continuation', 'After list.']);
    });

    it('does not split when footnotes or reference-style link definitions are present', () => {
        const withFootnote = 'Claim[^1].\n\nSecond paragraph.\n\n[^1]: Source note.';
        expect(splitStreamingMarkdownBlocks(withFootnote)).toEqual([withFootnote]);

        const withRefLink = 'See [docs][1].\n\nAnother paragraph.\n\n[1]: https://example.com';
        expect(splitStreamingMarkdownBlocks(withRefLink)).toEqual([withRefLink]);
    });
});
