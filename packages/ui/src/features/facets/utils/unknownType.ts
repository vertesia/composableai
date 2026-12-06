import { i18nInstance, NAMESPACE } from '../../../i18n/instance.js';
import { shortId } from '../../utils/text.js';

const OBJECT_ID_PATTERN = /^[0-9a-f]{24}$/i;

const warnedTypeIds = new Set<string>();

/**
 * Logs a content type the registry does not know (a deleted type, for example) once per id: the
 * type facets are rebuilt on every render.
 */
export function warnUnknownTypeOnce(typeId: string): void {
    if (warnedTypeIds.has(typeId)) return;
    warnedTypeIds.add(typeId);
    console.warn('Content Object Type not found', typeId);
}

/**
 * The label of a type the registry does not know. A readable id (an app's in-code type, `app:<app>:<type>`)
 * says more than any placeholder, so it is shown as it is; a generated id becomes "Unknown type" with its
 * short id, so that several of them stay apart. The full id goes in a tooltip.
 */
export function unknownTypeLabel(typeId: string): string {
    if (!OBJECT_ID_PATTERN.test(typeId)) return typeId;
    return `${i18nInstance.getFixedT(null, NAMESPACE)('facets.unknownType')} ${shortId(typeId)}`;
}
