import { Button, DataTableCell, DataTableDateCell, Identifier } from '@vertesia/ui/core';
import { i18nInstance, NAMESPACE } from '@vertesia/ui/i18n';
import { ExternalLink, Eye } from 'lucide-react';
import type { ReactNode } from 'react';
import dayjs from '../../../../core/utils/dayjs.js';
import { shortId } from '../../../utils';
import { ContentSourceIcon, externalSourceSystem } from '../components/ContentSourceIcon';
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

function previewObjectLabel(): string {
    return i18nInstance.getFixedT(null, NAMESPACE)('store.previewObject');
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
                    for (const t of transforms) {
                        v = t(v);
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
                    const sizes = ['Bytes', 'KB', 'MB', 'GB', 'TB'];
                    if (bytes === 0) {
                        fileSize = '0 Bytes';
                    } else {
                        const i = Math.floor(Math.log(bytes) / Math.log(1024));
                        fileSize = `${(bytes / 1024 ** i).toFixed(2)} ${sizes[i]}`;
                    }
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

        return (value: unknown, index: number) => {
            const numberValue = Number(value);
            formatter ??= new Intl.NumberFormat('en-US', {
                style: currency ? 'currency' : 'decimal',
                currency,
                maximumFractionDigits: digits,
            });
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
            const displayValue = transforms.reduce((v, t) => t(v), objectId);
            return (
                <DataTableCell key={index}>
                    <div className="flex items-center justify-start gap-2">
                        <Button
                            variant="ghost"
                            title={previewObjectLabel()}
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
            const displayValue = transforms.reduce((v, t) => t(v), objectId);
            return (
                <DataTableCell key={index}>
                    <div className="flex max-w-48 items-center justify-between gap-2">
                        <Identifier>{`${hasSlice ? '~' : ''}${displayValue}`}</Identifier>
                        <Button
                            variant="ghost"
                            title={previewObjectLabel()}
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
            const content = getStringProperty(value, 'name') || 'n/a';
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
                                <span className="text-xs text-muted font-mono">root: ~{root.slice(-7)}</span>
                                <a href={`/store/objects/${root}`} onClick={(e) => e.stopPropagation()}>
                                    <ExternalLink className="size-3 text-muted" />
                                </a>
                            </div>
                        )}
                        {label && <span className="text-xs text-muted">label: {label}</span>}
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
            const date = dateValue === undefined ? undefined : dayjs(dateValue);
            const text = !date
                ? undefined
                : method === 'format'
                  ? date.format(arg)
                  : method === 'toNow'
                    ? date.toNow()
                    : date.fromNow();
            return (
                <DataTableDateCell key={index} date={dateValue} text={text} author={author}>
                    {actions}
                </DataTableDateCell>
            );
        };
    },
};

export default renderers;
