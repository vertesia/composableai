import { ChevronDown } from 'lucide-react';
import * as React from 'react';
import { cn } from '../../libs/utils';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '../tooltip';

interface FilterTriggerProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
    /**
     * What the filter is set to, written after the label ("Status: completed", "Date: Updated 10 Dec – 18 Dec", or how
     * many values when there are several), with a blue border. Absent while the filter is not set.
     */
    selection?: React.ReactNode;
    /**
     * Shown on hover: every value while the filter is set, or, for a field that is its own value (a scope, a
     * choice), anything about that value.
     */
    tooltip?: React.ReactNode;
}

/**
 * The trigger of a toolbar filter (`FilterGroupButton`, `FilterDateButton`): styled as a select field,
 * not as a button, since it holds a value. Same height as the search field, its width follows its label.
 *
 * The tooltip opens on hover only: the focus comes back to the trigger when its menu closes, and the
 * tooltip must not pop up then. The selection is part of the button's text, so of its accessible name.
 *
 * Rendered by a menu or popover trigger (`asChild`), whose props and ref it passes to the `<button>`.
 */
export const FilterTrigger = React.forwardRef<HTMLButtonElement, FilterTriggerProps>(
    ({ selection, tooltip, className, children, onPointerEnter, onPointerLeave, onPointerDown, ...props }, ref) => {
        const [hovered, setHovered] = React.useState(false);
        const active = selection !== undefined && selection !== null && selection !== '';

        return (
            // Always rendered, so the button keeps its identity (and the focus) when a value is picked.
            <TooltipProvider delayDuration={300}>
                <Tooltip open={(active || selection === undefined) && !!tooltip && hovered}>
                    <TooltipTrigger asChild>
                        {/* A raw button: styled as a select field, which Button's base styles (centred, medium
                            weight, sized icons) would undo. */}
                        <button
                            ref={ref}
                            type="button"
                            className={cn(
                                'inline-flex h-9 shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-md border border-border bg-background px-3 text-sm font-normal',
                                'hover:bg-muted focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring',
                                'data-[state=open]:border-info',
                                active && 'border-info',
                                className,
                            )}
                            onPointerEnter={(event) => {
                                onPointerEnter?.(event);
                                setHovered(true);
                            }}
                            onPointerLeave={(event) => {
                                onPointerLeave?.(event);
                                setHovered(false);
                            }}
                            onPointerDown={(event) => {
                                onPointerDown?.(event);
                                // The menu opens: the tooltip would cover it.
                                setHovered(false);
                            }}
                            {...props}
                        >
                            {active ? (
                                // "Label: value", the value cut when long (the tooltip holds it whole).
                                <span className="flex min-w-0 items-baseline gap-1">
                                    <span className="shrink-0">{children}:</span>{' '}
                                    <span className="max-w-40 truncate font-medium">{selection}</span>
                                </span>
                            ) : (
                                // Cut when the trigger is given less room than its label (a search scope).
                                <span className="min-w-0 truncate">{children}</span>
                            )}
                            <ChevronDown className="size-4 shrink-0 text-muted" aria-hidden="true" />
                        </button>
                    </TooltipTrigger>
                    {/* Above the field: the menu opens below it. */}
                    <TooltipContent side="top">{tooltip}</TooltipContent>
                </Tooltip>
            </TooltipProvider>
        );
    },
);
FilterTrigger.displayName = 'FilterTrigger';
