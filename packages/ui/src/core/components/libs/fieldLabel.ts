/** The id of the label that `FormItem` gives to the control with this id. */
export const labelIdOf = (controlId: string) => `${controlId}-label`;

/**
 * The label that names the list of a field in a `FormItem`. Not the field itself: a browser would take what is typed in it.
 * An explicit `aria-label` names both.
 */
export function fieldLabelId(id: string | undefined, ariaLabel: string | undefined) {
    return id && !ariaLabel ? labelIdOf(id) : undefined;
}
