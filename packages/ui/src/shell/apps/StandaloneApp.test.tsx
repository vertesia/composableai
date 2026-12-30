// @vitest-environment jsdom

import { act, cleanup, render } from '@testing-library/react';
import { i18nInstance } from '@vertesia/ui/i18n';
import { afterEach, describe, expect, it, vi } from 'vitest';

const session = { authToken: { apps: [] }, project: { name: 'Demo' }, accounts: [], client: { apps: {} } };

vi.mock('@vertesia/ui/session', () => ({ useUserSession: () => session, rememberScopeSelection: vi.fn() }));
vi.mock('@vertesia/ui/core', () => ({
    Center: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
    SelectBox: () => null,
    useFetch: () => ({ data: undefined }),
}));

const { StandaloneApp } = await import('./StandaloneApp');

afterEach(async () => {
    cleanup();
    await act(() => i18nInstance.changeLanguage('en'));
});

describe('StandaloneApp', () => {
    it('names the app and the project in the sentence of each language', async () => {
        const { container } = render(<StandaloneApp name="R&D <app>">content</StandaloneApp>);
        const names = () => Array.from(container.querySelectorAll('span'), (span) => span.textContent);
        expect(container.textContent).toContain(
            "You don't have permission to view the R&D <app> app in project: «Demo».",
        );
        expect(names()).toEqual(['R&D <app>', '«Demo»']);

        await act(() => i18nInstance.changeLanguage('fr'));
        expect(container.textContent).toContain('l’application R&D <app> dans le projet : «Demo».');
        expect(names()).toEqual(['R&D <app>', '«Demo»']);
    });

    it('keeps the code of the instructions shown without an app name', () => {
        const { container } = render(<StandaloneApp name="">content</StandaloneApp>);
        expect(Array.from(container.querySelectorAll('code'), (code) => code.textContent)).toEqual([
            '<StandaloneApp name="your-app-name">',
            'src/main.tsx',
        ]);
    });
});
