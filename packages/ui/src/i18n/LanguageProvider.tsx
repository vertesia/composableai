import { DirectionProvider } from '@radix-ui/react-direction';
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { isRTL, LANGUAGE_STORAGE_KEY, resolveLanguage, SUPPORTED_LANGUAGES, type SupportedLanguage } from './rtl.js';

type LanguageProviderProps = {
    children: React.ReactNode;
    defaultLanguage?: SupportedLanguage;
    /**
     * Pin the language this app renders in, whatever the saved choice or browser language. The
     * user's own language is still tracked, and exposed as `preferredLanguage`.
     */
    language?: SupportedLanguage;
    /**
     * The languages this app is translated into: all of them by default. The app renders in one of these, wherever the
     * user's language comes from, and `LanguageSwitcher` offers no other.
     */
    languages?: readonly SupportedLanguage[];
    storageKey?: string;
};

type LanguageProviderState = {
    /** The language the app renders in. */
    language: SupportedLanguage;
    /** The languages the user can choose from: a single one when it is pinned. */
    languages: readonly SupportedLanguage[];
    /** The user's own language (saved choice, then browser), which the app may not offer. */
    preferredLanguage: SupportedLanguage;
    setLanguage: (language: SupportedLanguage, options?: { persist?: boolean }) => void;
    isRTL: boolean;
};

const initialState: LanguageProviderState = {
    language: 'en',
    languages: SUPPORTED_LANGUAGES,
    preferredLanguage: 'en',
    setLanguage: () => null,
    isRTL: false,
};

const LanguageProviderContext = createContext<LanguageProviderState>(initialState);

export { LanguageProviderContext };

function readInitialLanguage(storageKey: string, defaultLanguage: SupportedLanguage): SupportedLanguage {
    if (typeof window === 'undefined') return defaultLanguage;
    const stored = window.localStorage?.getItem(storageKey);
    if (stored) return resolveLanguage(stored);
    const nav = window.navigator?.language;
    if (nav) return resolveLanguage(nav);
    return defaultLanguage;
}

export function LanguageProvider({
    children,
    defaultLanguage = 'en',
    language: pinnedLanguage,
    languages: configuredLanguages,
    storageKey = LANGUAGE_STORAGE_KEY,
    ...props
}: LanguageProviderProps) {
    const [preferredLanguage, setLanguageState] = useState<SupportedLanguage>(() =>
        readInitialLanguage(storageKey, defaultLanguage),
    );
    const offeredLanguages = configuredLanguages?.length ? configuredLanguages : SUPPORTED_LANGUAGES;
    const language = pinnedLanguage ?? resolveLanguage(preferredLanguage, offeredLanguages);
    const languages = useMemo(
        () => (pinnedLanguage ? [pinnedLanguage] : offeredLanguages),
        [pinnedLanguage, offeredLanguages],
    );

    const rtl = isRTL(language);

    useEffect(() => {
        const root = window.document.documentElement;
        root.lang = language;
        root.dir = rtl ? 'rtl' : 'ltr';
    }, [language, rtl]);

    const setLanguage = useCallback(
        (next: SupportedLanguage, options?: { persist?: boolean }) => {
            if (options?.persist !== false) window.localStorage?.setItem(storageKey, next);
            setLanguageState(next);
        },
        [storageKey],
    );

    const value = useMemo<LanguageProviderState>(
        () => ({
            language,
            languages,
            preferredLanguage,
            isRTL: rtl,
            setLanguage,
        }),
        [language, languages, preferredLanguage, rtl, setLanguage],
    );

    return (
        <LanguageProviderContext.Provider {...props} value={value}>
            <DirectionProvider dir={rtl ? 'rtl' : 'ltr'}>{children}</DirectionProvider>
        </LanguageProviderContext.Provider>
    );
}

export function useLanguage() {
    const context = useContext(LanguageProviderContext);
    if (context === undefined) {
        throw new Error('useLanguage must be used within a LanguageProvider');
    }
    return context;
}
