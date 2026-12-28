import { useUITranslation } from '@vertesia/ui/i18n';
import { useId, useRef, useState } from 'react';
import { EditHint } from './EditHint.js';
import { InlineTextEditor } from './InlineTextEditor.js';

interface PanelTitleProps {
    children: string;
    /**
     * Makes the title editable in place, like `PageTitle`. Pass it only when the user may rename: the panel's
     * owner decides. Rejecting the promise keeps the editor open with the error message.
     */
    onRename?: (name: string) => Promise<unknown>;
}

const TITLE_CLASSES = 'wrap-break-word font-heading text-xl font-semibold leading-7';

/**
 * The title of a `PagePanel`, at the top of its body, across its full width. An `<h2>`: the page keeps
 * the `<h1>`. It wraps rather than being cut, since the panel is narrow.
 *
 * With `onRename`, hovering highlights it like a field (grey surface, text cursor) and a click or Enter turns
 * it into a text area of the same lines, so nothing moves.
 */
export function PanelTitle({ children, onRename }: PanelTitleProps) {
    const { t } = useUITranslation();
    const [isEditing, setIsEditing] = useState(false);
    const triggerRef = useRef<HTMLButtonElement>(null);
    const hintId = useId();

    if (!onRename) {
        return <h2 className={TITLE_CLASSES}>{children}</h2>;
    }

    if (isEditing) {
        return (
            <InlineTextEditor
                value={children}
                onSave={onRename}
                label={t('layout.title')}
                variant="wrappingTitle"
                onClose={() => {
                    setIsEditing(false);
                    requestAnimationFrame(() => triggerRef.current?.focus());
                }}
            />
        );
    }

    return (
        <h2 className={TITLE_CLASSES}>
            {/* Its border and padding (4px) are pulled back (-my-1, -mx-2): the text stays where the plain title
                was, so nothing moves when the title becomes editable (once the object and its rights are loaded). */}
            {/* Named by the title, so the heading keeps it as its name; "Rename" is read after it. */}
            <button
                ref={triggerRef}
                type="button"
                aria-describedby={hintId}
                onClick={() => setIsEditing(true)}
                className="group/edit -mx-2 -my-1 block w-[calc(100%+1rem)] cursor-text rounded-md border border-transparent px-[7px] py-[3px] text-start hover:bg-muted focus-visible:border-info focus-visible:outline-none"
            >
                {children}
                <EditHint size="title" />
            </button>
            <span id={hintId} hidden>
                {t('layout.rename')}
            </span>
        </h2>
    );
}
