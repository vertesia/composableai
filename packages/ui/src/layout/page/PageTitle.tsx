import { useUITranslation } from '@vertesia/ui/i18n';
import { usePageTitle } from '@vertesia/ui/router';
import { useId, useRef, useState } from 'react';
import { EditHint } from './EditHint.js';
import { InlineTextEditor } from './InlineTextEditor.js';

interface PageTitleProps {
    children: string;
    /**
     * Makes the title editable in place. Pass it only when the user may rename: the page owns the
     * permission. Rejecting the promise keeps the editor open with the error message.
     */
    onRename?: (name: string) => Promise<unknown>;
}

const TITLE_CLASSES = 'font-heading text-xl font-semibold';

/**
 * The title of a page, its one `<h1>`.
 *
 * With `onRename`, hovering highlights it like a field (grey surface, text cursor) and a click or
 * Enter turns it into an input. Both states have the same height, so the page does not move.
 *
 * Always one line: a long title is truncated, the full text shows on hover.
 *
 * Also sets the browser tab title. A page that needs a different tab title calls `usePageTitle`
 * itself: the page's effect runs after this one, so it wins.
 */
export function PageTitle({ children, onRename }: PageTitleProps) {
    const { t } = useUITranslation();
    const [isEditing, setIsEditing] = useState(false);
    const triggerRef = useRef<HTMLButtonElement>(null);
    const hintId = useId();
    usePageTitle(children);

    if (!onRename) {
        return (
            <h1 className={`${TITLE_CLASSES} truncate leading-9`} title={children}>
                {children}
            </h1>
        );
    }

    if (isEditing) {
        return (
            <InlineTextEditor
                value={children}
                onSave={onRename}
                label={t('layout.title')}
                variant="title"
                onClose={() => {
                    setIsEditing(false);
                    requestAnimationFrame(() => triggerRef.current?.focus());
                }}
            />
        );
    }

    return (
        <h1 className={TITLE_CLASSES}>
            {/* Named by the title, so the heading keeps it as its name; "Rename" is read after it. */}
            <button
                ref={triggerRef}
                type="button"
                aria-describedby={hintId}
                onClick={() => setIsEditing(true)}
                className="group/edit -mx-2 flex h-9 w-[calc(100%+1rem)] cursor-text items-center rounded-md border border-transparent px-[7px] text-start hover:bg-muted focus-visible:border-info focus-visible:outline-none"
            >
                <span className="truncate" title={children}>
                    {children}
                </span>
                {/* After the title even when it is cut: it stays in view. */}
                <EditHint size="title" />
            </button>
            <span id={hintId} hidden>
                {t('layout.rename')}
            </span>
        </h1>
    );
}
