import { useUITranslation } from '@vertesia/ui/i18n';
import { type MouseEvent, type ReactNode, type Ref, useCallback, useRef, useState } from 'react';
import { PropertyEditContext } from './PropertyEditContext.js';

interface PropertyItemProps {
    label: string;
    children: ReactNode;
    /**
     * A value that takes a whole row. In a grid of fields (`PropertyList` `columns`): a nested list, a long text. In a
     * list: a nested list, its label on a line of its own and the nested values under it, across both columns.
     */
    wide?: boolean;
    /**
     * In a grid of fields, the last one before the whole-row fields (or the very last): it runs to the end of its
     * row, so the rows close.
     */
    last?: boolean;
    /**
     * Makes the whole line (label included) open the value's editor, a picker for example: it lights up on hover,
     * a click anywhere but on a link opens it, and the label is the button the keyboard reaches.
     */
    onEdit?: () => void;
    /** The line's element, for an editor placed under it. */
    ref?: Ref<HTMLDivElement>;
}

/**
 * One labelled value of a `PropertyList`: the label muted, the value as given, wrapping when long.
 *
 * When the value can be changed (an `Editable*` inside, which registers itself, or `onEdit`), the whole line opens
 * it: it lights up on hover, a click anywhere but on a link or a control opens the editor, and the label is the
 * button the keyboard reaches, as an HTML label gives its field the focus.
 */
export function PropertyItem({ label, children, wide = false, last = false, onEdit, ref }: PropertyItemProps) {
    const { t } = useUITranslation();
    // What opens the editable value inside, when there is one.
    const editorRef = useRef<() => void>(undefined);
    const [hasEditor, setHasEditor] = useState(false);
    const register = useCallback((open: () => void) => {
        editorRef.current = open;
        setHasEditor(true);
        return () => {
            if (editorRef.current === open) {
                editorRef.current = undefined;
                setHasEditor(false);
            }
        };
    }, []);
    const open = onEdit ?? (hasEditor ? () => editorRef.current?.() : undefined);

    const value = (
        <dd className="min-w-0 wrap-break-word">
            <PropertyEditContext.Provider value={register}>{children}</PropertyEditContext.Provider>
        </dd>
    );

    if (!open) {
        return (
            // The pair stays one unit (a `<div>` a `<dl>` may hold), laid out by the list's grid (`contents`) unless
            // a container places the units itself (in columns).
            <div
                ref={ref}
                data-slot="property-item"
                data-wide={wide || undefined}
                data-last={last || undefined}
                className="contents"
            >
                <dt className="truncate text-muted" title={label}>
                    {label}
                </dt>
                {value}
            </div>
        );
    }

    // A click on the line, but not on a link (it goes where it says) or a control (the value's own trigger). Only one
    // in the line itself: a click in a dialog the value opened (rendered elsewhere, a portal) still reaches here.
    const onLineClick = (event: MouseEvent<HTMLDivElement>) => {
        const target = event.target as HTMLElement;
        if (!event.currentTarget.contains(target)) return;
        if (target.closest('a, button, input, textarea, [role=switch]')) return;
        open();
    };

    return (
        // A box of its own, so the whole line lights up; the list places and shapes it (across both columns, rounded;
        // or as a field of the grid, square, its borders being the grid's lines).
        // `group/property`: the value's own highlight gives way to the line's, its edit hint shows on the line's hover.
        // biome-ignore lint/a11y/noStaticElementInteractions: a pointer shortcut; the label is the keyboard's button.
        // biome-ignore lint/a11y/useKeyWithClickEvents: the label button is the keyboard way.
        <div
            ref={ref}
            data-slot="property-item"
            data-editable=""
            data-wide={wide || undefined}
            data-last={last || undefined}
            onClick={onLineClick}
            className="group/property cursor-pointer hover:bg-mixer-muted/50"
        >
            <dt className="truncate text-muted" title={label}>
                {/* A raw button: the label stays plain text, which Button's styles would not let it be. */}
                <button
                    type="button"
                    onClick={open}
                    aria-label={t('layout.editField', { label })}
                    className="-my-0.5 min-h-[24px] min-w-[24px] max-w-full cursor-pointer truncate rounded-sm py-0.5 text-start focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                >
                    {label}
                </button>
            </dt>
            {value}
        </div>
    );
}
