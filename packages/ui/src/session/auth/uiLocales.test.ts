import { afterEach, describe, expect, it } from 'vitest';
import { LANGUAGE_STORAGE_KEY } from '../../i18n/rtl.js';
import { buildCentralAuthRedirectUrl } from './domainRouting';
import { gatewayLoginUrl } from './gateway';

afterEach(() => {
    localStorage.clear();
    window.history.replaceState(null, '', '/');
});

describe('the language of the sign-in page', () => {
    const urls = () => [
        buildCentralAuthRedirectUrl('https://auth.example', 'https://sts.example', new URL('https://app.example'), 's'),
        new URL(gatewayLoginUrl()),
    ];

    it('is the one the user chose in the app', () => {
        localStorage.setItem(LANGUAGE_STORAGE_KEY, 'zh-TW');
        for (const url of urls()) expect(url.searchParams.get('ui_locales')).toBe('zh-TW');
    });

    it('is the one this page was asked for, when it signs in elsewhere', () => {
        localStorage.setItem(LANGUAGE_STORAGE_KEY, 'de');
        window.history.replaceState(null, '', '/?ui_locales=fr');
        for (const url of urls()) expect(url.searchParams.get('ui_locales')).toBe('fr');
    });

    it('is left to the browser without a choice', () => {
        for (const url of urls()) expect(url.searchParams.has('ui_locales')).toBe(false);
    });
});
