import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { vertesiaBranding } from '../../boot/branding';
import { BrandingContext } from '../BrandedLoadingIndicator';
import { TerminalLogin } from './TerminalLogin';

vi.mock('@vertesia/ui/i18n', async (original) => ({
    ...(await original<typeof import('@vertesia/ui/i18n')>()),
    useUITranslation: () => ({ t: (key: string) => key }),
}));

beforeEach(() => {
    history.replaceState({}, '', '/cli?redirect_uri=http%3A%2F%2Flocalhost%3A49369&code=1716&profile=custom');
    vi.stubGlobal('fetch', vi.fn());
});
afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
});

it('tells an old CLI to upgrade and sends nothing to its loopback server', () => {
    render(
        <BrandingContext.Provider value={vertesiaBranding}>
            <TerminalLogin />
        </BrandingContext.Provider>,
    );

    expect(screen.getByRole('heading', { name: 'login.terminal.upgradeTitle' })).toBeTruthy();
    expect(screen.getByText('npm install -g @vertesia/cli')).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
});
