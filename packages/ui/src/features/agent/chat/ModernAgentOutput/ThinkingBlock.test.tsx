/** @vitest-environment jsdom */

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { axe } from 'vitest-axe';
import { I18nProvider } from '../../../../i18n/index.js';
import { ThinkingBlock } from './ThinkingBlock.js';

afterEach(cleanup);

const block = (isThinking?: boolean) => (
    <I18nProvider lng="en">
        <ThinkingBlock text="Compare **both** options." isThinking={isThinking} />
    </I18nProvider>
);

describe('ThinkingBlock', () => {
    it('keeps stored reasoning collapsed until it is opened', async () => {
        const { container } = render(block());
        const toggle = screen.getByRole('button', { name: 'Thinking' });
        expect(toggle.getAttribute('aria-expanded')).toBe('false');
        expect(screen.queryByText('both')).toBeNull();

        fireEvent.click(toggle);

        expect(toggle.getAttribute('aria-expanded')).toBe('true');
        expect(screen.getByText('both')).not.toBeNull();
        expect((await axe(container)).violations).toEqual([]);
    });

    it('is open while the model thinks and closes when the answer starts', () => {
        const { rerender } = render(block(true));
        expect(screen.getByRole('button', { name: 'Thinking...' }).getAttribute('aria-expanded')).toBe('true');
        expect(screen.getByText('both')).not.toBeNull();

        rerender(block(false));

        expect(screen.queryByText('both')).toBeNull();
    });

    it('keeps the choice of the user when the answer starts', () => {
        const { rerender } = render(block(true));
        fireEvent.click(screen.getByRole('button'));
        expect(screen.queryByText('both')).toBeNull();
        fireEvent.click(screen.getByRole('button'));

        rerender(block(false));

        expect(screen.getByText('both')).not.toBeNull();
    });
});
