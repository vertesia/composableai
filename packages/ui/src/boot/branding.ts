import type { SupportedLanguage } from '../i18n/rtl.js';

/** Data-only branding shared by the build-time boot screen and the React shell. */
export interface AppBranding {
    name: string;
    /**
     * The languages the app is translated into, such as `['en', 'fr']`: every supported language by default. The
     * loading screen, the sign-in and the app use one of these, and `LanguageSwitcher` offers no other. A user whose
     * language is not among them gets English, or the first one when English is not.
     */
    languages?: readonly SupportedLanguage[];
    title?: string;
    logo?: { light: string; dark?: string; alt?: string };
    favicon?: string;
    /** Small icon used by the existing loading layouts. */
    loadingIcon?: {
        light: string;
        dark?: string;
        /** CSS animation shorthand for boot and auth loading. Use 'none' for a static logo. */
        animation?: string;
        /** Trusted app-authored @keyframes CSS, shared by boot and React. Use app-specific names. */
        keyframes?: string;
    };
    font?: { family: string; regular: string; bold?: string };
    colors?: { light?: BrandColors; dark?: BrandColors };
    /** App-owned wording. It replaces ours in every language, except where `byLanguage` has its own. */
    copy?: BrandCopy & { byLanguage?: Partial<Record<SupportedLanguage, BrandCopy>> };
    /** File paths in source configuration; trusted HTML/CSS content after build-time resolution. */
    boot?: { html?: string; styles?: string };
}

export interface BrandCopy {
    welcome?: string;
    emailPlaceholder?: string;
    loading?: string;
    slowLoading?: string;
    reload?: string;
    footer?: string;
    /** Optional auth./signup. translation overrides, local to this shell. */
    translations?: Record<string, string>;
}

export interface BrandColors {
    background?: string;
    foreground?: string;
    /** Decorative accents, focus indicators, and spinners; never used as body text. */
    accent?: string;
    button?: string;
    buttonText?: string;
}

export function defineAppBranding(branding: AppBranding): AppBranding {
    return branding;
}

/** The wording of the app in one language. */
/** The translations of one layer of the copy, with its short names for two texts of the sign-in page. */
function signInTexts({ translations, welcome, emailPlaceholder }: Omit<BrandCopy, 'byLanguage'> = {}) {
    return {
        ...translations,
        ...(welcome !== undefined && { 'auth.email.title': welcome }),
        ...(emailPlaceholder !== undefined && { 'auth.email.placeholder': emailPlaceholder }),
    };
}

export function brandCopy(branding: AppBranding, language: string): BrandCopy {
    const { byLanguage, ...copy } = branding.copy ?? {};
    const localized = byLanguage?.[language as SupportedLanguage];
    return { ...copy, ...localized, translations: { ...signInTexts(copy), ...signInTexts(localized) } };
}

export function escapeBrandHtml(value: string): string {
    return value.replace(
        /[&<>"']/g,
        (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char] ?? char,
    );
}

function cssString(value: string): string {
    return JSON.stringify(value).replace(/</g, '\\3c ');
}

function colorDeclarations(colors?: BrandColors): string {
    const variables: Record<keyof BrandColors, string[]> = {
        background: ['--background', '--color-background', '--vb-bg'],
        foreground: ['--foreground', '--color-foreground', '--vb-fg'],
        accent: ['--info', '--info-foreground', '--color-info', '--color-info-foreground'],
        button: ['--primary', '--color-primary', '--vb-primary', '--auth-button'],
        buttonText: ['--primary-foreground', '--color-primary-foreground', '--vb-primary-fg', '--auth-button-text'],
    };
    return Object.entries(colors ?? {})
        .map(([key, value]) => {
            if (!Object.hasOwn(variables, key) || /[;{}<>]/.test(value))
                throw new Error(`Invalid branding color: ${key}`);
            return variables[key as keyof BrandColors].map((name) => `${name}:${value};`).join('');
        })
        .join('');
}

/** Theme tokens only: branding must never replace the shared page layout. */
export function renderBrandStyles(brand: AppBranding, selector = '.vbrand'): string {
    const animation = brand.loadingIcon?.animation;
    const keyframes = brand.loadingIcon?.keyframes ?? '';
    if (animation !== undefined && /[;{}<>]/.test(animation)) throw new Error('Invalid loading icon animation');
    if (/[<>]/.test(keyframes)) throw new Error('Invalid loading icon keyframes');
    const motion =
        animation === undefined
            ? ''
            : `--vertesia-loading-animation:${animation};--vertesia-loading-pulse-animation:none;`;
    const font = brand.font;
    const faces = font
        ? `@font-face { font-family:${cssString(font.family)};src:url(${cssString(font.regular)});font-weight:400;font-display:swap; }
${font.bold ? `@font-face { font-family:${cssString(font.family)};src:url(${cssString(font.bold)});font-weight:700;font-display:swap; }` : ''}`
        : '';
    return `${faces}
${keyframes}
${selector} { ${motion}${colorDeclarations(brand.colors?.light)}${font ? `font-family:${cssString(font.family)};` : ''} }
.dark ${selector},${selector}.vboot-dark { ${colorDeclarations(brand.colors?.dark)} }
`;
}

export function brandedBootOptions(brand: AppBranding): import('./index.js').BootScreenOptions {
    return {
        iconSrc: brand.loadingIcon?.light,
        darkIconSrc: brand.loadingIcon?.dark,
        languages: brand.languages,
        loadingLabel: brand.copy?.loading,
        slowLoadingLabel: brand.copy?.slowLoading,
        reloadLabel: brand.copy?.reload,
        labelsByLanguage: brand.copy?.byLanguage,
        html: brand.boot?.html,
        styles: `${renderBrandStyles(brand, '#loading-indicator')}
${brand.colors?.light?.background ? `:root{--vertesia-boot-background:${brand.colors.light.background}}` : ''}
${brand.colors?.dark?.background ? `:root.dark{--vertesia-boot-background:${brand.colors.dark.background}}` : ''}
${brand.boot?.styles ?? ''}`,
    };
}

/** Platform defaults shared by boot markup and Firebase/OAuth React screens. */
export const vertesiaBranding = {
    name: 'Vertesia',
    // i18n-ok: a name
    logo: { light: '/logo-light.svg', dark: '/logo-dark.svg', alt: 'Vertesia' },
    loadingIcon: { light: '/icon.svg' },
    favicon: '/icon.svg',
} satisfies AppBranding;
