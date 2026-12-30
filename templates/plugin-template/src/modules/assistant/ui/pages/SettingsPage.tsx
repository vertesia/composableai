import { Heading, LanguageSwitcher, ModeToggle } from '@vertesia/ui/core';
import { useLanguage, useUITranslation } from '@vertesia/ui/i18n';
import { usePageTitle } from '../../../../ui/usePageTitle';

export function SettingsPage() {
    const { t } = useUITranslation();
    // A host with an older @vertesia/ui does not give the languages.
    const { languages }: { languages?: readonly string[] } = useLanguage();
    usePageTitle(t('nav.settings'));

    return (
        <div className="p-6 space-y-6 max-w-xl">
            <Heading level={1}>{t('nav.settings')}</Heading>
            <section className="space-y-3">
                <h2 className="text-base font-semibold">{t('theme.label')}</h2>
                <ModeToggle label={false} />
            </section>
            {languages?.length !== 1 && (
                <section className="space-y-3">
                    <h2 className="text-base font-semibold">{t('language.label')}</h2>
                    <LanguageSwitcher label={false} />
                </section>
            )}
        </div>
    );
}
