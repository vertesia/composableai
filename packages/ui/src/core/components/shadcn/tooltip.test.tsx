import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { renderWithProviders } from '../../../__tests__/test-utils.js';
import { VTooltip } from './tooltip';

describe('VTooltip', () => {
    it('names its own button after a string description when it wraps only an icon', () => {
        renderWithProviders(
            <form>
                <VTooltip description="About this page">
                    <svg aria-hidden="true" />
                </VTooltip>
            </form>,
        );
        const button = screen.getByRole('button', { name: 'About this page' });
        // Inside a form, a button without a type would submit it.
        expect(button.getAttribute('type')).toBe('button');
    });

    it('keeps a name the wrapped image already gives', () => {
        renderWithProviders(
            <VTooltip description="A long explanation of what this status means">
                <img src="data:," alt="Status" />
            </VTooltip>,
        );
        const button = screen.getByRole('button', { name: 'Status' });
        expect(button.hasAttribute('aria-label')).toBe(false);
    });

    it('keeps the visible text as the name of its own button', () => {
        renderWithProviders(<VTooltip description="2026-12-06 10:00:00">2 hours ago</VTooltip>);
        const button = screen.getByRole('button', { name: '2 hours ago' });
        expect(button.hasAttribute('aria-label')).toBe(false);
    });

    it('leaves an asChild trigger alone', () => {
        renderWithProviders(
            <VTooltip description="Refresh" asChild>
                <a href="#refresh">Reload</a>
            </VTooltip>,
        );
        const link = screen.getByRole('link', { name: 'Reload' });
        expect(link.hasAttribute('type')).toBe(false);
        expect(link.hasAttribute('aria-label')).toBe(false);
    });
});
