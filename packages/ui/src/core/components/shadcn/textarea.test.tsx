// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { createRef } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Textarea } from './textarea.js';

afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
});

describe('Textarea', () => {
    it('grows with its text, also when the caller has a ref', () => {
        vi.spyOn(HTMLTextAreaElement.prototype, 'scrollHeight', 'get').mockReturnValue(120);
        const ref = createRef<HTMLTextAreaElement>();
        render(<Textarea ref={ref} aria-label="Message" minLines={1} value="long" readOnly />);
        const field = screen.getByRole('textbox', { name: 'Message' });
        expect(ref.current).toBe(field);
        expect(field.style.height).toBe('120px');
        expect(field.getAttribute('rows')).toBe('1');
    });
});
