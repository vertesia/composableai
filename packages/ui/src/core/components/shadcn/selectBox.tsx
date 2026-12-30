import { useUITranslation } from '@vertesia/ui/i18n';
import clsx from 'clsx';
import { Command as CommandPrimitive } from 'cmdk';
import { isEqual } from 'lodash-es';
import { AlertTriangle, Check, ChevronsUpDown, LoaderCircle, SearchIcon, SquarePlus, X } from 'lucide-react';
import { type ReactNode, useEffect, useId, useMemo, useRef, useState } from 'react';
import { Button } from './button';
import { Command, CommandEmpty, CommandGroup, CommandItem, CommandList } from './command';
import { Popover, PopoverContent, PopoverTrigger } from './popover';
import { VTooltip } from './tooltip';

export interface SelectBoxBaseProps<T> {
    options: T[] | undefined;
    optionLabel?: (option: T) => React.ReactNode;
    /**
     * Optional grouping. Returns the group heading for an option; options that return the same
     * heading are rendered together beneath it. Groups appear in order of first occurrence in
     * `options`, so the caller controls group order by ordering the options accordingly.
     */
    groupBy?: (option: T) => string;
    onBlur?: () => void;
    onKeyDown?: (e: React.KeyboardEvent, isOpen: boolean) => void;
    label?: string;
    placeholder?: string;
    addNew?: () => void;
    addNewLabel?: string;
    disabled?: boolean;
    filterBy?: string | ((o: T) => string);
    by?: (keyof T & string) | ((a: T, z: T) => boolean);
    className?: string;
    popupClass?: string;
    isClearable?: boolean;
    border?: boolean;
    inline?: boolean;
    clearIcon?: ReactNode;
    clearTitle?: string;
    isLoading?: boolean;
    /** Show warning when value is not in options list (default: true) */
    warnOnMissingValue?: boolean;
    /** Custom warning message when value is not in options */
    missingValueWarning?: string;
    /** Accessible name. Defaults to the `label` prop when provided. Required when icon-only. */
    'aria-label'?: string;
    /** Id of an element that labels the trigger. Use when there is a visible external label. */
    'aria-labelledby'?: string;
    /** Id forwarded to the trigger button. Required for FormItem's auto-wiring to work. */
    id?: string;
    /** Ids of elements describing the control (e.g. FormItem helpText/error). Forwarded to the trigger. */
    'aria-describedby'?: string;
    /** Marks the control invalid. Forwarded to the trigger and combined with the internal
     *  missing-value detection (either being truthy yields aria-invalid="true"). */
    'aria-invalid'?: boolean | 'true' | 'false';
}

interface SelectBoxSingleProps<T> extends SelectBoxBaseProps<T> {
    multiple?: false;
    value?: T;
    onChange: (option: T) => void;
}

interface SelectBoxMultipleProps<T> extends SelectBoxBaseProps<T> {
    multiple: true;
    value?: T[];
    onChange: (options: T[]) => void;
}

type SelectBoxProps<T> = SelectBoxSingleProps<T> | SelectBoxMultipleProps<T>;

export function SelectBox<T = unknown>({
    options,
    optionLabel,
    groupBy,
    value,
    onChange,
    addNew,
    addNewLabel,
    disabled,
    filterBy,
    label,
    placeholder,
    className,
    popupClass,
    isClearable,
    border = true,
    multiple = false,
    by,
    inline = false,
    isLoading = false,
    warnOnMissingValue = true,
    missingValueWarning,
    clearIcon,
    clearTitle,
    'aria-label': ariaLabelProp,
    'aria-labelledby': ariaLabelledByProp,
    id: idProp,
    'aria-describedby': ariaDescribedByProp,
    'aria-invalid': ariaInvalidProp,
}: Readonly<SelectBoxProps<T>>) {
    const wrapperRef = useRef<HTMLDivElement>(null);
    const listRef = useRef<HTMLDivElement | null>(null);
    const searchRef = useRef<HTMLInputElement>(null);
    const { t } = useUITranslation();
    const triggerId = useId();
    const listName = ariaLabelProp ?? label ?? placeholder;
    // With an `id`, the label is elsewhere (FormItem) and names the trigger: the list takes its name, as it does when
    // nothing else names it.
    const listLabelledBy =
        ariaLabelProp || label
            ? undefined
            : (ariaLabelledByProp ?? idProp ?? (placeholder || inline ? undefined : triggerId));
    const [open, setOpen] = useState(false);
    const [width, setWidth] = useState<number>(0);
    const [filterValue, setFilterValue] = useState('');
    const popupId = useId();
    const placeholderId = useId();
    const valueId = useId();

    // Check if value is in options list (for single select only)
    const isMissingValue = useMemo(() => {
        if (!warnOnMissingValue || multiple || value == null || !options) return false;
        // Use the isOptionsEqual helper which respects the 'by' comparator
        return !options.some((opt) => {
            if (typeof by === 'string') {
                return getProperty(opt, by) === getProperty(value, by);
            } else if (typeof by === 'function') {
                return by(opt, value as T);
            } else {
                return isEqual(opt, value);
            }
        });
    }, [warnOnMissingValue, multiple, value, options, by]);

    useEffect(() => {
        const element = wrapperRef.current;
        if (!element) {
            return;
        }

        const updateWidth = () => {
            const contentWidth = element.getBoundingClientRect().width;
            setWidth(contentWidth);
        };

        const resizeObserver = new ResizeObserver(() => {
            updateWidth();
        });

        updateWidth();
        resizeObserver.observe(element);

        return () => {
            resizeObserver.disconnect();
        };
    }, []);

    const _onClick = (opt: T) => {
        if (multiple) {
            const currentValues = Array.isArray(value) ? value : [];
            const isSelected = isOptionSelected(opt, currentValues);

            if (isSelected) {
                // Remove from selection
                const newValues = currentValues.filter((v) => !isOptionsEqual(v, opt));
                (onChange as (options: T[]) => void)(newValues);
            } else {
                // Add to selection
                (onChange as (options: T[]) => void)([...currentValues, opt]);
            }
            // Don't close the popover in multiple mode
        } else {
            (onChange as (option: T) => void)(opt);
            setOpen(false);
        }
    };

    // Helper function to check if an option is selected
    const isOptionSelected = (option: T, selectedValues: T[]): boolean => {
        if (!selectedValues || selectedValues.length === 0) return false;
        return selectedValues.some((v) => isOptionsEqual(v, option));
    };

    // Helper function to compare options for equality
    const isOptionsEqual = (a: T, b: T): boolean => {
        // Handle null/undefined values
        if (a == null || b == null) {
            return a === b;
        }

        if (typeof by === 'string') {
            return getProperty(a, by) === getProperty(b, by);
        } else if (typeof by === 'function') {
            return by(a, b);
        } else {
            return isEqual(a, b);
        }
    };

    let filteredOptions = options || [];

    function getFilterByFn<T>(filterBy?: string | ((o: T) => string)) {
        if (!filterBy) {
            return (o: T) => String(o).toLowerCase();
        } else if (typeof filterBy === 'string') {
            return (o: T) => String(getProperty(o, filterBy)).toLowerCase();
        } else {
            return (o: T) => filterBy(o).toLowerCase();
        }
    }

    const filterLc = filterValue.toLowerCase();
    const filterFn = getFilterByFn(filterBy);
    filteredOptions = filteredOptions.filter((o) => filterFn(o).includes(filterLc));

    const renderSingleValue = () => {
        if (!value || (Array.isArray(value) && value.length === 0)) {
            return <span className="text-muted">{placeholder}</span>;
        }
        const singleValue = Array.isArray(value) ? value[0] : value;
        return optionLabel ? optionLabel(singleValue) : (singleValue as string);
    };

    const renderMultipleValue = () => {
        const arrayValue = Array.isArray(value) ? value : value ? [value] : [];

        if (arrayValue.length === 0) {
            return <span className="text-muted">{placeholder}</span>;
        }

        if (arrayValue.length === 1) {
            return optionLabel ? optionLabel(arrayValue[0]) : (arrayValue[0] as string);
        }

        return (
            <div className="flex flex-wrap gap-1">
                {arrayValue.slice(0, 1).map((item, index) => (
                    <span
                        key={`chip-${index}`}
                        className="inline-flex items-center gap-1 px-2 py-1 text-xs bg-muted rounded"
                    >
                        {optionLabel ? optionLabel(item) : (item as string)}
                    </span>
                ))}
                {arrayValue.length > 1 && (
                    <span className="inline-flex items-center px-2 py-1 text-xs bg-muted rounded">
                        {t('layout.moreItems', { count: arrayValue.length - 1 })}
                    </span>
                )}
            </div>
        );
    };

    const renderOption = (opt: T, key: React.Key) => {
        const isSelected = multiple
            ? isOptionSelected(opt, Array.isArray(value) ? value : [])
            : value != null
              ? isOptionsEqual(value as T, opt)
              : false;

        return (
            <CommandItem
                key={`option-${key}`}
                // What tells the options apart for the keyboard: two of them may show the same text.
                value={String(key)}
                onSelect={() => _onClick(opt)}
                // `aria-selected` is the highlighted option, which cmdk sets.
                aria-checked={isSelected}
                className="w-full"
            >
                <div className="w-full flex justify-between items-center cursor-pointer">
                    <div className="w-full truncate text-start">{optionLabel ? optionLabel(opt) : (opt as string)}</div>
                    {isSelected && <Check className="size-4" />}
                </div>
            </CommandItem>
        );
    };

    // Group filtered options by `groupBy`, preserving first-occurrence order of groups.
    const groupedOptions = (() => {
        if (!groupBy) return null;
        const groups: { key: string; items: T[] }[] = [];
        const byKey = new Map<string, T[]>();
        for (const opt of filteredOptions) {
            const key = groupBy(opt);
            let bucket = byKey.get(key);
            if (!bucket) {
                bucket = [];
                byKey.set(key, bucket);
                groups.push({ key, items: bucket });
            }
            bucket.push(opt);
        }
        return groups;
    })();

    // Render the options list content
    const renderOptionsContent = () => (
        <>
            {/* The options are filtered here, by `filterBy`. The field is in the Command, which handles its arrow keys. */}
            {/* Its label names the search field: the popup and the list say what is chosen. */}
            <Command
                shouldFilter={false}
                label={filterBy && t('layout.search')}
                className={inline ? 'min-h-0 flex-1' : 'overflow-hidden'}
            >
                {filterBy && (
                    <div className="flex justify-start items-center mb-1 shrink-0">
                        <div className="mx-2">
                            <SearchIcon className="size-4" />
                        </div>
                        <CommandPrimitive.Input
                            ref={searchRef}
                            value={filterValue}
                            onValueChange={setFilterValue}
                            // They move the cursor in the text. The Command would take them for the list.
                            onKeyDown={(event) => {
                                if (event.key === 'Home' || event.key === 'End') event.stopPropagation();
                            }}
                            className="m-0 block w-full rounded-md border-0 bg-transparent p-1 text-sm placeholder:text-muted focus:outline-hidden focus:ring-0"
                            placeholder={t('layout.searchPlaceholder')}
                        />
                        {filterValue && (
                            <Button
                                variant="ghost"
                                size="icon"
                                className="size-[24px] shrink-0 p-0"
                                aria-label={t('input.clearSearch')}
                                // Enter is for this button: the Command would choose the highlighted option.
                                onKeyDown={(event) => {
                                    if (event.key === 'Enter') event.stopPropagation();
                                }}
                                onClick={() => {
                                    setFilterValue('');
                                    // This button goes away with the text.
                                    searchRef.current?.focus();
                                }}
                            >
                                <X className="size-4" />
                            </Button>
                        )}
                    </div>
                )}
                <CommandList
                    label={listName}
                    aria-labelledby={listLabelledBy}
                    aria-multiselectable={multiple || undefined}
                    // Enter chooses too: the Command handles it.
                    onKeyDown={(event) => {
                        if (event.key !== ' ' || event.target !== listRef.current) return;
                        event.preventDefault();
                        listRef.current?.querySelector<HTMLElement>('[role="option"][aria-selected="true"]')?.click();
                    }}
                    ref={(list) => {
                        listRef.current = list;
                        // Without a search field, the list itself has the focus, and says which option is highlighted.
                        // Not a prop: cmdk replaces it.
                        if (list && !filterBy) list.tabIndex = 0;
                    }}
                    className={clsx(
                        'overflow-y-auto outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring',
                        inline ? 'min-h-0 flex-1' : 'max-h-[200px]',
                    )}
                    onWheel={(e) => {
                        e.currentTarget.scrollTop += e.deltaY;
                    }}
                >
                    <CommandEmpty>{t('input.noResultFound')}</CommandEmpty>
                    {groupedOptions ? (
                        groupedOptions.map((group) => (
                            <CommandGroup
                                key={group.key}
                                heading={group.key}
                                className="[&_[cmdk-group-heading]]:text-muted [&_[cmdk-group-heading]]:border-b [&_[cmdk-group-heading]]:border-border [&_[cmdk-group-heading]]:ml-[-0.5rem] [&_[cmdk-group-heading]]:text-xs"
                            >
                                {group.items.map((opt, index) => renderOption(opt, `${group.key}-${index}`))}
                            </CommandGroup>
                        ))
                    ) : (
                        <CommandGroup>{filteredOptions?.map((opt, index) => renderOption(opt, index))}</CommandGroup>
                    )}
                </CommandList>
            </Command>
            {addNew && (
                <div className="p-1">
                    <button
                        type="button"
                        onClick={addNew}
                        className={clsx(
                            'w-full text-start gap-x-2 px-2 py-1.5 truncate group flex rounded-md items-center text-sm cursor-pointer hover:bg-muted bg-transparent border-0',
                        )}
                    >
                        <SquarePlus size={16} strokeWidth={1.25} absoluteStrokeWidth />
                        {addNewLabel}
                    </button>
                </div>
            )}
        </>
    );

    if (inline) {
        return (
            <div
                className={clsx(
                    'flex flex-col',
                    className,
                    border && 'border border-border rounded-md',
                    'bg-popover p-1',
                    popupClass,
                )}
            >
                {isLoading ? (
                    <div className="flex justify-center items-center p-2 text-muted text-sm">
                        <LoaderCircle className="size-4 animate-spin" />
                    </div>
                ) : (
                    renderOptionsContent()
                )}
            </div>
        );
    }

    const hasValue = !!value && (!Array.isArray(value) || value.length > 0);
    const showClear = !!isClearable && hasValue;

    // Accessible name: an explicit aria-label or aria-labelledby, else what the trigger shows: the label and the value.
    // Without a label, the placeholder says what the value is for, also once there is a value. With an `id`, the label
    // is elsewhere (FormItem).
    const isNamedByPlaceholder =
        !label && !ariaLabelProp && !ariaLabelledByProp && !idProp && !isLoading && hasValue && !!placeholder;
    const ariaLabelledBy = ariaLabelledByProp ?? (isNamedByPlaceholder ? `${placeholderId} ${valueId}` : undefined);

    // A name from elsewhere replaces the text of the trigger, so the value is its description.
    const isValueInName = !ariaLabelProp && !ariaLabelledByProp && !idProp;
    const describedBy = clsx(!isValueInName && !isLoading && valueId, ariaDescribedByProp) || undefined;

    // aria-invalid resolves to true if either the consumer set it or the
    // internal missing-value check fires. Either truthy yields "true".
    const ariaInvalid =
        ariaInvalidProp === true || ariaInvalidProp === 'true' || isMissingValue
            ? true
            : ariaInvalidProp === false || ariaInvalidProp === 'false'
              ? false
              : undefined;

    return (
        <Popover open={open} onOpenChange={setOpen}>
            {/* Consumer `className` is applied to the wrapper (the visible bounding box)
                so width/spacing overrides size the popover correctly. The trigger button
                is always w-full of the wrapper; the absolutely-positioned clear button
                is positioned relative to the wrapper. */}
            <div ref={wrapperRef} className={clsx('relative', className)}>
                <PopoverTrigger asChild>
                    <button
                        type="button"
                        id={idProp ?? triggerId}
                        disabled={disabled || isLoading}
                        aria-haspopup="dialog"
                        aria-expanded={open}
                        aria-controls={popupId}
                        aria-label={
                            ariaLabelProp ?? (isLoading && !ariaLabelledByProp ? (label ?? placeholder) : undefined)
                        }
                        aria-labelledby={ariaLabelledBy}
                        aria-describedby={describedBy}
                        aria-invalid={ariaInvalid}
                        className={clsx(
                            isLoading
                                ? 'flex w-full justify-center items-center gap-2 border border-input rounded-md p-2 text-muted text-sm bg-transparent'
                                : clsx(
                                      border &&
                                          (isMissingValue || ariaInvalid
                                              ? 'border border-destructive'
                                              : 'border border-input'),
                                      'flex w-full flex-row gap-2 items-center justify-between p-2 rounded-md group bg-transparent text-inherit text-start',
                                      'focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring',
                                      !disabled ? 'cursor-pointer hover:bg-muted' : 'cursor-not-allowed text-muted',
                                      // Leave room for the absolutely-positioned clear button on the right.
                                      showClear && 'pe-10',
                                  ),
                        )}
                    >
                        {isLoading ? (
                            <LoaderCircle className="size-4 animate-spin" />
                        ) : (
                            <>
                                <div
                                    className={clsx(
                                        'flex flex-col w-full rounded-md text-sm min-h-6 items-center justify-center truncate',
                                    )}
                                >
                                    {label && <div className="w-full text-start text-xs font-semibold">{label}</div>}
                                    <div
                                        id={valueId}
                                        className={clsx('w-full text-start ', isMissingValue && 'text-destructive')}
                                    >
                                        {isMissingValue && (
                                            <VTooltip
                                                description={missingValueWarning ?? t('input.valueNotInOptions')}
                                                placement="top"
                                                asChild
                                            >
                                                <AlertTriangle className="inline-block size-4 me-1 -mt-0.5 cursor-help" />
                                            </VTooltip>
                                        )}
                                        {multiple ? renderMultipleValue() : renderSingleValue()}
                                    </div>
                                </div>
                                {!disabled && (
                                    <ChevronsUpDown className="size-4 opacity-50 shrink-0" aria-hidden="true" />
                                )}
                            </>
                        )}
                    </button>
                </PopoverTrigger>
                {isNamedByPlaceholder && (
                    <span id={placeholderId} hidden>
                        {placeholder}
                    </span>
                )}
                {showClear && !isLoading && (
                    // Clear is a sibling of the trigger button (not nested) to satisfy
                    // the no-nested-interactives rule. Pointer/keyboard events are
                    // stopped so they don't bubble up and toggle the popover.
                    <Button
                        variant="link"
                        size="icon"
                        disabled={disabled}
                        title={clearTitle || t('input.clearSelection')}
                        onClick={(e) => {
                            e.stopPropagation();
                            if (multiple) {
                                (onChange as (options: T[]) => void)([] as T[]);
                            } else {
                                (onChange as (option: T) => void)(undefined as T);
                            }
                        }}
                        onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                                e.stopPropagation();
                            }
                        }}
                        className="absolute inset-e-2 top-1/2 size-[24px] -translate-y-1/2 hover:bg-muted/20 rounded p-1"
                    >
                        {clearIcon ? clearIcon : <X className="size-4" />}
                    </Button>
                )}
            </div>

            <PopoverContent
                id={popupId}
                aria-label={listName}
                aria-labelledby={listLabelledBy}
                onOpenAutoFocus={(event) => {
                    if (filterBy) return;
                    event.preventDefault();
                    listRef.current?.focus();
                }}
                style={{ width: `${width}px`, zIndex: 1000000 }}
                className={clsx('min-w-[8rem] w-64 bg-popover p-1 border shadow', 'divide-y divide-border', popupClass)}
            >
                {renderOptionsContent()}
            </PopoverContent>
        </Popover>
    );
}

function getProperty(value: unknown, key: string): unknown {
    return typeof value === 'object' && value !== null ? (value as Record<string, unknown>)[key] : undefined;
}
