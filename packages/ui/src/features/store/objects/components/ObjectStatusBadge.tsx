import { ContentObjectStatus } from '@vertesia/common';
import { Pill } from '@vertesia/ui/core';
import { useUITranslation } from '@vertesia/ui/i18n';
import type { TFunction } from 'i18next';

type BadgeVariant = 'default' | 'info' | 'success' | 'destructive' | 'outline';

/** Colour per status, from the theme's semantics: grey waiting, blue in progress, green usable, red failed. */
const STATUS_VARIANT: Record<ContentObjectStatus, BadgeVariant> = {
    [ContentObjectStatus.created]: 'default',
    [ContentObjectStatus.processing]: 'info',
    [ContentObjectStatus.ready]: 'success',
    [ContentObjectStatus.completed]: 'success',
    [ContentObjectStatus.failed]: 'destructive',
    // Out of the way, not an alert: no fill.
    [ContentObjectStatus.archived]: 'outline',
};

/** An object's status for the reader. A status the list does not know (a newer server) stays as it is. */
export function objectStatusText(status: string, t: TFunction): string {
    return status in STATUS_VARIANT ? t(`store.objectStatus.${status}`) : status;
}

/**
 * An object's status as a pill: a translated label on a light tint of the status colour. A status the
 * list does not know (a newer server) shows as is, in grey.
 */
export function ObjectStatusBadge({ status }: { status?: string }) {
    const { t } = useUITranslation();
    if (!status) return null;
    const known = status in STATUS_VARIANT ? (status as ContentObjectStatus) : undefined;
    return (
        <Pill size="md" variant={known ? STATUS_VARIANT[known] : 'default'}>
            {objectStatusText(status, t)}
        </Pill>
    );
}
