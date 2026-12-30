import { useUITranslation } from '@vertesia/ui/i18n';
import { usePageTitle } from '../../../../ui/usePageTitle';

export function NotFoundPage() {
    const { t } = useUITranslation();
    usePageTitle(t('home.notFound'));

    return <h1 className="p-4 text-destructive">{t('home.notFound')}</h1>;
}
