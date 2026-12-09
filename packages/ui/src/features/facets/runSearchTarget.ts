import { resolveInteractionName, splitInteractionType } from '../utils/interaction.js';

/** An interaction the runs can be filtered on: its id and the name the runs table shows. */
export interface InteractionChoice {
    id: string;
    label: string;
}

/** What the runs' search field leads to: a run by its id, interactions by their name, or nothing. */
export type RunSearchTarget =
    | { kind: 'run'; id: string }
    | { kind: 'interactions'; choices: InteractionChoice[] }
    | { kind: 'none' };

const RUN_ID = /^[a-f0-9]{24}$/i;

/**
 * Reads the text typed in the runs' search field: a run's id (24 hex characters) goes to that run; otherwise the
 * interactions whose name holds the text, the one named exactly so alone when there is one. The runs cannot be
 * searched by their content (their parameters are stored outside the database): the field only leads to filters.
 */
export function runSearchTarget(
    text: string,
    interactions: { _id: string | null; name?: string }[] = [],
): RunSearchTarget {
    const typed = text.trim();
    if (!typed) return { kind: 'none' };
    if (RUN_ID.test(typed)) return { kind: 'run', id: typed.toLowerCase() };
    const wanted = typed.toLowerCase();
    const choices: InteractionChoice[] = [];
    for (const bucket of interactions) {
        if (!bucket._id) continue;
        const fullName = resolveInteractionName(bucket, bucket._id);
        if (!fullName) continue;
        const label = splitInteractionType(fullName).label;
        if (label.toLowerCase() === wanted || fullName.toLowerCase() === wanted) {
            return { kind: 'interactions', choices: [{ id: bucket._id, label }] };
        }
        if (fullName.toLowerCase().includes(wanted)) choices.push({ id: bucket._id, label });
    }
    return choices.length > 0 ? { kind: 'interactions', choices } : { kind: 'none' };
}
