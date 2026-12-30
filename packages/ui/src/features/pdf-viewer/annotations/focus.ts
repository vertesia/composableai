/** Whether what had the focus is gone, which leaves a user of the keyboard at the start of the document. */
export function isFocusLost(): boolean {
    return !document.activeElement || document.activeElement === document.body;
}
