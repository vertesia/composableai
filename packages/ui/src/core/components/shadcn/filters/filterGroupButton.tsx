import { useEffect } from 'react';
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuTrigger } from '../dropdown';
import { DynamicLabel } from './DynamicLabel';
import { useFilterContext } from './filterBar';
import { FilterTrigger } from './filterTrigger';
import type { FilterGroupOption, FilterOption } from './types';

interface FilterGroupButtonProps {
    /** The `name` of a select filter group of the surrounding `FilterProvider`. */
    name: string;
}

/**
 * A filter shown directly in the toolbar instead of inside `FilterBtn`: a button named after the
 * group, opening the group's values as a checklist. Ticking a value applies it at once, and the
 * button shows how many values are selected.
 *
 * The group then leaves `FilterBtn` and `FilterBar`, so it is never offered or shown twice.
 * Renders nothing while the group has no values (facets not loaded yet).
 */
export function FilterGroupButton({ name }: FilterGroupButtonProps) {
    const { filters, setFilters, filterGroups, registerOwnButton } = useFilterContext();
    const group = filterGroups.find((g) => g.name === name);

    useEffect(() => registerOwnButton(name), [name, registerOwnButton]);

    const filter = filters.find((f) => f.name === name);
    const selected = ((filter?.value ?? []) as (FilterOption | string)[]).map((item) =>
        typeof item === 'string' ? { value: item, label: item } : item,
    );
    const isSelected = (value?: string) => selected.some((item) => item.value === value);

    // The values come from the facets of the current results: keep the selected ones listed even
    // when the filter itself has removed them from the facets.
    const options: FilterGroupOption[] = [
        ...(group?.options ?? []),
        ...selected.filter((item) => !group?.options?.some((option) => option.value === item.value)),
    ];

    if (!group || options.length === 0) return null;

    const toggle = (option: FilterGroupOption, checked: boolean) => {
        const item: FilterOption = { value: option.value, label: option.label };
        const next = group.multiple
            ? checked
                ? [...selected, item]
                : selected.filter((current) => current.value !== option.value)
            : checked
              ? [item]
              : [];
        setFilters((prev) => {
            const others = prev.filter((f) => f.name !== name);
            if (next.length === 0) return others;
            return [
                ...others,
                {
                    name,
                    placeholder: group.placeholder,
                    value: next,
                    type: group.type ?? 'select',
                    multiple: group.multiple,
                },
            ];
        });
    };

    const label = group.placeholder ?? group.name;
    return (
        <DropdownMenu>
            <DropdownMenuTrigger asChild>
                <FilterTrigger
                    count={selected.length}
                    tooltip={selected.map((item) => (
                        <div key={item.value}>
                            <DynamicLabel
                                value={item.value ?? ''}
                                labelRenderer={group.labelRenderer}
                                fallbackLabel={item.label}
                            />
                        </div>
                    ))}
                >
                    {label}
                </FilterTrigger>
            </DropdownMenuTrigger>
            {/* At most 20rem wide: a long value is cut (its count still shows) rather than widening the menu. */}
            <DropdownMenuContent
                align="start"
                sideOffset={8}
                className="max-h-80 min-w-56 max-w-80 overflow-y-auto p-1"
            >
                {options.map((option) => (
                    <DropdownMenuCheckboxItem
                        key={option.value}
                        checked={isSelected(option.value)}
                        onCheckedChange={(checked) => toggle(option, checked === true)}
                        // Keep the menu open to tick several values.
                        onSelect={(event) => event.preventDefault()}
                        className="px-3 py-2"
                    >
                        <DynamicLabel
                            value={option.value ?? ''}
                            labelRenderer={option.labelRenderer ?? group.labelRenderer}
                            fallbackLabel={option.label}
                        />
                    </DropdownMenuCheckboxItem>
                ))}
            </DropdownMenuContent>
        </DropdownMenu>
    );
}
