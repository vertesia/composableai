import type { ColumnLayout, ContentObjectItem } from '@vertesia/common';
import { CopyButton, DataTableCell, type DataTableColumnWidth } from '@vertesia/ui/core';
import type React from 'react';
import { UserInfo } from '../../../user/UserInfo';
import { ContentNatureIcon } from '../components/ContentNatureIcon';
import { ObjectStatusBadge } from '../components/ObjectStatusBadge';
import renderers from './renderers';

const defaultRenderer = renderers.string();

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null;
}

function resolveField(object: ContentObjectItem, path: string[]) {
    let p = object as unknown;
    if (!p) return undefined;
    if (!path.length) return p;
    const last = path.length - 1;
    for (let i = 0; i < last; i++) {
        if (!isRecord(p)) {
            return undefined;
        }
        p = p[path[i]];
        if (!p) {
            return undefined;
        }
    }
    if (!isRecord(p)) {
        return undefined;
    }
    return p[path[last]];
}

function splitPath(path: string) {
    if (!path || path === '.') {
        return [];
    }
    return path.split('.');
}

// Extend the ColumnLayout type to include our custom render function
export interface ExtendedColumnLayout extends Omit<ColumnLayout, 'field'> {
    field?: string;
    render?: (item: ContentObjectItem) => React.ReactNode;
}

export class DocumentTableColumn {
    renderer: (value: unknown, index: number, actions?: React.ReactNode, author?: React.ReactNode) => React.ReactNode =
        defaultRenderer;
    path: string[];
    fallbackPath?: string[];
    previewObject?: (objectId: string) => void;
    constructor(
        public layout: ExtendedColumnLayout,
        previewObject?: (objectId: string) => void,
    ) {
        this.path = splitPath(layout.field || '');
        this.fallbackPath = layout.fallback ? splitPath(layout.fallback) : undefined;
        this.previewObject = previewObject;

        // If there's a custom render function, use it
        if (layout.render) {
            this.renderer = (_value: unknown, _index: number) => null; // Placeholder, we'll use render directly
        } else {
            // Otherwise use the type-based renderer
            const type = layout.type || 'string';
            const i = type.indexOf('?');
            if (i > 0) {
                const name = type.substring(0, i);
                const params = new URLSearchParams(type.substring(i + 1));
                this.renderer = renderers[name](params);
            } else {
                this.renderer = renderers[type]();
            }
        }
    }

    get name() {
        return this.layout.name;
    }

    /** How wide the column is, by what it shows: a date, a status, or a short label (the rest). */
    get width(): DataTableColumnWidth {
        const field = this.layout.field ?? '';
        const type = this.layout.type || 'string';
        if (field === 'status') return 'status';
        if (this.authorField) return 'change';
        if (type.startsWith('date') || field.endsWith('_at')) return 'date';
        return 'label';
    }

    /** The field naming who made the change this column dates: the last change's or the creation's author. */
    private get authorField(): 'updated_by' | 'created_by' | undefined {
        const field = this.layout.field;
        // Only a column shown as a date (the date renderer is the one that places the avatar).
        if (!(this.layout.type || 'string').startsWith('date')) return undefined;
        return field === 'updated_at' ? 'updated_by' : field === 'created_at' ? 'created_by' : undefined;
    }

    /**
     * The search-index field this column sorts on, or undefined when it cannot be sorted (the server sorts
     * on keyword, number and date fields only).
     */
    get sortField(): string | undefined {
        const field = this.layout.field;
        if (field === 'type.name' || field === 'type') return 'type.name';
        if (field === 'status' || field === 'created_at' || field === 'updated_at') return field;
        return undefined;
    }

    /**
     * A column showing the object's id, name or title: the object cell already shows them, so a table of
     * objects skips it (content type layouts usually declare both).
     */
    get isIdentity(): boolean {
        const type = this.layout.type || 'string';
        const baseType = type.indexOf('?') > 0 ? type.substring(0, type.indexOf('?')) : type;
        const field = this.layout.field;
        return (
            baseType === 'objectId' ||
            baseType === 'objectLink' ||
            baseType === 'objectName' ||
            field === 'id' ||
            field === 'name' ||
            field === 'properties.title'
        );
    }

    resolveValue(object: ContentObjectItem) {
        let value = resolveField(object, this.path);
        if (value === undefined && this.fallbackPath) {
            value = resolveField(object, this.fallbackPath);
        }
        if (value === undefined) {
            value = this.layout.default;
        }
        return value;
    }

    render(object: ContentObjectItem, index: number) {
        // If there's a custom render function, wrap its result in a td
        if (this.layout.render) {
            return <DataTableCell key={index}>{this.layout.render(object)}</DataTableCell>;
        }

        // The type, with an icon of what the content is (video, image, document…).
        if (this.layout.field === 'type.name' || this.layout.field === 'type') {
            const name = object.type?.name;
            return (
                <DataTableCell key={index}>
                    <div className="flex min-w-0 items-center gap-2">
                        <ContentNatureIcon contentType={object.content?.type} className="size-4 shrink-0 text-muted" />
                        <span className="truncate" title={name}>
                            {name ?? '—'}
                        </span>
                    </div>
                </DataTableCell>
            );
        }

        // The status is a closed list: shown as a coloured pill rather than the raw value.
        if (this.layout.field === 'status') {
            return (
                <DataTableCell key={index}>
                    <ObjectStatusBadge status={object.status} />
                </DataTableCell>
            );
        }

        const type = this.layout.type || 'string';
        const baseType = type.indexOf('?') > 0 ? type.substring(0, type.indexOf('?')) : type;
        const actions = this.buildActions(object, baseType);

        if ((baseType === 'objectId' || baseType === 'objectLink') && this.previewObject) {
            const i = type.indexOf('?');
            const params = i > 0 ? new URLSearchParams(type.substring(i + 1)) : undefined;
            const renderer = renderers[baseType](params, (_id: string) => {
                this.previewObject?.(object.id);
            });
            return renderer(object, index, actions);
        }

        // Otherwise use the type-based renderer with the resolved value; a change's date after its author.
        const authorRef = this.authorField ? object[this.authorField] : undefined;
        const author = authorRef ? <UserInfo userRef={authorRef} size="sm" /> : undefined;
        return this.renderer(this.resolveValue(object), index, actions, author);
    }

    /**
     * The id cell's copy button, shown on hover of the cell: the column shows a shortened id, and a search
     * by id needs the full one. Other cells have no actions (the toolbar filters cover status and type).
     */
    private buildActions(object: ContentObjectItem, baseType: string): React.ReactNode {
        if (baseType === 'objectId' || baseType === 'objectLink' || this.layout.field === 'id') {
            return (
                <CopyButton
                    content={object.id}
                    className="size-6 shrink-0 p-0 text-muted opacity-0 transition-opacity hover:text-foreground focus-visible:opacity-100 group-hover/field:opacity-100"
                />
            );
        }
        return undefined;
    }
}
