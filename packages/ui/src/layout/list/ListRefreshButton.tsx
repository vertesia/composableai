import { Button } from '@vertesia/ui/core';
import { useUITranslation } from '@vertesia/ui/i18n';
import { RefreshCw } from 'lucide-react';

/** Loads the list again, in its toolbar's actions. */
export function ListRefreshButton({ onRefresh }: { onRefresh: () => void }) {
    const { t } = useUITranslation();
    return (
        <Button variant="outline" onClick={onRefresh} title={t('store.refresh')} className="size-9 px-0">
            <RefreshCw />
        </Button>
    );
}
