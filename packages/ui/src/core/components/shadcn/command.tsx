import type { DialogProps } from '@radix-ui/react-dialog';
import { Command as CommandPrimitive, useCommandState } from 'cmdk';
import { Search } from 'lucide-react';
import * as React from 'react';

import { cn } from '../libs/utils';
import { Dialog, DialogContent } from './modal/dialog';

const Command: React.ForwardRefExoticComponent<
    React.RefAttributes<HTMLDivElement> & React.PropsWithoutRef<React.ComponentPropsWithoutRef<typeof CommandPrimitive>>
> = React.forwardRef<HTMLDivElement, React.ComponentPropsWithoutRef<typeof CommandPrimitive>>(
    ({ className, ...props }, ref) => (
        <CommandPrimitive
            ref={ref}
            className={cn(
                'flex h-full w-full flex-col overflow-hidden rounded-md bg-popover text-popover-foreground',
                className,
            )}
            {...props}
        />
    ),
);

Command.displayName = CommandPrimitive.displayName;

const CommandDialog = ({ children, ...props }: DialogProps) => {
    return (
        <Dialog {...props}>
            <DialogContent className="shadow-lg p-0 overflow-hidden">
                <Command className="[&_[cmdk-group]]:px-2 [&_[cmdk-item]]:px-2 [&_[cmdk-group-heading]]:px-2 [&_[cmdk-item]]:py-3 [&_[cmdk-group]:not([hidden])_~[cmdk-group]]:pt-0 [&_[cmdk-input-wrapper]_svg]:w-5 [&_[cmdk-item]_svg]:w-5 [&_[cmdk-input-wrapper]_svg]:h-5 [&_[cmdk-input]]:h-12 [&_[cmdk-item]_svg]:h-5 [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:text-muted">
                    {children}
                </Command>
            </DialogContent>
        </Dialog>
    );
};

const CommandInput: React.ForwardRefExoticComponent<
    React.RefAttributes<HTMLInputElement> &
        React.PropsWithoutRef<React.ComponentPropsWithoutRef<typeof CommandPrimitive.Input>>
> = React.forwardRef<HTMLInputElement, React.ComponentPropsWithoutRef<typeof CommandPrimitive.Input>>(
    ({ className, ...props }, ref) => (
        <div className="flex items-center px-3 border-b" cmdk-input-wrapper="">
            <Search className="opacity-50 size-4 shrink-0" />
            <CommandPrimitive.Input
                ref={ref}
                className={cn(
                    'focus:ring-0',
                    'border-0 flex h-8 w-full rounded-md bg-transparent py-3 text-sm outline-none placeholder:text-muted disabled:cursor-not-allowed disabled:opacity-50',
                    className,
                )}
                {...props}
            />
        </div>
    ),
);

CommandInput.displayName = CommandPrimitive.Input.displayName;

const CommandList: React.ForwardRefExoticComponent<
    React.RefAttributes<HTMLDivElement> &
        React.PropsWithoutRef<React.ComponentPropsWithoutRef<typeof CommandPrimitive.List>>
> = React.forwardRef<HTMLDivElement, React.ComponentPropsWithoutRef<typeof CommandPrimitive.List>>(
    ({ className, ...props }, ref) => (
        <CommandPrimitive.List ref={ref} className={cn('overflow-y-auto overflow-x-hidden', className)} {...props} />
    ),
);

CommandList.displayName = CommandPrimitive.List.displayName;

const CommandEmpty: React.ForwardRefExoticComponent<
    React.RefAttributes<HTMLDivElement> &
        React.PropsWithoutRef<React.ComponentPropsWithoutRef<typeof CommandPrimitive.Empty>>
> = React.forwardRef<HTMLDivElement, React.ComponentPropsWithoutRef<typeof CommandPrimitive.Empty>>((props, ref) => (
    <CommandPrimitive.Empty ref={ref} className="py-2 text-sm text-center" {...props} />
));

CommandEmpty.displayName = CommandPrimitive.Empty.displayName;

const CommandGroup: React.ForwardRefExoticComponent<
    React.RefAttributes<HTMLDivElement> &
        React.PropsWithoutRef<React.ComponentPropsWithoutRef<typeof CommandPrimitive.Group>>
> = React.forwardRef<HTMLDivElement, React.ComponentPropsWithoutRef<typeof CommandPrimitive.Group>>(
    ({ className, ...props }, ref) => (
        <CommandPrimitive.Group
            ref={ref}
            className={cn(
                'overflow-y-auto overflow-x-hidden p-1 text-foreground',
                '[&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:py-1.5 [&_[cmdk-group-heading]]:text-xs [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:text-muted',
                className,
            )}
            {...props}
        />
    ),
);

CommandGroup.displayName = CommandPrimitive.Group.displayName;

const CommandSeparator: React.ForwardRefExoticComponent<
    React.RefAttributes<HTMLDivElement> &
        React.PropsWithoutRef<React.ComponentPropsWithoutRef<typeof CommandPrimitive.Separator>>
> = React.forwardRef<HTMLDivElement, React.ComponentPropsWithoutRef<typeof CommandPrimitive.Separator>>(
    ({ className, alwaysRender, ...props }, ref) => {
        // As in cmdk: the groups on both sides may not match the search. Not cmdk's own component: its role is
        // `separator`, which a list box cannot contain.
        const isSearching = useCommandState((state) => !!state.search);
        if (isSearching && !alwaysRender) return null;
        return <div ref={ref} aria-hidden="true" className={cn('-mx-1 h-px bg-border', className)} {...props} />;
    },
);

CommandSeparator.displayName = CommandPrimitive.Separator.displayName;

const CommandItem: React.ForwardRefExoticComponent<
    React.RefAttributes<HTMLDivElement> &
        React.PropsWithoutRef<React.ComponentPropsWithoutRef<typeof CommandPrimitive.Item>>
> = React.forwardRef<HTMLDivElement, React.ComponentPropsWithoutRef<typeof CommandPrimitive.Item>>(
    ({ className, ...props }, ref) => (
        <CommandPrimitive.Item
            ref={ref}
            className={cn(
                "hover:bg-muted cursor-pointer relative flex cursor-default gap-2 select-none items-center rounded-sm px-2 py-1.5 text-sm outline-none data-[disabled=true]:pointer-events-none data-[selected='true']:bg-muted data-[selected=true]:text-muted data-[disabled=true]:opacity-50 [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0",
                className,
            )}
            {...props}
        />
    ),
);

CommandItem.displayName = CommandPrimitive.Item.displayName;

const CommandShortcut = ({ className, ...props }: React.HTMLAttributes<HTMLSpanElement>) => {
    return <span className={cn('ms-auto text-xs tracking-widest text-muted', className)} {...props} />;
};
CommandShortcut.displayName = 'CommandShortcut';

export {
    Command,
    CommandDialog,
    CommandEmpty,
    CommandGroup,
    CommandInput,
    CommandItem,
    CommandList,
    CommandSeparator,
    CommandShortcut,
};
