import type { ColumnLayout } from '@vertesia/common';
import { i18nInstance, NAMESPACE } from '@vertesia/ui/i18n';

const t = i18nInstance.getFixedT(null, NAMESPACE);

// The names are read when shown, so they follow the language.
const id: ColumnLayout = {
    get name() {
        return t('store.id');
    },
    field: 'id',
    type: 'objectId?slice=-7',
};
const name: ColumnLayout = {
    get name() {
        return t('store.name');
    },
    field: '.',
    type: 'objectName',
};
const title: ColumnLayout = {
    get name() {
        return t('store.name');
    },
    field: 'properties.title',
    type: 'string',
    fallback: 'name',
};
const revision: ColumnLayout = {
    get name() {
        return t('store.revision');
    },
    field: '.',
    type: 'revision',
};
const type: ColumnLayout = {
    get name() {
        return t('type.type');
    },
    field: 'type.name',
    type: 'string',
};
const status: ColumnLayout = {
    get name() {
        return t('store.status');
    },
    field: 'status',
    type: 'string',
};
const created: ColumnLayout = {
    get name() {
        return t('store.created');
    },
    field: 'created_at',
    type: 'date',
};
const updated: ColumnLayout = {
    get name() {
        return t('store.updated');
    },
    field: 'updated_at',
    type: 'date',
};

/** The columns of a list of objects whose type has no layout of its own. */
export const defaultObjectsLayout: ColumnLayout[] = [id, name, type, status, updated];

/** The columns of a collection when neither it nor its type has a layout of its own. */
export const defaultCollectionLayout: ColumnLayout[] = [id, name, revision, type, status, updated];

/** The columns of the object picker. */
export const objectPickerLayout: ColumnLayout[] = [title, type, status, created];
