import { LANGUAGE_STORAGE_KEY } from '../../i18n/rtl.js';

/**
 * Asks the sign-in page for the language that the user chose in the app, with the `ui_locales` of OpenID Connect. A page
 * without a choice asks for nothing: the sign-in page then follows the browser, as the app does. A sign-in page that was
 * asked for a language itself passes it on to the identity provider.
 */
export function setUiLocales(url: URL): void {
    const language =
        new URLSearchParams(window.location.search).get('ui_locales') ??
        window.localStorage?.getItem(LANGUAGE_STORAGE_KEY);
    if (language) url.searchParams.set('ui_locales', language);
}
