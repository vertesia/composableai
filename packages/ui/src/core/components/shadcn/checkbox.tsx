import * as CheckboxPrimitive from '@radix-ui/react-checkbox';
import { Check } from 'lucide-react';
import * as React from 'react';

import { cn } from '../libs/utils';

const Checkbox = React.forwardRef<
    React.ElementRef<typeof CheckboxPrimitive.Root>,
    React.ComponentPropsWithoutRef<typeof CheckboxPrimitive.Root>
>(({ className, ...props }, ref) => (
    <CheckboxPrimitive.Root
        ref={ref}
        // Box, border, colors and states: the shared checkbox style in `css/base.css`, same as a native one. The
        // check is white (`text-primary`: the ink on the primary blue).
        className={cn('peer size-4', className)}
        {...props}
    >
        <CheckboxPrimitive.Indicator className="flex items-center justify-center text-primary">
            <Check className="size-3.5" strokeWidth={3} />
        </CheckboxPrimitive.Indicator>
    </CheckboxPrimitive.Root>
));
Checkbox.displayName = CheckboxPrimitive.Root.displayName;

export { Checkbox };
