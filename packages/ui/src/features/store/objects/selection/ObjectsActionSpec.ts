import type { VertesiaClient } from '@vertesia/client';
import type { ColumnLayout, ContentObjectTypeCatalogEntry } from '@vertesia/common';
import type { ToastFn } from '@vertesia/ui/core';
import type { LucideIcon } from 'lucide-react';
import type { DocumentSelection } from '../DocumentSelectionProvider';
import type { DocumentSearch } from '../search/DocumentSearchContext';

export interface ObjectsActionSpec {
    id: string;
    name: string;
    description?: string;
    confirm?: boolean;
    confirmationText?: string;
    component: ActionComponentType;
    hideInList?: boolean;
    destructive?: boolean;
    /** Shown before its name in the actions menu. */
    icon?: LucideIcon;
}

export interface ObjectsActionParams {
    action: ObjectsActionSpec;
    client: VertesiaClient;
    selection: DocumentSelection;
    toast: ToastFn;
    search: DocumentSearch;
    table_layout?: ColumnLayout[];
    type?: ContentObjectTypeCatalogEntry;
    /** The element that ran the action (a button, a menu's trigger): what a list it opens is placed under. */
    anchor?: HTMLElement;
}

export interface ActionComponentTypeProps {
    action: ObjectsActionSpec;
    objectIds: string[];
    children?: React.ReactNode;
    // the collection id if the action is being performed on a collection
    collectionId?: string;
}
export type ActionComponentType = React.ComponentType<ActionComponentTypeProps>;
