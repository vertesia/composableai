import { useUITranslation } from '@vertesia/ui/i18n';
import { useCallback, useState } from 'react';
import {
    parseSearchTargets,
    SEARCH_TARGETS_PARAM,
    type SearchTarget,
    searchPlaceholderTargets,
    serializeSearchTargets,
    toggleSearchTarget,
} from './searchTargets.js';

interface UseSearchTargetsOptions {
    /** What the field can look in, in the menu's order. */
    targets: SearchTarget[];
    /** Searched until the user changes it; all the targets when omitted (the first one with `multiple` off). */
    defaults?: string[];
    /** The targets can be searched together (checkboxes); off, one at a time (radio buttons). */
    multiple: boolean;
}

export interface SearchTargetsState {
    targets: SearchTarget[];
    multiple: boolean;
    /** The targets searched, in the list's order. */
    selected: string[];
    defaults: string[];
    /** Checks or unchecks a target (the last one stays); with `multiple` off, makes it the only one. */
    toggle: (value: string, checked: boolean) => void;
    reset: () => void;
    /** The field's placeholder: "Search by run ID", "Search by name, model or tag", "Search by name, ID, model…". */
    placeholder: string;
}

/**
 * The targets a list's search field looks in, kept in the URL (`?search_in=…`, absent for the defaults) like the
 * sort, so a link and a reload keep them. Pair it with `SearchTargetsMenu` and `ListSearchField`.
 */
export function useSearchTargets({ targets, defaults, multiple }: UseSearchTargetsOptions): SearchTargetsState {
    const { t, i18n } = useUITranslation();
    // The defaults are the page's: fixed for its life.
    const [initialDefaults] = useState(
        () =>
            defaults ??
            (multiple ? targets.map((target) => target.value) : targets.slice(0, 1).map((target) => target.value)),
    );
    const [selected, setSelected] = useState(() =>
        parseSearchTargets(
            new URLSearchParams(window.location.search).get(SEARCH_TARGETS_PARAM),
            targets,
            initialDefaults,
            multiple,
        ),
    );

    const apply = useCallback(
        (next: string[]) => {
            setSelected(next);
            const url = new URL(window.location.href);
            const value = serializeSearchTargets(next, initialDefaults);
            if (value) url.searchParams.set(SEARCH_TARGETS_PARAM, value);
            else url.searchParams.delete(SEARCH_TARGETS_PARAM);
            // The history state carries the breadcrumb's trail: kept as it is.
            window.history.replaceState(window.history.state, '', url);
        },
        [initialDefaults],
    );

    const toggle = useCallback(
        (value: string, checked: boolean) => {
            if (!multiple) {
                if (checked) apply([value]);
                return;
            }
            apply(toggleSearchTarget(targets, selected, value, checked));
        },
        [apply, multiple, selected, targets],
    );

    const placeholder = t('layout.searchBy', {
        targets: searchPlaceholderTargets(targets, selected, i18n.language || 'en'),
        interpolation: { escapeValue: false },
    });

    return {
        targets,
        multiple,
        selected,
        defaults: initialDefaults,
        toggle,
        reset: () => apply(initialDefaults),
        placeholder,
    };
}
