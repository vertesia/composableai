import { Button } from '@vertesia/ui/core';
import { useUITranslation } from '@vertesia/ui/i18n';

export function JSONSwitcher({
    title,
    viewCode,
    setViewCode,
}: {
    title: string;
    viewCode: boolean;
    setViewCode: (value: boolean) => void;
}) {
    const { t } = useUITranslation();
    return (
        <div className="flex items-center gap-1 bg-muted mb-2 p-1 rounded">
            <Button
                variant={viewCode ? 'ghost' : 'primary'}
                size="sm"
                title={t('store.previewProperties')}
                onClick={() => setViewCode(false)}
            >
                {title}
            </Button>
            <Button
                variant={viewCode ? 'primary' : 'ghost'}
                size="sm"
                title={t('store.viewInJsonFormat')}
                onClick={() => setViewCode(true)}
            >
                {t('intakePolicy.tab.json')}
            </Button>
        </div>
    );
}
