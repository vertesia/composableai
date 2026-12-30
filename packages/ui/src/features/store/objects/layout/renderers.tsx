import { Button, DataTableCell, DataTableDateCell, Identifier } from '@vertesia/ui/core';
import { i18nInstance, NAMESPACE, useLocaleFormat } from '@vertesia/ui/i18n';
import { ExternalLink, Eye } from 'lucide-react';
import type { ComponentProps, ReactNode } from 'react';
import dayjs from '../../../../core/utils/dayjs.js';
import { shortId } from '../../../utils';
import { ContentSourceIcon, externalSourceSystem } from '../components/ContentSourceIcon';
import { formatFileSize } from '../components/fileSize';
import { MatchedLocationsBadges } from '../components/MatchedLocationsBadges';

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null;
}

function getStringProperty(value: unknown, property: string): string | undefined {
    if (!isRecord(value)) return undefined;
    const propertyValue = value[property];
    return typeof propertyValue === 'string' ? propertyValue : undefined;
}

function getObjectId(value: unknown): string {
    if (typeof value === 'string') return value;
    return getStringProperty(value, 'id') || '';
}

/** Long names truncate at this width instead of widening the table past its container. */
const TRUNCATED_CELL_CLASS = 'flex items-center gap-2 min-w-0 max-w-md';

/** Called when a cell renders: the table renders again on a change of language. */
const t = i18nInstance.getFixedT(null, NAMESPACE);

interface RelativeDateCellProps extends ComponentProps<typeof DataTableDateCell> {
    /** Seen from the date: "in 3 hours" for 3 hours ago. */
    toNow?: boolean;
}
function RelativeDateCell({ date, toNow, ...props }: RelativeDateCellProps) {
    const { formatRelativeTime } = useLocaleFormat();
    const time = date === undefined ? undefined : new Date(date).getTime();
    const text = time === undefined ? undefined : formatRelativeTime(toNow ? 2 * Date.now() - time : time);
    return <DataTableDateCell date={date} text={text} {...props} />;
}

function renderableValue(value: unknown): React.ReactNode {
    if (value == null || typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
        return value;
    }
    return String(value);
}

const renderers: Record<
    string,
    (
        params?: URLSearchParams,
        onClick?: (id: string) => void,
    ) => (value: unknown, index: number, actions?: ReactNode, author?: ReactNode) => React.ReactNode
> = {
    string(params?: URLSearchParams, _onClick?: (id: string) => void) {
        const transforms: ((value: string) => string)[] = [];
        if (params) {
            const slice = params.get('slice');
            if (slice) {
                transforms.push((value: string) => value.slice(parseInt(slice, 10)));
            }
            const max_length = params.get('max_length');
            if (max_length) {
                transforms.push((value: string) => value.slice(0, parseInt(max_length, 10)));
            }
            if (params.has('upper')) {
                transforms.push((value: string) => value.toUpperCase());
            }
            if (params.has('lower')) {
                transforms.push((value: string) => value.toLowerCase());
            }
            if (params.has('capitalize')) {
                transforms.push((value: string) => value[0].toUpperCase() + value.substring(1));
            }
            if (params.has('ellipsis')) {
                transforms.push((value: string) => `${value}...`);
            }
        }
        return (value: unknown, index: number, actions?: ReactNode) => {
            let v: string;
            if (value) {
                v = String(value);
                if (transforms.length > 0) {
                    for (const transform of transforms) {
                        v = transform(v);
                    }
                }
            } else {
                v = '';
            }

            return (
                <DataTableCell key={index}>
                    {actions ? (
                        <div className={TRUNCATED_CELL_CLASS}>
                            <span className="truncate" title={value ? String(value) : undefined}>
                                {v}
                            </span>
                            {actions}
                        </div>
                    ) : (
                        v
                    )}
                </DataTableCell>
            );
        };
    },

    fileSize(_params?: URLSearchParams, _onClick?: (id: string) => void) {
        return (value: unknown, index: number) => {
            let fileSize = '';
            if (value) {
                const bytes = Number(value);
                if (!Number.isNaN(bytes)) {
                    fileSize = formatFileSize(bytes, 2);
                } else {
                    fileSize = String(value);
                }
            }
            return <DataTableCell key={index}>{fileSize}</DataTableCell>;
        };
    },

    number(params?: URLSearchParams, _onClick?: (id: string) => void) {
        let currency: string | undefined;
        let decimals: string | undefined;
        if (params) {
            currency = params.get('currency') || undefined;
            decimals = params.get('decimals') || undefined;
        }

        const digits = decimals ? parseInt(decimals, 10) : 2;
        let formatter: Intl.NumberFormat | undefined;
        let formatterLanguage: string | undefined;

        return (value: unknown, index: number) => {
            const numberValue = Number(value);
            if (!formatter || formatterLanguage !== i18nInstance.language) {
                formatterLanguage = i18nInstance.language;
                formatter = new Intl.NumberFormat(formatterLanguage, {
                    style: currency ? 'currency' : 'decimal',
                    currency,
                    maximumFractionDigits: digits,
                });
            }
            const v = formatter.format(Number.isFinite(numberValue) ? numberValue : 0);
            return <DataTableCell key={index}>{v}</DataTableCell>;
        };
    },
    objectId(params?: URLSearchParams, onClick?: (id: string) => void) {
        const transforms: ((value: string) => string)[] = [];
        let hasSlice = false;
        if (params) {
            const slice = params.get('slice');
            if (slice) {
                hasSlice = true;
                transforms.push((value) => value.slice(parseInt(slice, 10)));
            }
        }
        return (value: unknown, index: number, actions?: ReactNode) => {
            const objectId = getObjectId(value);
            const displayValue = transforms.reduce((v, transform) => transform(v), objectId);
            return (
                <DataTableCell key={index}>
                    <div className="flex items-center justify-start gap-2">
                        <Button
                            variant="ghost"
                            title={t('store.previewObject')}
                            onClick={(e) => {
                                e.stopPropagation();
                                onClick?.(objectId);
                            }}
                        >
                            <Eye className="size-4" />
                        </Button>
                        <Identifier>{`${hasSlice ? '~' : ''}${displayValue}`}</Identifier>
                        {actions}
                    </div>
                </DataTableCell>
            );
        };
    },
    objectName(params?: URLSearchParams, _onClick?: (id: string) => void) {
        let title = 'title';
        if (params) {
            title = params.get('title') || 'title';
        }
        return (value: unknown, index: number, actions?: ReactNode) => {
            const properties = isRecord(value) && isRecord(value.properties) ? value.properties : undefined;
            const titleValue = properties?.[title];
            const titleText = renderableValue(titleValue);
            const name = getStringProperty(value, 'name');
            const id = getStringProperty(value, 'id');
            const content = titleText || name || (id ? shortId(id) : '');
            const source = isRecord(value) ? getStringProperty(value.content, 'source') : undefined;
            const hasSourceIcon = !!externalSourceSystem(source);
            const matchedLocations =
                isRecord(value) && Array.isArray(value.matched_locations) ? value.matched_locations : undefined;
            return (
                <DataTableCell key={index}>
                    <div className="flex flex-col gap-1 min-w-0">
                        <div className={TRUNCATED_CELL_CLASS}>
                            {hasSourceIcon && <ContentSourceIcon source={source} />}
                            <span
                                className="truncate"
                                title={
                                    typeof content === 'string' || typeof content === 'number'
                                        ? String(content)
                                        : undefined
                                }
                            >
                                {content}
                            </span>
                            {actions}
                        </div>
                        {matchedLocations && matchedLocations.length > 0 && (
                            <MatchedLocationsBadges locations={matchedLocations} />
                        )}
                    </div>
                </DataTableCell>
            );
        };
    },
    // objectLink - same implementation as objectId but defaults to slice=-7
    objectLink(_params?: URLSearchParams, onClick?: (id: string) => void) {
        const transforms: ((value: string) => string)[] = [];
        const hasSlice = true;
        transforms.push((value) => value.slice(-7));

        return (value: unknown, index: number) => {
            const objectId = getObjectId(value);
            const displayValue = transforms.reduce((v, transform) => transform(v), objectId);
            return (
                <DataTableCell key={index}>
                    <div className="flex max-w-48 items-center justify-between gap-2">
                        <Identifier>{`${hasSlice ? '~' : ''}${displayValue}`}</Identifier>
                        <Button
                            variant="ghost"
                            title={t('store.previewObject')}
                            onClick={(e) => {
                                e.stopPropagation();
                                onClick?.(objectId);
                            }}
                        >
                            <Eye className="size-4" />
                        </Button>
                    </div>
                </DataTableCell>
            );
        };
    },
    typeLink(_params?: URLSearchParams, _onClick?: (id: string) => void) {
        return (value: unknown, index: number, actions?: ReactNode) => {
            const content = getStringProperty(value, 'name') || t('store.notAvailable');
            return (
                <DataTableCell key={index}>
                    {actions ? (
                        <div className="flex items-center gap-2 min-w-0">
                            <span className="truncate">{content}</span>
                            {actions}
                        </div>
                    ) : (
                        content
                    )}
                </DataTableCell>
            );
        };
    },
    revision(_params?: URLSearchParams, _onClick?: (id: string) => void) {
        return (value: unknown, index: number) => {
            const rev = isRecord(value) && isRecord(value.revision) ? value.revision : undefined;
            if (!rev) return <DataTableCell key={index} />;
            const root = getStringProperty(rev, 'root');
            const label = getStringProperty(rev, 'label');
            return (
                <DataTableCell key={index}>
                    <div className="flex flex-col gap-0.5">
                        {root && (
                            <div className="flex items-center gap-1">
                                <span className="text-xs text-muted font-mono">
                                    {t('store.revisionRoot', { id: root.slice(-7) })}
                                </span>
                                <a href={`/store/objects/${root}`} onClick={(e) => e.stopPropagation()}>
                                    <ExternalLink className="size-3 text-muted" />
                                </a>
                            </div>
                        )}
                        {label && <span className="text-xs text-muted">{t('store.revisionLabel', { label })}</span>}
                    </div>
                </DataTableCell>
            );
        };
    },
    date(params?: URLSearchParams, _onClick?: (id: string) => void) {
        // Default: relative time ("3 hours ago") with an absolute-timestamp tooltip (DisplayDate style).
        // `localized=<fmt>` keeps an absolute formatted value; `relative=fromNow|toNow` is still honored.
        let method = 'fromNow';
        let arg: string | undefined;
        if (params) {
            const localized = params.get('localized');
            if (localized) {
                method = 'format';
                arg = localized;
            } else {
                const relative = params.get('relative');
                if (relative) {
                    method = relative; // fromNow or toNow
                }
            }
        }
        // `author`: who made the change, when the column is the object's last change or creation.
        return (value: unknown, index: number, actions?: ReactNode, author?: ReactNode) => {
            const dateValue =
                typeof value === 'string' || typeof value === 'number' || value instanceof Date ? value : undefined;
            if (method === 'format') {
                const text = dateValue === undefined ? undefined : dayjs(dateValue).format(arg);
                return (
                    <DataTableDateCell key={index} date={dateValue} text={text} author={author}>
                        {actions}
                    </DataTableDateCell>
                );
            }
            return (
                <RelativeDateCell key={index} date={dateValue} toNow={method === 'toNow'} author={author}>
                    {actions}
                </RelativeDateCell>
            );
        };
    },
};

export default renderers;
