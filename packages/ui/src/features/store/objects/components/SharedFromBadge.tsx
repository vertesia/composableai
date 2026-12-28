import type { ContentObjectItem } from '@vertesia/common';
import { Pill } from '@vertesia/ui/core';
import { useUITranslation } from '@vertesia/ui/i18n';
import { Share2 } from 'lucide-react';
import { useObjectOrigin } from '../ObjectOriginContext';

/**
 * "Shared from <project>" on an object another project shares, in a list that spans several projects.
 * Renders nothing for an object of the list's own project.
 */
export function SharedFromBadge({ object }: { object: ContentObjectItem }) {
    const { t } = useUITranslation();
    const { foreign, projectName } = useObjectOrigin(object);
    if (!foreign) return null;
    return (
        <Pill variant="info" className="max-w-full">
            <Share2 className="size-3 shrink-0" aria-hidden="true" />
            <span className="truncate">
                {projectName ? t('store.sharedFrom', { name: projectName }) : t('store.sharedFromAnotherProject')}
            </span>
        </Pill>
    );
}
