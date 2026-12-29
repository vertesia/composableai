import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const LIBRARY_KEY = 'abac_perms.collection.content_manager';
const APP_KEY = 'nav.settings';

/** A fresh i18n module that an app registers its own strings on at import, as the plugin template does. */
async function loadWithAppBundles(extra: Record<string, string> = {}, overwrite = false) {
    vi.resetModules();
    const i18n = await import('./index.js');
    const bundles = {
        en: { [APP_KEY]: 'Settings' },
        fr: { [APP_KEY]: 'Paramètres' },
        de: { [APP_KEY]: 'Optionen' },
        pt: { [APP_KEY]: 'Definições' },
        'zh-TW': { [APP_KEY]: '設定' },
    };
    for (const [lng, strings] of Object.entries(bundles)) {
        i18n.i18nInstance.addResourceBundle(lng, i18n.NAMESPACE, { ...strings, ...extra }, true, overwrite);
    }
    function Labels() {
        const { t } = i18n.useUITranslation();
        return <p>{`${t(APP_KEY)} | ${t(LIBRARY_KEY)}`}</p>;
    }
    return { ...i18n, Labels };
}

describe('an app that registers its own strings', () => {
    afterEach(() => {
        cleanup();
        vi.doUnmock('./locales/fr.json');
        vi.restoreAllMocks();
    });

    it('shows both its own and the shared strings in each language that the user selects', async () => {
        const { I18nProvider, Labels } = await loadWithAppBundles();
        const page = (lng: string) => (
            <I18nProvider lng={lng}>
                <Labels />
            </I18nProvider>
        );
        const view = render(page('en'));
        expect(screen.getByText('Settings | Collection Manager')).toBeTruthy();
        view.rerender(page('fr'));
        expect(await screen.findByText('Paramètres | Gestionnaire de collection')).toBeTruthy();
        view.rerender(page('de'));
        await waitFor(() => expect(view.container.textContent).toMatch(/^Optionen \| (?!Collection Manager)/));
        view.rerender(page('en'));
        expect(await screen.findByText('Settings | Collection Manager')).toBeTruthy();
    });

    it('keeps the last language selected while an earlier one is still loading', async () => {
        const french = await import('./locales/fr.json');
        let deliver = () => {};
        const arrival = new Promise<void>((resolve) => {
            deliver = resolve;
        });
        vi.doMock('./locales/fr.json', async () => {
            await arrival;
            return french;
        });
        const { I18nProvider, i18nInstance, Labels } = await loadWithAppBundles();
        const page = (lng: string) => (
            <I18nProvider lng={lng}>
                <Labels />
            </I18nProvider>
        );
        const view = render(page('en'));
        view.rerender(page('fr'));
        view.rerender(page('en'));
        await act(async () => {
            deliver();
            await i18nInstance.loadLanguages('fr');
        });
        expect(i18nInstance.language).toBe('en');
        expect(screen.getByText('Settings | Collection Manager')).toBeTruthy();
    });

    it.each([
        ['pt-BR', 'Definições', 'Gerenciador de coleção'],
        ['zh-TW', '設定', '集合管理員'],
    ])('shows both in %s', async (language, app, shared) => {
        const { i18nInstance } = await loadWithAppBundles();
        await i18nInstance.changeLanguage(language);
        expect([i18nInstance.t(APP_KEY), i18nInstance.t(LIBRARY_KEY)]).toEqual([app, shared]);
    });

    it('follows the region of the browser language', async () => {
        vi.spyOn(navigator, 'language', 'get').mockReturnValue('zh-TW');
        const { I18nProvider, Labels } = await loadWithAppBundles();
        render(
            <I18nProvider>
                <Labels />
            </I18nProvider>,
        );
        expect(await screen.findByText('設定 | 集合管理員')).toBeTruthy();
    });

    it('shows the shared strings when the page opens in that language', async () => {
        const { I18nProvider, Labels } = await loadWithAppBundles();
        render(
            <I18nProvider lng="fr">
                <Labels />
            </I18nProvider>,
        );
        expect(await screen.findByText('Paramètres | Gestionnaire de collection')).toBeTruthy();
    });

    it('shows the shared strings under a scoped override', async () => {
        const { I18nProvider, UITranslationOverrides, Labels } = await loadWithAppBundles();
        const overrides = { [APP_KEY]: 'Réglages' };
        render(
            <I18nProvider lng="fr">
                <UITranslationOverrides overrides={overrides}>
                    <Labels />
                </UITranslationOverrides>
            </I18nProvider>,
        );
        expect(await screen.findByText('Réglages | Gestionnaire de collection')).toBeTruthy();
    });

    it('keeps its own wording of a shared string', async () => {
        const { i18nInstance } = await loadWithAppBundles({ [LIBRARY_KEY]: 'Curator' }, true);
        await i18nInstance.changeLanguage('fr');
        expect(i18nInstance.t(LIBRARY_KEY)).toBe('Curator');
        expect(i18nInstance.t('agent.budgetPause.stop')).not.toBe('Stop task');
    });

    it('keeps its own strings when the shared ones cannot be loaded', async () => {
        vi.doMock('./locales/fr.json', () => {
            throw new Error('chunk not found');
        });
        const { i18nInstance } = await loadWithAppBundles();
        await i18nInstance.changeLanguage('fr');
        expect(i18nInstance.t(APP_KEY)).toBe('Paramètres');
        expect(i18nInstance.t(LIBRARY_KEY)).toBe('Collection Manager');
    });
});
