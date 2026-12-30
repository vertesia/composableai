import { useUITranslation } from '@vertesia/ui/i18n';
import { type ReactNode, useRef } from 'react';
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuTrigger } from '../dropdown';
import { DynamicLabel } from './DynamicLabel';
import { FILTER_BUTTON_ATTRIBUTE, useFilterContext, useOwnFilterButton } from './filterBar';
import { HIDE_FACET_COUNT, withoutFacetCount } from './filterLabel';
import { FilterTrigger } from './filterTrigger';
import type { FilterGroup, FilterGroupOption, FilterOption } from './types';

interface FilterGroupButtonProps {
    /** The `name` of a select filter group of the surrounding `FilterProvider`. */
    name: string;
}

/**
 * A filter shown directly in the toolbar instead of inside `FilterBtn`: a button named after the
 * group, opening the group's values as a checklist. Ticking a value applies it at once, and the
 * button shows it ("Status: completed"), or how many when there are several ("Status: 2").
 *
 * The group then leaves `FilterBtn` and `FilterBar`, so it is never offered or shown twice.
 * Renders nothing until the group has had values (facets not loaded yet). Once shown it stays, even when the
 * results hold no value for it (another filter left none): its menu says so, and the toolbar does not change.
 */
export function FilterGroupButton({ name }: FilterGroupButtonProps) {
    const { filters, setFilters, filterGroups } = useFilterContext();
    const { t } = useUITranslation();
    const current = filterGroups.find((g) => g.name === name);
    // The group as last seen with values: results without any drop it, or empty it, but the button stays.
    const lastWithValues = useRef<FilterGroup | undefined>(undefined);
    if (current?.options?.length) lastWithValues.current = current;
    const group = lastWithValues.current && {
        ...lastWithValues.current,
        // Its name follows the language, also without values.
        ...current,
        options: current?.options ?? [],
    };

    const collapsed = useOwnFilterButton(name, [name]);

    const filter = filters.find((f) => f.name === name);
    const selected = ((filter?.value ?? []) as (FilterOption | string)[]).map((item) => {
        const stored = typeof item === 'string' ? { value: item, label: item } : item;
        // Named from the options, which follow the language: the filter keeps the name of the moment it was chosen.
        const label = group?.options.find((option) => option.value === stored.value)?.label;
        return label ? { ...stored, label } : stored;
    });
    const isSelected = (value?: string) => selected.some((item) => item.value === value);

    // The values come from the facets of the current results: keep the selected ones listed even
    // when the filter itself has removed them from the facets.
    const options: FilterGroupOption[] = [
        ...(group?.options ?? []),
        ...selected.filter((item) => !group?.options?.some((option) => option.value === item.value)),
    ];

    if (!group || collapsed) return null;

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
    const value: ReactNode =
        selected.length === 1 ? (
            <span className={HIDE_FACET_COUNT}>
                <DynamicLabel
                    value={selected[0].value ?? ''}
                    // The group's renderer (a name for an id); a value's own (a status pill) is for the list.
                    labelRenderer={group?.labelRenderer}
                    fallbackLabel={valueText(selected[0])}
                />
            </span>
        ) : selected.length > 1 ? (
            <>
                <span aria-hidden="true">{selected.length}</span>
                <span className="sr-only">{t('filter.selectedCount', { count: selected.length })}</span>
            </>
        ) : undefined;
    return (
        <DropdownMenu>
            <DropdownMenuTrigger asChild>
                <FilterTrigger
                    {...{ [FILTER_BUTTON_ATTRIBUTE]: name }}
                    selection={value}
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
                {options.length === 0 && <p className="px-3 py-2 text-sm text-muted">{t('filter.noValues')}</p>}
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

/** A value as the button writes it: its label without the facet's count ("completed (12)" → "completed"). */
function valueText(item: FilterOption): string {
    const label = typeof item.label === 'string' ? withoutFacetCount(item.label) : '';
    return label || String(item.value ?? '');
}
