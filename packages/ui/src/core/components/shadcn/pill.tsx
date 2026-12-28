import type { ComponentProps } from 'react';
import { cn } from '../libs/utils';
import { Badge } from './badge';

const PILL_SIZES = {
    /** A tag, a keyword, an origin ("Shared from…"): 24px, as high as an "Add" button next to it. */
    sm: 'h-6 px-2 text-xs font-normal',
    /** A status: 28px, its label one pixel larger and medium, so it reads before the values around it. */
    md: 'h-7 px-2.5 text-[13px] font-medium',
} as const;

interface PillProps extends ComponentProps<typeof Badge> {
    size?: keyof typeof PILL_SIZES;
}

/**
 * A rounded label: a `Badge` (same colour variants) in one of two sizes, `sm` for tags and `md` for statuses, so
 * every pill of a size has the same height, padding and type.
 */
export function Pill({ size = 'sm', className, ...props }: PillProps) {
    return (
        <Badge
            data-slot="pill"
            data-size={size}
            className={cn('gap-1 rounded-full py-0 leading-4', PILL_SIZES[size], className)}
            {...props}
        />
    );
}
