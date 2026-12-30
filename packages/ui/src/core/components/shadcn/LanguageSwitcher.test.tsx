import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { LanguageProvider } from '@vertesia/ui/i18n';
import { afterEach, describe, expect, it } from 'vitest';
import { LanguageSwitcher } from './LanguageSwitcher';

afterEach(() => {
    cleanup();
    localStorage.clear();
});

describe('LanguageSwitcher', () => {
    // jsdom has no scrollIntoView, which the list calls on its first option.
    Element.prototype.scrollIntoView ??= () => undefined;

    it('offers the languages of the app', async () => {
        render(
            <LanguageProvider languages={['en', 'fr']}>
                <LanguageSwitcher />
            </LanguageProvider>,
        );
        await userEvent.click(screen.getByRole('button'));
        expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual(['English', 'Français']);
    });

    it('renders nothing when there is no choice', () => {
        const { container } = render(
            <LanguageProvider language="en">
                <LanguageSwitcher />
            </LanguageProvider>,
        );
        expect(container.innerHTML).toBe('');
    });
});
