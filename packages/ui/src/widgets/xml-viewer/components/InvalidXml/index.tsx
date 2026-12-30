import { useUITranslation } from '@vertesia/ui/i18n';

export function InvalidXml() {
    const { t } = useUITranslation();
    return <div>{t('widgets.xml.invalid')}</div>;
}
