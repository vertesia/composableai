import { i18nInstance, NAMESPACE, withRegion } from '@vertesia/ui/i18n';

const UNITS = ['bytes', 'kilobytes', 'megabytes', 'gigabytes', 'terabytes'];

/** A file's size in the largest unit that fits it, with two decimals at most (`minimumFractionDigits` at least). */
export function formatFileSize(bytes: number, minimumFractionDigits = 0): string {
    const t = i18nInstance.getFixedT(null, NAMESPACE);
    if (bytes === 0) return t('store.fileSize.bytes', { size: 0, count: 0 });

    const unit = Math.floor(Math.log(bytes) / Math.log(1024));
    const size = new Intl.NumberFormat(withRegion(i18nInstance.language), {
        minimumFractionDigits,
        maximumFractionDigits: 2,
        useGrouping: false,
    }).format(bytes / 1024 ** unit);
    return t(`store.fileSize.${UNITS[unit]}`, { size, count: bytes });
}
