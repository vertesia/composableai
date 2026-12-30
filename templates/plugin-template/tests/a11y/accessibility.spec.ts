import { readFileSync } from 'node:fs';
import { findAccessibilityProblems } from '@vertesia/ui/checks/playwright';
import branding from '../../src/modules/app/branding';
import { expect, test } from '../e2e/vertesia';

/** The pages are checked in English, or in the first language of an app that is not offered in English. */
const languages = branding.languages ?? [];
const language = languages.length === 0 || languages.includes('en') ? 'en' : languages[0];
const texts = JSON.parse(readFileSync(`src/ui/i18n/locales/${language}.json`, 'utf8')) as Record<string, string>;
test.use({ locale: language });

/**
 * The pages to check: the path from the address of the app, and the main heading, which tells that the right page opened.
 * Add each page of your app, and the main states of a page.
 */
const PAGES = [
    { path: '', heading: branding.title ?? branding.name },
    { path: 'no-such-page', heading: texts['home.notFound'] },
];

for (const { path, heading } of PAGES) {
    test(`/${path} passes the automated checks of WCAG 2.2 AA`, async ({ page }) => {
        const baseURL = process.env.PLAYWRIGHT_BASE_URL;
        if (!baseURL) throw new Error('PLAYWRIGHT_BASE_URL is required');

        const url = new URL(baseURL);
        if (path) url.pathname = `${url.pathname.replace(/\/$/, '')}/${path}`;
        await page.goto(url.href);
        // Wait for the content of the page, not for its loading state.
        await expect(page.getByRole('heading', { name: heading, level: 1, exact: true })).toBeVisible();

        expect(await findAccessibilityProblems(page)).toEqual([]);
    });
}
