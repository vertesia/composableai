import type { DocumentSearchScope } from './DocumentSearchContext';

/**
 * Why a list of objects is empty, which decides what it says:
 * - `noMatch`: a search or filters narrow it (they can be cleared);
 * - `sharedWithProject`, `sharedByProject`: nothing is shared, in a shared scope;
 * - `upload`: the project has no objects yet and the user can add some (the drop zone takes the list's place);
 * - `noObjects`: the project has no objects yet, and the user cannot add any.
 */
export type EmptyListState = 'noMatch' | 'sharedWithProject' | 'sharedByProject' | 'upload' | 'noObjects';

export function emptyListState({
    narrowed,
    scope,
    canUpload,
}: {
    /** A search or filters are applied. */
    narrowed: boolean;
    scope: DocumentSearchScope;
    canUpload: boolean;
}): EmptyListState {
    if (narrowed) return 'noMatch';
    if (scope === 'sharedOnly') return 'sharedWithProject';
    if (scope === 'sharedByProject') return 'sharedByProject';
    return canUpload ? 'upload' : 'noObjects';
}
