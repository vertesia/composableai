import { useUITranslation } from '@vertesia/ui/i18n';
import { ChevronDown } from 'lucide-react';
import * as React from 'react';
import { cn } from '../../libs/utils';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '../tooltip';

interface FilterTriggerProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
    /** How many values are selected: shown as a badge next to the label, with a blue border. */
    count?: number;
    /**
     * Shown on hover: the selected values while `count` is above 0, or, for a field without a count (a single
     * value, like a scope), anything about its value.
     */
    tooltip?: React.ReactNode;
}

/**
 * The trigger of a toolbar filter (`FilterGroupButton`, `FilterDateButton`): styled as a select field,
 * not as a button, since it holds a value. Same height as the search field, its width follows its label.
 *
 * The tooltip opens on hover only: the focus comes back to the trigger when its menu closes, and the
 * tooltip must not pop up then. Screen readers get the count in the accessible name instead.
 *
 * Rendered by a menu or popover trigger (`asChild`), whose props and ref it passes to the `<button>`.
 */
export const FilterTrigger = React.forwardRef<HTMLButtonElement, FilterTriggerProps>(
    ({ count, tooltip, className, children, onPointerEnter, onPointerLeave, onPointerDown, ...props }, ref) => {
        const { t } = useUITranslation();
        const [hovered, setHovered] = React.useState(false);
        const active = (count ?? 0) > 0;

        return (
            // Always rendered, so the button keeps its identity (and the focus) when a value is picked.
            <TooltipProvider delayDuration={300}>
                <Tooltip open={(active || count === undefined) && !!tooltip && hovered}>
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
                            {children}
                            {active && (
                                <>
                                    <span aria-hidden="true" className="rounded-full bg-info px-1.5 text-xs text-info">
                                        {count}
                                    </span>
                                    <span className="sr-only">, {t('filter.selectedCount', { count })}</span>
                                </>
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
