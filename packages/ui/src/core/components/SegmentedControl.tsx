import type { ReactNode } from 'react';

interface SegmentedControlProps {
    /** What the choice is about, for screen readers ("View", "Format"). */
    label: string;
    /** `md` (default) above a viewer; `sm` on a header line (a section's, a panel's), as high as a `sm` button (32px). */
    size?: 'sm' | 'md';
    /** The `SegmentedOption`s. */
    children: ReactNode;
}

/**
 * One choice among a few, shown as a bar of buttons: the chosen one white on a grey bar (the media viewer's
 * Video / Text, an output's Preview / JSON). A radio group for screen readers. Made of `SegmentedOption`s; the bar
 * sets their size.
 */
export function SegmentedControl({ label, size = 'md', children }: SegmentedControlProps) {
    return (
        <div
            role="radiogroup"
            aria-label={label}
            data-slot="segmented-control"
            data-size={size}
            className="group/segmented flex w-fit gap-1 rounded-md bg-border p-1 data-[size=sm]:h-8 data-[size=sm]:gap-0.5 data-[size=sm]:p-0.5"
        >
            {children}
        </div>
    );
}

interface SegmentedOptionProps {
    checked: boolean;
    /** The option's accessible name: what it shows ("Show the video"), when the label alone says too little. */
    title: string;
    onClick: () => void;
    disabled?: boolean;
    /** The label, short ("Video", "JSON"), or a spinner while the option prepares. */
    children: ReactNode;
}

/** One option of a `SegmentedControl`. */
export function SegmentedOption({ checked, title, onClick, disabled, children }: SegmentedOptionProps) {
    return (
        // biome-ignore lint/a11y/useSemanticElements: a segmented control, styled as one bar of buttons.
        <button
            type="button"
            role="radio"
            aria-checked={checked}
            // Not `title`: a title on a button also gets the library's global CSS tooltip. The label shows.
            aria-label={title}
            onClick={onClick}
            disabled={disabled}
            className="flex cursor-pointer items-center justify-center rounded-sm px-3 py-1 font-medium text-foreground/80 text-sm hover:text-foreground disabled:cursor-default disabled:opacity-50 group-data-[size=sm]/segmented:px-2 group-data-[size=sm]/segmented:py-0 group-data-[size=sm]/segmented:text-xs aria-checked:bg-background aria-checked:text-foreground aria-checked:shadow-xs"
        >
            {children}
        </button>
    );
}
