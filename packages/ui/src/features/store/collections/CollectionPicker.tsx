import type { CollectionItem } from '@vertesia/common';
import {
    Command,
    CommandEmpty,
    CommandInput,
    CommandItem,
    CommandList,
    Popover,
    PopoverAnchor,
    PopoverContent,
    Spinner,
} from '@vertesia/ui/core';
import { useUITranslation } from '@vertesia/ui/i18n';
import { Check, Plus } from 'lucide-react';
import { type ReactNode, useMemo } from 'react';
import { useCollectionOptions } from './useCollectionOptions';

interface CollectionPickerProps {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    /** What the list opens under: the element it wraps. */
    children?: ReactNode;
    /** Or an element elsewhere (the button that opened it). */
    anchor?: HTMLElement | null;
    /** The collections checked (those an object is in): each pick then adds or removes. Without it, a plain pick. */
    selected?: string[];
    /** A collection picked. */
    onSelect: (collection: CollectionItem) => void;
    /** "+ Create collection", always at the bottom of the list. */
    onCreate: () => void;
    /** The collection being saved: the list waits for it. */
    busyId?: string;
    /** Why the last pick failed, shown above the list. */
    error?: string;
}

/**
 * A list of the project's static collections opening under an element, with a search on top and "+ Create collection"
 * always at its bottom. With `selected`, the collections checked are those of an object, and a pick adds it to or
 * removes it from one (the object's Details); without, a pick chooses one (the selection's Add to collection).
 * Dynamic collections are not offered: their members come from a query.
 */
export function CollectionPicker({
    open,
    onOpenChange,
    children,
    anchor,
    selected,
    onSelect,
    onCreate,
    busyId,
    error,
}: CollectionPickerProps) {
    const { t } = useUITranslation();
    const { filteredCollections, collections, isSearching, searchQuery, setSearchQuery, hasSearchQuery } =
        useCollectionOptions({ allowDynamic: false });
    // A virtual anchor: Radix measures the element given, wherever it is.
    const virtualRef = useMemo(() => ({ current: anchor ?? null }), [anchor]);

    // The checked ones first, as the object's own.
    const ordered = useMemo(() => {
        if (!selected?.length) return filteredCollections;
        const checked = filteredCollections.filter((collection) => selected.includes(collection.id));
        return [...checked, ...filteredCollections.filter((collection) => !selected.includes(collection.id))];
    }, [filteredCollections, selected]);

    return (
        <Popover open={open} onOpenChange={onOpenChange}>
            {children ? (
                <PopoverAnchor asChild>{children}</PopoverAnchor>
            ) : (
                anchor && <PopoverAnchor virtualRef={virtualRef as React.RefObject<HTMLElement>} />
            )}
            <PopoverContent
                align="start"
                sideOffset={4}
                className="flex w-80 flex-col overflow-hidden p-0"
                aria-label={t('store.searchCollections')}
                // A menu handing the focus back to its trigger must not close the list it opened.
                onFocusOutside={(event) => event.preventDefault()}
                // A press on the button that opened it is not "outside": that button opens it again.
                onPointerDownOutside={(event) => {
                    if (anchor?.contains(event.target as Node)) event.preventDefault();
                }}
            >
                <Command shouldFilter={false} label={t('store.searchCollections')}>
                    <div className="flex items-center border-b px-3" cmdk-input-wrapper="">
                        <CommandInput
                            placeholder={t('store.searchCollections')}
                            value={searchQuery}
                            onValueChange={setSearchQuery}
                            className="flex h-10 w-full bg-transparent py-2 text-sm outline-none placeholder:text-muted"
                        />
                        {isSearching && <Spinner size="sm" />}
                    </div>
                    {error && (
                        <p role="alert" className="border-b px-3 py-2 text-xs text-destructive">
                            {error}
                        </p>
                    )}
                    <CommandList className="max-h-72 overflow-y-auto p-1">
                        <CommandEmpty className="px-3 py-4 text-center text-sm text-muted">
                            {collections === undefined || isSearching
                                ? t('store.searching')
                                : hasSearchQuery
                                  ? t('store.noCollectionsFound')
                                  : t('store.noCollectionsAvailable')}
                        </CommandEmpty>
                        {ordered.map((collection) => {
                            const isChecked = selected?.includes(collection.id);
                            return (
                                <CommandItem
                                    key={collection.id}
                                    value={collection.id}
                                    disabled={!!busyId}
                                    onSelect={() => onSelect(collection)}
                                    className="flex items-center gap-2 px-3 py-2"
                                >
                                    {selected &&
                                        (busyId === collection.id ? (
                                            <span className="flex size-4 shrink-0 items-center justify-center">
                                                <Spinner size="xs" />
                                            </span>
                                        ) : (
                                            // The box of the filter menus, drawn by the shared checkbox style
                                            // (`css/base.css`), checked by its parent's state.
                                            <span data-state={isChecked ? 'checked' : 'unchecked'} className="flex">
                                                <span
                                                    data-slot="dropdown-menu-checkbox-item-indicator"
                                                    className="pointer-events-none flex items-center justify-center"
                                                >
                                                    {isChecked && (
                                                        // White, the ink on the blue box.
                                                        <Check
                                                            aria-hidden="true"
                                                            className="size-3.5 text-primary"
                                                            strokeWidth={3}
                                                        />
                                                    )}
                                                </span>
                                            </span>
                                        ))}
                                    <span className="truncate" title={collection.name}>
                                        {collection.name}
                                    </span>
                                    {isChecked && <span className="sr-only">, {t('store.selectedLabel')}</span>}
                                </CommandItem>
                            );
                        })}
                    </CommandList>
                </Command>
                {/* Outside the scrolling list: always in view. A raw button: a full-width row of the list, which
                    Button's centred variants do not draw. */}
                <button
                    type="button"
                    onClick={onCreate}
                    className="flex w-full cursor-pointer items-center gap-2 border-t px-4 py-2.5 text-sm text-info hover:bg-muted focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring"
                >
                    <Plus className="size-4" aria-hidden="true" />
                    {t('store.createACollection')}
                </button>
            </PopoverContent>
        </Popover>
    );
}
