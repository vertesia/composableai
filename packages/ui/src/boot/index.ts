import {
    isRTL,
    LANGUAGE_STORAGE_KEY,
    resolveLanguage,
    SUPPORTED_LANGUAGES,
    type SupportedLanguage,
} from '../i18n/rtl.js';
import { type BrandCopy, vertesiaBranding } from './branding.js';
import { LOADING_ICON_SIZE, LOADING_INDICATOR_STYLES } from './loading.js';
import { BOOT_TEXT, type BootText } from './text.js';

export interface BootScreenOptions {
    storageKey?: string;
    iconSrc?: string;
    darkIconSrc?: string;
    slowLoadingLabel?: string;
    reloadLabel?: string;
    loadingLabel?: string;
    /** Labels for one language, in place of the ones above. */
    labelsByLanguage?: Partial<Record<SupportedLanguage, Pick<BrandCopy, 'loading' | 'slowLoading' | 'reload'>>>;
    /**
     * Language of the boot copy. `'auto'` (the default) resolves it the way `LanguageProvider` does:
     * the saved choice, then the browser language, then English. Pin a language when the app's
     * React tree pins one, so the boot screen and the app agree.
     */
    language?: SupportedLanguage | 'auto';
    /** The languages of the app, as `LanguageProvider` has them. Every supported language by default. */
    languages?: readonly SupportedLanguage[];
    /** Also set the language and direction of the page, before the app loads. Off by default. */
    setDocumentLanguage?: boolean;
    autoStart?: boolean;
    /** Trusted, app-authored HTML inside the loading container. Never pass user content. */
    html?: string;
    /** Inline CSS appended after the defaults; available before application styles load. */
    styles?: string;
}

export interface BootScreenHtmlPlugin {
    name: string;
    transformIndexHtml: (html: string) => string;
}

const DEFAULT_STORAGE_KEY = 'vite-ui-theme';
const DEFAULT_ICON_SRC = vertesiaBranding.loadingIcon.light;

export const BOOT_SCREEN_STYLES = `
${LOADING_INDICATOR_STYLES}
  .vboot {
    --vb-bg: #ffffff;
    --vb-fg: #0a0a0a;
    --vb-muted: #636363;
    --vb-muted-bg: #f5f5f5;
    --vb-border: #e5e5e5;
    --vb-primary: #0048bd;
    --vb-primary-fg: #ffffff;
    --vb-glow: rgba(50, 49, 189, 0.12);
    font-family: Inter, ui-sans-serif, system-ui, -apple-system, 'Segoe UI', sans-serif;
    color: var(--vb-fg);
  }
  .vboot.vboot-dark {
    --vb-bg: #0a0a0a;
    --vb-fg: #fafafa;
    --vb-muted: #a1a1a1;
    --vb-muted-bg: #262626;
    --vb-border: rgba(255, 255, 255, 0.1);
    --vb-primary: #2b69d1;
    --vb-primary-fg: #fafafa;
    --vb-glow: rgba(79, 70, 229, 0.2);
  }
  .vboot-overlay {
    position: absolute !important;
    inset: 0 !important;
    box-sizing: border-box !important;
    width: 100% !important;
    height: 100% !important;
    margin: 0 !important;
    padding: 0 !important;
    display: flex !important;
    flex-direction: column !important;
    align-items: center !important;
    justify-content: center !important;
    gap: 1.5rem !important;
    transform: none !important;
    background: var(--vb-bg) !important;
  }
  #loading-indicator {
    position: fixed !important;
    inset: 0 !important;
    z-index: 2147483647 !important;
    box-sizing: border-box !important;
    width: 100vw !important;
    height: 100vh !important;
    margin: 0 !important;
    padding: 0 !important;
    transform: none !important;
  }
  .vboot-icon-dark { display: none; }
  .vboot-dark .vboot-icon-light { display: none; }
  .vboot-dark .vboot-icon-dark { display: block; }
  .vboot-slow {
    text-align: center;
  }
  .vboot-slow p {
    color: var(--vb-muted);
    font-size: 0.875rem;
    margin: 0 0 0.75rem;
  }
  .vboot-btn {
    display: inline-block;
    padding: 0.5rem 1rem;
    background: var(--vb-primary);
    color: var(--vb-primary-fg);
    border: none;
    border-radius: 0.375rem;
    font: inherit;
    font-size: 0.875rem;
    font-weight: 500;
    cursor: pointer;
  }
  .vboot-btn:hover {
    opacity: 0.9;
  }
`;

function inlineJson(value: unknown): string {
    return JSON.stringify(value).replaceAll('<', '\\u003c');
}

function normalizedOptions(options: BootScreenOptions) {
    return {
        ...options,
        storageKey: options.storageKey ?? DEFAULT_STORAGE_KEY,
        iconSrc: options.iconSrc ?? DEFAULT_ICON_SRC,
        language: options.language ?? 'auto',
        languages: options.languages?.length ? options.languages : SUPPORTED_LANGUAGES,
        autoStart: options.autoStart ?? true,
    };
}

/** An app-supplied label wins: the one for this language, else the one for every language. */
function bootText(options: BootScreenOptions, language: SupportedLanguage): BootText {
    const labels = options.labelsByLanguage?.[language];
    return {
        loading: labels?.loading ?? options.loadingLabel ?? BOOT_TEXT[language].loading,
        slowLoading: labels?.slowLoading ?? options.slowLoadingLabel ?? BOOT_TEXT[language].slowLoading,
        reload: labels?.reload ?? options.reloadLabel ?? BOOT_TEXT[language].reload,
    };
}

/** The copy of every language the runtime may pick: only the pinned one, or those of the app. */
function bootTexts(options: BootScreenOptions): Partial<Record<SupportedLanguage, BootText>> {
    const { language: chosen, languages: offered } = normalizedOptions(options);
    const languages = chosen === 'auto' ? offered : [chosen];
    return Object.fromEntries(languages.map((language) => [language, bootText(options, language)]));
}

/**
 * Default markup shared by Studio and configurable applications. It carries the copy of the pinned
 * language (the fallback one under `'auto'`); `data-boot-text` and `data-boot-alt` let the runtime swap in
 * the language it resolves at page load. Custom `html` may use the same attributes.
 */
export function renderDefaultBootContent(options: BootScreenOptions = {}): string {
    const escapeMarkup = (value: string) =>
        value.replace(
            /[&<>"']/g,
            (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char] ?? char,
        );
    const { iconSrc, language, languages } = normalizedOptions(options);
    const text = bootText(options, language === 'auto' ? resolveLanguage(undefined, languages) : language);
    const icon = (src: string, className = '') =>
        `<img class="vboot-spinner vertesia-loading-icon vertesia-loading-motion ${className}" width="${LOADING_ICON_SIZE}" height="${LOADING_ICON_SIZE}" src="${escapeMarkup(src)}" alt="${escapeMarkup(text.loading)}" data-boot-alt="loading" />`;
    return `<div class="vboot-overlay" role="status" aria-live="polite">${options.darkIconSrc ? icon(iconSrc, 'vboot-icon-light') + icon(options.darkIconSrc, 'vboot-icon-dark') : icon(iconSrc)}
<div id="loading-slow-notice" class="vboot-slow" style="display: none;">
<p data-boot-text="slowLoading">${escapeMarkup(text.slowLoading)}</p>
<div id="loading-slow-reload" style="display: none;"><button type="button" class="vboot-btn" data-boot-reload data-boot-text="reload">${escapeMarkup(text.reload)}</button></div></div></div>`;
}

export function renderBootScreenRuntime(options: BootScreenOptions = {}): string {
    const { storageKey, html, language, languages, setDocumentLanguage } = normalizedOptions(options);
    const defaultHtml = renderDefaultBootContent(options);
    return `(() => {
  const storageKey = ${inlineJson(storageKey)};

  const customHtml = ${html === undefined ? 'undefined' : inlineJson(html)};
  const bootText = ${inlineJson(bootTexts(options))};
  // Mirrors resolveLanguage and LanguageProvider's initial read (i18n/rtl.ts, i18n/LanguageProvider.tsx).
  const hasText = (code) => Object.prototype.hasOwnProperty.call(bootText, code);
  const fallback = ${inlineJson(resolveLanguage(undefined, languages))};
  const resolveLanguage = (raw) => {
    if (!raw) return fallback;
    if (hasText(raw)) return raw;
    const base = String(raw).split('-')[0];
    return hasText(base) ? base : fallback;
  };
  const language = (() => {
    const pinned = ${inlineJson(language)};
    if (pinned !== 'auto') return pinned;
    try {
      const stored = window.localStorage.getItem(${inlineJson(LANGUAGE_STORAGE_KEY)});
      if (stored) return resolveLanguage(stored);
    } catch (_error) {
      // Storage can be unavailable in private or restricted browsing contexts.
    }
    return resolveLanguage(window.navigator && window.navigator.language);
  })();
  const direction = ${inlineJson(SUPPORTED_LANGUAGES.filter((code) => isRTL(code)))}.includes(language) ? 'rtl' : 'ltr';
  if (${inlineJson(setDocumentLanguage ?? false)}) {
    document.documentElement.lang = language;
    document.documentElement.dir = direction;
  }
  const localize = (container) => {
    const text = bootText[language];
    container.querySelectorAll('[data-boot-text]').forEach((node) => {
      const value = text[node.getAttribute('data-boot-text')];
      if (value) node.textContent = value;
    });
    container.querySelectorAll('[data-boot-alt]').forEach((node) => {
      const value = text[node.getAttribute('data-boot-alt')];
      if (value) node.setAttribute('alt', value);
    });
  };
  let slowNoticeTimer;
  let slowReloadTimer;
  const previewTheme = (() => {
    try {
      const value = new URL(window.location.href).searchParams.get('__vertesia_boot_theme');
      return value === 'dark' || value === 'light' ? value : null;
    } catch (_error) {
      return null;
    }
  })();
  const prefersDarkTheme = () => {
    if (previewTheme) return previewTheme === 'dark';
    try {
      const stored = window.localStorage.getItem(storageKey);
      if (stored === 'dark') return true;
      if (stored === 'light') return false;
    } catch (_error) {
      // Storage can be unavailable in private or restricted browsing contexts.
    }
    try {
      return typeof window.matchMedia === 'function' && window.matchMedia('(prefers-color-scheme: dark)').matches;
    } catch (_error) {
      return false;
    }
  };
  const applyTheme = () => {
    const dark = prefersDarkTheme();
    const root = document.documentElement;
    root.classList.remove('light', 'dark');
    root.classList.add(dark ? 'dark' : 'light');
    return dark;
  };
  const paintDocumentBackground = () => {
    const dark = applyTheme();
    const root = document.documentElement;
    const background = window.getComputedStyle(root).getPropertyValue('--vertesia-boot-background').trim()
      || (dark ? '#0a0a0a' : '#ffffff');
    root.style.backgroundColor = background;
    root.style.colorScheme = dark ? 'dark' : 'light';
    if (document.body) document.body.style.backgroundColor = background;
  };
  const restoreDocumentBackground = () => {
    applyTheme();
    const root = document.documentElement;
    root.style.removeProperty('background-color');
    root.style.removeProperty('color-scheme');
    if (document.body) document.body.style.removeProperty('background-color');
  };
  const bootThemeClass = () => prefersDarkTheme() ? 'vboot vboot-dark' : 'vboot';
  const ensureLoadingIndicator = () => {
    if (document.getElementById('loading-indicator') || !document.body) return;
    paintDocumentBackground();
    const loading = document.createElement('div');
    loading.id = 'loading-indicator';
    loading.className = bootThemeClass();
    loading.lang = language;
    loading.dir = direction;
    loading.innerHTML = customHtml ?? ${inlineJson(defaultHtml)};
    localize(loading);
    loading.querySelectorAll('[data-boot-title]').forEach((heading) => {
      if (document.title) heading.textContent = document.title;
    });
    loading.querySelectorAll('[data-boot-reload]').forEach((button) => {
      button.addEventListener('click', () => window.location.reload());
    });
    // Custom landmarks and controls must stay in body to enter the accessibility tree.
    const loadingParent = customHtml === undefined && typeof document.documentElement.appendChild === 'function'
      ? document.documentElement
      : document.body;
    loadingParent.appendChild(loading);
  };
  const hideLoadingIndicator = () => {
    clearTimeout(slowNoticeTimer);
    clearTimeout(slowReloadTimer);
    const loading = document.getElementById('loading-indicator');
    if (loading) loading.style.display = 'none';
  };
  const hasAppRendered = (rootId = 'root') => {
    const root = document.getElementById(rootId);
    return Boolean(root && root.innerHTML && root.innerHTML.trim() !== '');
  };
  const hideLoadingIndicatorOnFirstRender = (rootId = 'root') => {
    if (typeof MutationObserver !== 'function') return;
    const root = document.getElementById(rootId);
    if (!root) return;
    if (hasAppRendered(rootId)) {
      hideLoadingIndicator();
      restoreDocumentBackground();
      return;
    }
    const observer = new MutationObserver(() => {
      if (!hasAppRendered(rootId)) return;
      hideLoadingIndicator();
      restoreDocumentBackground();
      observer.disconnect();
    });
    observer.observe(root, { childList: true });
  };
  // Used by standalone apps. Hosts with their own error handler keep autoStart disabled.
  const scheduleSlowLoadingNotice = () => {
    clearTimeout(slowNoticeTimer);
    clearTimeout(slowReloadTimer);
    if (hasAppRendered()) return;
    slowNoticeTimer = setTimeout(() => {
      const notice = document.getElementById('loading-slow-notice');
      if (notice) notice.style.display = '';
    }, 10000);
    slowReloadTimer = setTimeout(() => {
      const reload = document.getElementById('loading-slow-reload');
      if (reload) reload.style.display = '';
    }, 30000);
  };
  window.__vertesiaBoot = {
    direction,
    language,
    scheduleSlowLoadingNotice,
    applyTheme,
    bootThemeClass,
    ensureLoadingIndicator,
    hasAppRendered,
    hideLoadingIndicator,
    hideLoadingIndicatorOnFirstRender,
    paintDocumentBackground,
    prefersDarkTheme,
    restoreDocumentBackground,
  };
  paintDocumentBackground();
})();`;
}

export function renderBootScreenHead(options: BootScreenOptions = {}): string {
    return `<style id="vertesia-boot-styles">${BOOT_SCREEN_STYLES}\n${options.styles ?? ''}</style>\n<script>${renderBootScreenRuntime(options)}</script>`;
}

export function renderBootScreenInitializer(): string {
    return `<script>window.__vertesiaBoot.ensureLoadingIndicator(); window.__vertesiaBoot.hideLoadingIndicatorOnFirstRender(); window.__vertesiaBoot.scheduleSlowLoadingNotice();</script>`;
}

function isHtmlWhitespace(character: string | undefined): boolean {
    return character === ' ' || character === '\t' || character === '\n' || character === '\r' || character === '\f';
}

function hasAttribute(openingTag: string, attributeName: string): boolean {
    const lowerTag = openingTag.toLowerCase();
    let searchFrom = 0;
    while (searchFrom < lowerTag.length) {
        const attributeIndex = lowerTag.indexOf(attributeName, searchFrom);
        if (attributeIndex === -1) return false;

        const before = lowerTag[attributeIndex - 1];
        let afterIndex = attributeIndex + attributeName.length;
        while (isHtmlWhitespace(lowerTag[afterIndex])) afterIndex += 1;
        if (isHtmlWhitespace(before) && lowerTag[afterIndex] === '=') return true;
        searchFrom = attributeIndex + attributeName.length;
    }
    return false;
}

function findOpeningTagEnd(html: string, tagName: string, attributeName?: string): number | undefined {
    const lowerHtml = html.toLowerCase();
    const tagStart = `<${tagName}`;
    let searchFrom = 0;
    while (searchFrom < lowerHtml.length) {
        const start = lowerHtml.indexOf(tagStart, searchFrom);
        if (start === -1) return undefined;

        const boundary = lowerHtml[start + tagStart.length];
        if (boundary === '>' || isHtmlWhitespace(boundary)) {
            const end = lowerHtml.indexOf('>', start + tagStart.length);
            if (end === -1) return undefined;
            if (!attributeName || hasAttribute(lowerHtml.slice(start, end + 1), attributeName)) return end + 1;
            searchFrom = end + 1;
        } else {
            searchFrom = start + tagStart.length;
        }
    }
    return undefined;
}

function insertAt(html: string, index: number, content: string): string {
    return `${html.slice(0, index)}${content}${html.slice(index)}`;
}

export function injectBootScreenHtml(html: string, options: BootScreenOptions = {}): string {
    const normalized = normalizedOptions(options);
    const head = renderBootScreenHead(normalized);
    const insertionPoint = findOpeningTagEnd(html, 'meta', 'charset') ?? findOpeningTagEnd(html, 'head');
    const withHead = insertionPoint === undefined ? html : insertAt(html, insertionPoint, `\n${head}`);
    if (!normalized.autoStart) return withHead;
    const bodyEnd = withHead.toLowerCase().indexOf('</body>');
    return bodyEnd === -1 ? withHead : insertAt(withHead, bodyEnd, `${renderBootScreenInitializer()}\n`);
}

export function createBootScreenVitePlugin(options: BootScreenOptions = {}): BootScreenHtmlPlugin {
    return {
        name: 'vertesia-boot-screen',
        transformIndexHtml: (html) => injectBootScreenHtml(html, options),
    };
}

export * from './branding.js';
