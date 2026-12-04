import { Button, DataTableCell, Identifier, VTooltip } from '@vertesia/ui/core';
import { ExternalLink, Eye } from 'lucide-react';
import type { ReactNode } from 'react';
import dayjs from '../../../../core/utils/dayjs.js';
import { shortId } from '../../../utils';
import { ContentSourceIcon, externalSourceSystem } from '../components/ContentSourceIcon';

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
    ) => (value: unknown, index: number, actions?: ReactNode) => React.ReactNode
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
                        <div className="flex items-center gap-2 min-w-0">
                            <span className="truncate">{v}</span>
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

        return (value: unknown, index: number) => {
            const numberValue = Number(value);
            const v = new Intl.NumberFormat('en-US', {
                style: currency ? 'currency' : 'decimal',
                currency,
                maximumFractionDigits: digits,
            }).format(Number.isFinite(numberValue) ? numberValue : 0);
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
                            title="Preview Object"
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
            return (
                <DataTableCell key={index}>
                    {actions || hasSourceIcon ? (
                        <div className="flex items-center gap-2 min-w-0">
                            {hasSourceIcon && <ContentSourceIcon source={source} />}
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
                            title="Preview Object"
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
        return (value: unknown, index: number, actions?: ReactNode) => {
            const dateValue =
                typeof value === 'string' || typeof value === 'number' || value instanceof Date ? value : undefined;
            if (dateValue === undefined) {
                return <DataTableCell key={index}>{actions}</DataTableCell>;
            }
            const date = dayjs(dateValue);
            const text = method === 'format' ? date.format(arg) : method === 'toNow' ? date.toNow() : date.fromNow();
            return (
                <DataTableCell key={index}>
                    {/* A date is a secondary fact of the row: one size down, on the row's first line (leading-5). */}
                    <div className="flex items-center gap-2 text-xs leading-5">
                        <VTooltip description={date.format('LLL')}>{text}</VTooltip>
                        {actions}
                    </div>
                </DataTableCell>
            );
        };
    },
};

export default renderers;
