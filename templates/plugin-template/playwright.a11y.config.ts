import config from './playwright.config';

/** `test:a11y`, apart from the main flow: the same app and sign-in, with the checks of `tests/a11y`. */
export default { ...config, testDir: './tests/a11y' };
