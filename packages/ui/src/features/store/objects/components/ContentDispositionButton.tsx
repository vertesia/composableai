import { Button, VTooltip } from '@vertesia/ui/core';
import { useUITranslation } from '@vertesia/ui/i18n';
import { LayoutGrid, TableProperties } from 'lucide-react';
import { useState } from 'react';

const LAST_DISPLAYED_VIEW = 'vertesia.content_store.lastDisplayedView';

interface ContentDispositionButtonProps {
    onUpdate: (value: boolean) => void;
}
export function ContentDispositionButton({ onUpdate }: Readonly<ContentDispositionButtonProps>) {
    const { t } = useUITranslation();
    const [isGridView, setIsGridView] = useState(localStorage.getItem(LAST_DISPLAYED_VIEW) === 'grid');

    const updateView = () => {
        if (isGridView) {
            toggleTableView();
        } else {
            toggleGridView();
        }
    };

    const toggleGridView = () => {
        localStorage.setItem(LAST_DISPLAYED_VIEW, 'grid');
        setIsGridView(true);
        onUpdate(true);
    };

    const toggleTableView = () => {
        localStorage.setItem(LAST_DISPLAYED_VIEW, 'table');
        setIsGridView(false);
        onUpdate(false);
    };

    // The view a click switches to: the button's name and its tooltip.
    const label = isGridView ? t('misc.tableView') : t('misc.thumbnailView');
    return (
        <VTooltip description={label} asChild>
            <Button
                variant="outline"
                onClick={updateView}
                aria-label={label}
                // Icon-only: square, the height of the toolbar's other controls.
                className="size-9 px-0"
            >
                {isGridView ? <TableProperties aria-hidden="true" /> : <LayoutGrid aria-hidden="true" />}
            </Button>
        </VTooltip>
    );
}

ContentDispositionButton.LAST_DISPLAYED_VIEW = LAST_DISPLAYED_VIEW;
