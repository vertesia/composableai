import { useUITranslation } from '@vertesia/ui/i18n';
import { type SyntheticEvent, useState } from 'react';
import { InputList } from '../../InputList';
import { Button } from '../button';
import { Input } from '../input';
import { Popover, PopoverContent, PopoverTrigger, usePopoverContext } from '../popover';
import { FILTER_BUTTON_ATTRIBUTE, useFilterContext, useOwnFilterButton } from './filterBar';
import { FilterTrigger } from './filterTrigger';
import type { Filter, FilterGroup, FilterOption } from './types';

interface FilterTextButtonProps {
    /** The `name` of a `text` or `stringList` filter group of the surrounding `FilterProvider`. */
    name: string;
}

/**
 * A free-text filter shown in the toolbar instead of inside `FilterBtn` (a name, an id, tags): a button named after
 * the group, opening a field. Enter or Apply sets the filter, which combines with the search field and the other
 * filters; the button writes it ("Name: invoice", "Tags: 2"). A `stringList` group takes several values (tags).
 *
 * The group then leaves `FilterBtn` and `FilterBar`, unless the toolbar has no room for the button.
 */
export function FilterTextButton({ name }: FilterTextButtonProps) {
    const { filters, filterGroups } = useFilterContext();
    const { t } = useUITranslation();
    const group = filterGroups.find((g) => g.name === name);
    const collapsed = useOwnFilterButton(name, [name]);

    if (!group || collapsed) return null;

    const values = readValues(filters.find((f) => f.name === name));
    const label = group.placeholder ?? group.name;
    const selection =
        values.length === 1 ? (
            values[0]
        ) : values.length > 1 ? (
            <>
                <span aria-hidden="true">{values.length}</span>
                <span className="sr-only">{t('filter.selectedCount', { count: values.length })}</span>
            </>
        ) : undefined;

    return (
        <Popover>
            <PopoverTrigger asChild>
                <FilterTrigger
                    {...{ [FILTER_BUTTON_ATTRIBUTE]: name }}
                    selection={selection}
                    tooltip={values.length > 1 ? values.map((value) => <div key={value}>{value}</div>) : undefined}
                >
                    {label}
                </FilterTrigger>
            </PopoverTrigger>
            <PopoverContent align="start" sideOffset={8} className="w-72 p-2" aria-label={label}>
                <TextMenu group={group} label={label} initial={values} />
            </PopoverContent>
        </Popover>
    );
}

function TextMenu({ group, label, initial }: { group: FilterGroup; label: string; initial: string[] }) {
    const { setFilters } = useFilterContext();
    const { t } = useUITranslation();
    const popover = usePopoverContext();
    const list = group.type === 'stringList';
    const [text, setText] = useState(list ? '' : (initial[0] ?? ''));
    const [items, setItems] = useState(initial);

    const apply = (next: string[]) => {
        setFilters((current) => {
            const others = current.filter((filter) => filter.name !== group.name);
            if (next.length === 0) return others;
            const filter: Filter = list
                ? { name: group.name, placeholder: group.placeholder, type: 'stringList', value: next }
                : {
                      name: group.name,
                      placeholder: group.placeholder,
                      type: 'text',
                      value: [{ value: next[0], label: next[0] }],
                  };
            return [...others, filter];
        });
        popover.close();
    };
    const submit = (event: SyntheticEvent) => {
        event.preventDefault();
        apply(list ? items : [text.trim()].filter(Boolean));
    };

    return (
        <form
            onSubmit={submit}
            // Tags: Enter adds the word typed (the list's own key); on an empty field, it applies them.
            onKeyDown={(event) => {
                if (list && event.key === 'Enter' && !(event.target as HTMLInputElement).value?.trim()) submit(event);
            }}
            className="flex flex-col gap-2"
        >
            {list ? (
                <InputList value={items} onChange={setItems} placeholder={label} autoFocus />
            ) : (
                <Input value={text} onChange={setText} placeholder={label} aria-label={label} autoFocus />
            )}
            <div className="flex items-center justify-between gap-2">
                {initial.length > 0 ? (
                    <Button variant="ghost" size="sm" className="text-info" onClick={() => apply([])}>
                        {t('filter.removeFilter', { name: label })}
                    </Button>
                ) : (
                    <span />
                )}
                <Button type="submit" size="sm">
                    {t('filter.apply')}
                </Button>
            </div>
        </form>
    );
}

/** The filter's values as text: the tags, or the one text. */
function readValues(filter: Filter | undefined): string[] {
    return ((filter?.value ?? []) as (FilterOption | string)[])
        .map((item) => (typeof item === 'string' ? item : String(item.value ?? '')))
        .filter(Boolean);
}
