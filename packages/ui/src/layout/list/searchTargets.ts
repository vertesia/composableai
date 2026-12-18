/** Something a list's search field can look in: a field of its items (name, run ID, tags). */
export interface SearchTarget {
    /** Its key, in the URL (`?search_in=name,model`). */
    value: string;
    /** Its name in the settings menu ("Name", "Run ID"); also used in the field's placeholder. */
    label: string;
    /** What it searches, under its name in the menu. */
    hint?: string;
}

/** The URL parameter that keeps the targets a list searches. */
export const SEARCH_TARGETS_PARAM = 'search_in';

/** Above this many targets, the placeholder names the first ones and ends with an ellipsis. */
const MAX_NAMED_TARGETS = 3;

/**
 * The targets a URL value names, as the list offers them: the known values, in the list's order. One only when
 * the targets cannot be searched together (`multiple` off). The defaults for nothing usable.
 */
export function parseSearchTargets(
    value: string | null,
    targets: SearchTarget[],
    defaults: string[],
    multiple: boolean,
): string[] {
    const named = new Set((value ?? '').split(',').filter(Boolean));
    const known = targets.map((target) => target.value).filter((target) => named.has(target));
    if (known.length === 0) return defaults;
    return multiple ? known : known.slice(0, 1);
}

/** The URL value for some targets: none when they are the defaults, so a plain link stays plain. */
export function serializeSearchTargets(selected: string[], defaults: string[]): string | undefined {
    const same = selected.length === defaults.length && selected.every((target) => defaults.includes(target));
    return same ? undefined : selected.join(',');
}

/** The targets after a target is checked or unchecked: the last one stays, a search needs somewhere to look. */
export function toggleSearchTarget(
    targets: SearchTarget[],
    selected: string[],
    value: string,
    checked: boolean,
): string[] {
    if (!checked) return selected.length > 1 ? selected.filter((target) => target !== value) : selected;
    // In the list's order, whatever the order they were checked in.
    return targets.map((target) => target.value).filter((target) => target === value || selected.includes(target));
}

/**
 * A target's label inside a sentence ("Search by name"): its first letter in lower case, unless it is an acronym
 * ("ID") or the language capitalizes its nouns (German).
 */
export function labelInSentence(label: string, language: string): string {
    if (language.startsWith('de')) return label;
    const [first, second] = label;
    if (!first || (second && second !== second.toLowerCase())) return label;
    return first.toLocaleLowerCase(language) + label.slice(1);
}

/**
 * The selected targets as the field's placeholder names them: joined as the language says "or" ("name, model or
 * tag"); beyond three, the first three and an ellipsis ("name, ID, description…").
 */
export function searchPlaceholderTargets(targets: SearchTarget[], selected: string[], language: string): string {
    const labels = targets
        .filter((target) => selected.includes(target.value))
        .map((target) => labelInSentence(target.label, language));
    const more = labels.length > MAX_NAMED_TARGETS;
    const named = more ? labels.slice(0, MAX_NAMED_TARGETS) : labels;
    try {
        const list = new Intl.ListFormat(language, more ? { type: 'unit', style: 'short' } : { type: 'disjunction' });
        return more ? `${list.format(named)}…` : list.format(named);
    } catch {
        return more ? `${named.join(', ')}…` : named.join(', ');
    }
}
