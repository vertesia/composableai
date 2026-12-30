import { useUITranslation } from '@vertesia/ui/i18n';
import clsx from 'clsx';
import { X } from 'lucide-react';
import { useContext, useEffect, useId, useRef, useState } from 'react';
import { onActivateKey } from '../utils/a11y.js';
import { fieldLabelId } from './libs/fieldLabel';
import { Popover, PopoverAnchor, PopoverContent, PopoverContext } from './shadcn/popover';

interface TagsInputProps {
    options: string[];
    value: string[];
    onChange: (selected: string[]) => void;
    onOptionsChange?: (options: string[]) => void;
    placeholder?: string;
    className?: string;
    disabled?: boolean;
    layout?: 'horizontal' | 'vertical';
    creatable?: boolean;
    createText?: string;
    maxDropdownHeight?: number;
    id?: string;
    /** Accessible name of the field. Defaults to the placeholder, which is not shown once there is a value. */
    'aria-label'?: string;
    'aria-labelledby'?: string;
    'aria-describedby'?: string;
    'aria-invalid'?: boolean | 'true' | 'false';
}

function TagsInputContent({
    options,
    value,
    onChange,
    onOptionsChange,
    placeholder,
    className,
    disabled,
    layout = 'horizontal',
    creatable = false,
    createText,
    maxDropdownHeight = 200,
    id,
    'aria-label': ariaLabel,
    'aria-labelledby': ariaLabelledBy,
    ...ariaProps
}: TagsInputProps) {
    const { t } = useUITranslation();
    const listId = useId();
    const optionId = (index: number) => `${listId}-${index}`;
    const popoverContext = useContext(PopoverContext);
    const [searchTerm, setSearchTerm] = useState('');
    const [askedIndex, setHighlightedIndex] = useState(0);
    const [width, setWidth] = useState<number>(0);
    const [pendingDeleteIndex, setPendingDeleteIndex] = useState<number | null>(null);
    const inputRef = useRef<HTMLInputElement>(null);
    const triggerRef = useRef<HTMLDivElement>(null);
    const dropdownRef = useRef<HTMLDivElement>(null);
    const highlightedItemRef = useRef<HTMLElement | null>(null);

    const isOpen = popoverContext?.open ?? false;
    const setIsOpen = popoverContext?.setOpen ?? (() => {});

    // Measure trigger width for popover
    useEffect(() => {
        const element = triggerRef.current;
        if (!element) return;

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

    // Filter options based on search term and exclude already selected
    const filteredOptions = options.filter(
        (option) => !value.includes(option) && option.toLowerCase().includes(searchTerm.toLowerCase()),
    );

    // Check if create option should be shown
    const showCreateOption = creatable && searchTerm && !value.includes(searchTerm) && !options.includes(searchTerm);

    // Total number of items (filtered options + create option if shown)
    const totalItems = filteredOptions.length + (showCreateOption ? 1 : 0);

    // The list may have become shorter since the user moved in it.
    const highlightedIndex = Math.max(0, Math.min(askedIndex, totalItems - 1));

    // Clear pending delete when user starts typing
    useEffect(() => {
        if (searchTerm !== '') {
            setPendingDeleteIndex(null);
        }
    }, [searchTerm]);

    // Scroll highlighted item into view
    useEffect(() => {
        if (isOpen && highlightedIndex >= 0 && highlightedItemRef.current && dropdownRef.current) {
            highlightedItemRef.current.scrollIntoView({
                block: 'nearest',
                behavior: 'smooth',
            });
        }
    }, [highlightedIndex, isOpen]);

    // Clear search term when popover closes and refocus input when it opens
    useEffect(() => {
        if (!isOpen) {
            setSearchTerm('');
            setHighlightedIndex(0);
        } else {
            // Ensure input stays focused when popover opens
            inputRef.current?.focus();
        }
    }, [isOpen]);

    useEffect(() => {
        if (!isOpen) {
            return;
        }

        const isInsideTagsInput = (target: EventTarget | null) => {
            return (
                target instanceof Node &&
                (triggerRef.current?.contains(target) === true || dropdownRef.current?.contains(target) === true)
            );
        };
        const closeOnOutsidePointer = (event: PointerEvent) => {
            if (!isInsideTagsInput(event.target)) {
                setIsOpen(false);
            }
        };
        const closeOnOutsideFocus = (event: FocusEvent) => {
            if (!isInsideTagsInput(event.target)) {
                setIsOpen(false);
            }
        };
        const closeOnWindowBlur = () => {
            setIsOpen(false);
        };

        document.addEventListener('pointerdown', closeOnOutsidePointer, true);
        document.addEventListener('focusin', closeOnOutsideFocus, true);
        window.addEventListener('blur', closeOnWindowBlur);
        document.addEventListener('visibilitychange', closeOnWindowBlur);
        return () => {
            document.removeEventListener('pointerdown', closeOnOutsidePointer, true);
            document.removeEventListener('focusin', closeOnOutsideFocus, true);
            window.removeEventListener('blur', closeOnWindowBlur);
            document.removeEventListener('visibilitychange', closeOnWindowBlur);
        };
    }, [isOpen, setIsOpen]);

    const handleSelect = (option: string) => {
        onChange([...value, option]);
        setSearchTerm('');
        setIsOpen(false);
        setHighlightedIndex(0);
        setPendingDeleteIndex(null);
    };

    const handleCreate = (newTag: string) => {
        // Add to value
        onChange([...value, newTag]);
        // Add to options if callback provided
        if (onOptionsChange && !options.includes(newTag)) {
            onOptionsChange([...options, newTag]);
        }
        setSearchTerm('');
        setIsOpen(false);
        setHighlightedIndex(0);
        setPendingDeleteIndex(null);
    };

    const handleRemove = (option: string, e: React.MouseEvent) => {
        e.stopPropagation();
        onChange(value.filter((v) => v !== option));
        setPendingDeleteIndex(null);
    };

    const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
        // Handle special keys
        if (e.key === 'Enter' && isOpen && totalItems > 0) {
            e.preventDefault();
            e.stopPropagation();
            // Check if we're selecting the create option
            if (highlightedIndex === filteredOptions.length && showCreateOption) {
                handleCreate(searchTerm);
            } else if (highlightedIndex < filteredOptions.length) {
                handleSelect(filteredOptions[highlightedIndex]);
            }
            return;
        }

        if (e.key === 'ArrowDown') {
            e.preventDefault();
            e.stopPropagation();
            if (!isOpen) {
                setIsOpen(true);
            } else {
                setHighlightedIndex(Math.min(highlightedIndex + 1, totalItems - 1));
            }
            return;
        }

        if (e.key === 'ArrowUp') {
            e.preventDefault();
            e.stopPropagation();
            if (!isOpen) {
                setIsOpen(true);
            } else {
                setHighlightedIndex(Math.max(highlightedIndex - 1, 0));
            }
            return;
        }

        if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            setIsOpen(false);
            return;
        }

        if (e.key === 'Backspace' && searchTerm === '' && value.length > 0) {
            // Two-step deletion: first backspace marks for deletion, second backspace deletes
            e.stopPropagation();
            const lastIndex = value.length - 1;

            if (pendingDeleteIndex === lastIndex) {
                // Second backspace: actually delete the item
                onChange(value.slice(0, -1));
                setPendingDeleteIndex(null);
            } else {
                // First backspace: mark for deletion
                setPendingDeleteIndex(lastIndex);
            }
            return;
        }

        // For any other key (typing characters), open dropdown
        if (!isOpen && e.key.length === 1) {
            setIsOpen(true);
        }
    };

    const handleInputClick = (e: React.MouseEvent<HTMLInputElement>) => {
        e.stopPropagation();
        if (!disabled) {
            setIsOpen(true);
        }
    };

    const handleInputFocus = () => {
        if (!disabled) {
            setIsOpen(true);
        }
    };

    const handleContainerClick = () => {
        if (!disabled) {
            inputRef.current?.focus();
            setIsOpen(true);
        }
    };

    return (
        <div className={clsx('relative', className)}>
            <PopoverAnchor asChild>
                {/* biome-ignore lint/a11y/noStaticElementInteractions: a click beside the input goes to the input. */}
                {/* biome-ignore lint/a11y/useKeyWithClickEvents: same — the keyboard is on the input. */}
                <div
                    ref={triggerRef}
                    className={clsx(
                        'min-h-[40px] w-full rounded-md border border-input bg-background px-3 py-2',
                        'flex items-center gap-1',
                        layout === 'horizontal' ? 'flex-wrap' : 'flex-col items-stretch',
                        'cursor-text',
                        'ring-offset-background',
                        disabled && 'opacity-50 cursor-not-allowed',
                        isOpen ? 'ring-1 ring-inset ring-ring' : '',
                    )}
                    onClick={handleContainerClick}
                >
                    {/* Selected Items Badges - Vertical Layout */}
                    {layout === 'vertical' && value.length > 0 && (
                        <div className="flex flex-col gap-1 w-full">
                            {value.map((item, index) => (
                                <span
                                    key={item}
                                    className={clsx(
                                        'inline-flex items-center justify-between gap-2 px-2 py-1 text-sm bg-info text-info ring-1 ring-info/30 rounded-md w-full transition-all',
                                        pendingDeleteIndex === index && 'ring-2 ring-destructive shadow-md',
                                    )}
                                >
                                    <span className="truncate">{item}</span>
                                    <button
                                        type="button"
                                        onClick={(e) => handleRemove(item, e)}
                                        disabled={disabled}
                                        aria-label={t('input.removeItem', { item })}
                                        className="hover:bg-info rounded-sm transition-colors shrink-0"
                                    >
                                        <X className="h-3 w-3" />
                                    </button>
                                </span>
                            ))}
                        </div>
                    )}

                    {/* Selected Items Badges - Horizontal Layout */}
                    {layout === 'horizontal' &&
                        value.map((item, index) => (
                            <span
                                key={item}
                                className={clsx(
                                    'inline-flex items-center gap-1 px-2 py-1 text-sm bg-info text-info ring-1 ring-info/30 rounded-md transition-all',
                                    pendingDeleteIndex === index && 'ring-2 ring-destructive shadow-md',
                                )}
                            >
                                {item}
                                <button
                                    type="button"
                                    onClick={(e) => handleRemove(item, e)}
                                    disabled={disabled}
                                    aria-label={t('input.removeItem', { item })}
                                    className="hover:bg-info rounded-sm transition-colors"
                                >
                                    <X className="h-3 w-3" />
                                </button>
                            </span>
                        ))}

                    {/* Search Input */}
                    <input
                        ref={inputRef}
                        type="text"
                        id={id}
                        role="combobox"
                        aria-label={ariaLabel ?? (id || ariaLabelledBy ? undefined : placeholder)}
                        aria-labelledby={ariaLabelledBy}
                        {...ariaProps}
                        aria-autocomplete="list"
                        aria-expanded={isOpen && totalItems > 0}
                        aria-controls={isOpen && totalItems > 0 ? listId : undefined}
                        aria-activedescendant={isOpen && totalItems > 0 ? optionId(highlightedIndex) : undefined}
                        value={searchTerm}
                        onChange={(e) => {
                            setSearchTerm(e.target.value);
                            setHighlightedIndex(0);
                        }}
                        onKeyDown={handleKeyDown}
                        onClick={handleInputClick}
                        onFocus={handleInputFocus}
                        disabled={disabled}
                        placeholder={value.length === 0 ? placeholder : ''}
                        className={clsx(
                            'flex-1 min-w-[120px] bg-transparent text-sm',
                            'placeholder:text-muted',
                            'border-none outline-none focus:outline-none focus:ring-0 p-0 m-0',
                            layout === 'vertical' && 'w-full',
                        )}
                    />
                </div>
            </PopoverAnchor>

            <PopoverContent
                // Only the list in it counts: the focus stays in the field.
                role="presentation"
                style={{ width: `${width}px` }}
                className="p-0 bg-popover border border-border shadow-lg"
                align="start"
                side="bottom"
                onOpenAutoFocus={(e) => {
                    // Prevent the popover from stealing focus from the input
                    e.preventDefault();
                }}
                onInteractOutside={(e) => {
                    // The field is outside the popover, and in use with it.
                    if (e.target instanceof Node && triggerRef.current?.contains(e.target)) e.preventDefault();
                }}
            >
                <div ref={dropdownRef} className="overflow-y-auto" style={{ maxHeight: `${maxDropdownHeight}px` }}>
                    {filteredOptions.length === 0 && !showCreateOption ? (
                        <div role="status" className="px-3 py-2 text-sm text-muted">
                            {searchTerm ? t('input.noOptionsFound') : t('input.noMoreOptions')}
                        </div>
                    ) : (
                        <div
                            id={listId}
                            role="listbox"
                            aria-label={ariaLabel ?? placeholder}
                            aria-labelledby={ariaLabelledBy ?? fieldLabelId(id, ariaLabel)}
                            className="py-1"
                        >
                            {filteredOptions.map((option, index) => (
                                <div
                                    key={option}
                                    id={optionId(index)}
                                    ref={(el) => {
                                        if (index === highlightedIndex) {
                                            highlightedItemRef.current = el;
                                        }
                                    }}
                                    role="option"
                                    aria-selected={index === highlightedIndex}
                                    tabIndex={-1}
                                    onClick={() => handleSelect(option)}
                                    onKeyDown={onActivateKey(() => handleSelect(option))}
                                    onMouseEnter={() => setHighlightedIndex(index)}
                                    className={clsx(
                                        'px-3 py-2 text-sm cursor-pointer transition-colors',
                                        index === highlightedIndex ? 'bg-info text-foreground' : 'hover:bg-muted/50',
                                    )}
                                >
                                    {option}
                                </div>
                            ))}
                            {showCreateOption && (
                                <div
                                    id={optionId(filteredOptions.length)}
                                    ref={(el) => {
                                        if (highlightedIndex === filteredOptions.length) {
                                            highlightedItemRef.current = el;
                                        }
                                    }}
                                    role="option"
                                    aria-selected={highlightedIndex === filteredOptions.length}
                                    tabIndex={-1}
                                    onClick={() => handleCreate(searchTerm)}
                                    onKeyDown={onActivateKey(() => handleCreate(searchTerm))}
                                    onMouseEnter={() => setHighlightedIndex(filteredOptions.length)}
                                    className={clsx(
                                        'px-3 py-2 text-sm cursor-pointer transition-colors text-info',
                                        filteredOptions.length > 0 && 'border-t border-border',
                                        highlightedIndex === filteredOptions.length ? 'bg-info' : 'hover:bg-muted/50',
                                    )}
                                >
                                    {createText?.replace('%value%', searchTerm) ??
                                        t('input.createOption', { value: searchTerm })}
                                </div>
                            )}
                        </div>
                    )}
                </div>
            </PopoverContent>
        </div>
    );
}

export function TagsInput(props: TagsInputProps) {
    return (
        <Popover click>
            <TagsInputContent {...props} />
        </Popover>
    );
}
