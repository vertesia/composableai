import { i18nInstance, NAMESPACE } from '../../i18n/instance.js';

// Not a component: the translations come from the instance, not a hook.
const t = i18nInstance.getFixedT(null, NAMESPACE);

/**
 * What an edit in place says when its save fails. A message of ours (a value that does not parse: "Enter a
 * number.") is shown as is; a server's error is not (its message carries the request, the URL and a stack): a
 * short sentence instead, the details in the console.
 */
export function saveErrorMessage(error: unknown): string {
    const status = (error as { status?: unknown } | null)?.status;
    if (typeof status === 'number') {
        console.error('Failed to save an edit in place', error);
        if (status === 409) return t('layout.saveConflict');
        if (status === 403) return t('layout.saveForbidden');
        return t('layout.saveFailed');
    }
    return error instanceof Error && error.message ? error.message : t('layout.saveFailed');
}
