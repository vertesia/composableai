// @vitest-environment jsdom

import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MarkdownRenderer } from './MarkdownRenderer.js';

beforeEach(() => {
    // React logs every error a boundary catches.
    vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
});

// Deep enough to overflow inside the parser itself, before any plugin could measure the tree.
const TOO_DEEP = `${'>'.repeat(20_000)} deep`;

// What Firefox throws for a regular expression it cannot run.
const internalError = Object.assign(new Error('regular expression too complex'), { name: 'InternalError' });

describe('markdown nested too deeply to render', () => {
    it('shows the source instead of throwing', () => {
        const { container } = render(<MarkdownRenderer className="custom">{TOO_DEEP}</MarkdownRenderer>);
        expect(container.querySelector('.md-content.custom')?.textContent).toBe(TOO_DEEP);
    });

    it('keeps showing the source as more text streams in, and renders markdown for other text', () => {
        // A streaming message ends with a cursor character.
        const { container, rerender } = render(<MarkdownRenderer>{`${TOO_DEEP}│`}</MarkdownRenderer>);
        vi.mocked(console.error).mockClear();
        rerender(<MarkdownRenderer>{`${TOO_DEEP} and more│`}</MarkdownRenderer>);
        expect(container.textContent).toBe(`${TOO_DEEP} and more│`);
        // The longer text was not parsed, and did not fail, again.
        expect(console.error).not.toHaveBeenCalled();

        rerender(<MarkdownRenderer>{'**fine**'}</MarkdownRenderer>);
        expect(container.querySelector('strong')?.textContent).toBe('fine');
    });

    it.each([
        new Error('broken component'),
        new RangeError('Invalid time value'),
        new SyntaxError('Unexpected token in "recursion"'),
        internalError,
    ])('leaves %s to the boundary of the host', (error) => {
        const components = {
            strong: () => {
                throw error;
            },
        };
        expect(() => render(<MarkdownRenderer components={components}>{'**x**'}</MarkdownRenderer>)).toThrow(
            error.message,
        );
        expect(screen.queryByText('**x**')).toBeNull();
    });
});
