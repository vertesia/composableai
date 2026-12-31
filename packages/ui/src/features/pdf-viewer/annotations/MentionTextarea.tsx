import { Avatar, cn, Popover, PopoverAnchor, PopoverContent, Textarea } from '@vertesia/ui/core';
import { useUITranslation } from '@vertesia/ui/i18n';
import { type ComponentProps, type KeyboardEvent, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { mentionQueryAt } from './mentions.js';
import type { PdfAnnotationMention, PdfAnnotationPerson } from './types.js';

interface MentionTextareaProps extends Omit<ComponentProps<typeof Textarea>, 'value' | 'onChange' | 'ref'> {
    value: string;
    onValueChange: (text: string) => void;
    /** The people that were chosen so far. */
    mentions: readonly PdfAnnotationMention[];
    onMention: (mention: PdfAnnotationMention) => void;
    onFindPeople: (query: string, signal: AbortSignal) => Promise<PdfAnnotationPerson[]>;
}

/** The people found for a name, or that they could not be loaded. */
interface Found {
    start: number;
    text: string;
    people: PdfAnnotationPerson[];
    isFailed?: boolean;
}

/**
 * A text field that offers people once an `@` is written. The focus stays in it. It keeps its role, which HTML does not let
 * change, so it says that it has a list with what a text field can have: `aria-autocomplete` and `aria-activedescendant`.
 */
export function MentionTextarea({
    value,
    onValueChange,
    mentions,
    onMention,
    onFindPeople,
    ...props
}: MentionTextareaProps) {
    const { t } = useUITranslation();
    const listId = useId();
    const fieldRef = useRef<HTMLTextAreaElement>(null);
    /** Where the user writes: none before the first key. */
    const [caret, setCaret] = useState<number>();
    /** The list comes back with the focus. */
    const [isAway, setIsAway] = useState(false);
    /** The `@` whose list was closed. */
    const [closedAt, setClosedAt] = useState<number>();
    const [found, setFound] = useState<Found>();
    const [active, setActive] = useState({ text: '', index: 0 });

    const query = caret === undefined || isAway || props.readOnly ? undefined : mentionQueryAt(value, caret, mentions);
    const start = query?.start === closedAt ? undefined : query?.start;
    const text = query?.text ?? '';
    // Kept on the screen while the next ones are searched.
    const shown = start !== undefined && found?.start === start ? found : undefined;
    const isFound = shown?.text === text;
    const isSearching = start !== undefined && !isFound;

    const latestFind = useRef(onFindPeople);
    useLayoutEffect(() => {
        latestFind.current = onFindPeople;
    });
    useEffect(() => {
        if (!isSearching || start === undefined) return;
        const search = new AbortController();
        const isCurrent = () => !search.signal.aborted;
        latestFind.current(text, search.signal).then(
            (people) => {
                if (isCurrent()) setFound({ start, text, people });
            },
            (error: unknown) => {
                if (!isCurrent()) return;
                console.error('Loading the people to mention failed', error);
                setFound({ start, text, people: [], isFailed: true });
            },
        );
        return () => search.abort();
    }, [isSearching, start, text]);
    // The next one asks again, also at the same place.
    useEffect(() => {
        if (start === undefined) setFound(undefined);
    }, [start]);

    const people = shown?.people ?? [];
    let status: string | undefined;
    if (shown?.isFailed) status = t('pdf.peopleNotLoaded');
    else if (isFound && people.length === 0) status = t('pdf.nobodyFound');
    else if (isSearching && people.length === 0) status = t('pdf.searchingPeople');
    // After a space it is most likely not a name.
    const isOpen = start !== undefined && (people.length > 0 || (status !== undefined && !/\s/.test(text)));
    const hasList = isOpen && people.length > 0;
    const activeIndex = active.text === text ? Math.min(active.index, people.length - 1) : 0;
    const optionId = (index: number) => `${listId}-${index}`;

    const activeRef = useRef<HTMLDivElement>(null);
    // biome-ignore lint/correctness/useExhaustiveDependencies: another option is another element
    useEffect(() => {
        // Not returned: it is a promise in some browsers, and React would call it.
        activeRef.current?.scrollIntoView({ block: 'nearest' });
    }, [activeIndex, people]);

    /** Set once the text has the name that was chosen. */
    const nextCaret = useRef<number>(undefined);
    useLayoutEffect(() => {
        if (nextCaret.current === undefined) return;
        fieldRef.current?.setSelectionRange(nextCaret.current, nextCaret.current);
        nextCaret.current = undefined;
    });
    const choose = ({ user, name }: PdfAnnotationPerson) => {
        if (start === undefined || caret === undefined) return;
        const before = `${value.slice(0, start)}@${name} `;
        nextCaret.current = before.length;
        setCaret(undefined);
        onMention({ user, name });
        onValueChange(before + value.slice(caret).replace(/^ /, ''));
    };

    const onKeyDown = (event: KeyboardEvent) => {
        if (!isOpen || event.nativeEvent.isComposing) return;
        if (event.key === 'Escape') setClosedAt(start);
        else if (!hasList) return;
        else if (event.key === 'ArrowDown') setActive({ text, index: (activeIndex + 1) % people.length });
        else if (event.key === 'ArrowUp') setActive({ text, index: (activeIndex + people.length - 1) % people.length });
        else if ((event.key === 'Enter' || event.key === 'Tab') && !event.shiftKey) {
            // Those on the screen may not be the ones for what was just typed.
            if (isFound) choose(people[activeIndex]);
            else if (event.key === 'Tab') return;
        } else return;
        event.preventDefault();
        // The form would close on Escape.
        event.stopPropagation();
    };

    return (
        <Popover open={isOpen}>
            <PopoverAnchor asChild>
                <div>
                    <Textarea
                        {...props}
                        ref={fieldRef}
                        value={value}
                        aria-autocomplete="list"
                        aria-haspopup="listbox"
                        aria-controls={hasList ? listId : undefined}
                        aria-activedescendant={hasList ? optionId(activeIndex) : undefined}
                        onChange={({ target }) => {
                            onValueChange(target.value);
                            setCaret(target.selectionEnd);
                            // It was removed: the next one can be at the same place.
                            if (closedAt !== undefined && target.value[closedAt] !== '@') setClosedAt(undefined);
                        }}
                        onSelect={({ currentTarget: { selectionStart, selectionEnd } }) =>
                            setCaret((current) =>
                                current === undefined || selectionStart !== selectionEnd ? undefined : selectionEnd,
                            )
                        }
                        onKeyDown={onKeyDown}
                        onFocus={() => setIsAway(false)}
                        onBlur={() => setIsAway(true)}
                    />
                </div>
            </PopoverAnchor>
            <PopoverContent
                // Only the list in it counts: the focus stays in the field, which also handles Escape.
                role="presentation"
                align="start"
                className="max-h-56 w-(--radix-popper-anchor-width) min-w-56 overflow-y-auto p-1"
                onOpenAutoFocus={(event) => event.preventDefault()}
                onCloseAutoFocus={(event) => event.preventDefault()}
                onEscapeKeyDown={(event) => event.preventDefault()}
                // A press must not take the focus from the field.
                onMouseDown={(event) => event.preventDefault()}
            >
                {hasList && (
                    <div id={listId} role="listbox" aria-label={t('pdf.people')}>
                        {people.map((person, index) => (
                            // biome-ignore lint/a11y/useKeyWithClickEvents: the keyboard is on the field
                            <div
                                key={person.user}
                                ref={index === activeIndex ? activeRef : undefined}
                                id={optionId(index)}
                                role="option"
                                tabIndex={-1}
                                aria-selected={index === activeIndex}
                                className={cn(
                                    'flex cursor-pointer items-center gap-2 rounded-sm px-2 py-1 text-sm',
                                    index === activeIndex && 'bg-info',
                                )}
                                onMouseMove={() => setActive({ text, index })}
                                onClick={() => choose(person)}
                            >
                                <span aria-hidden="true" className="flex shrink-0">
                                    <Avatar src={person.picture} name={person.name} size="sm" />
                                </span>
                                <span className="min-w-0 wrap-anywhere">
                                    {person.name}
                                    {person.email && person.email !== person.name && (
                                        <span className="block text-xs text-muted">{person.email}</span>
                                    )}
                                </span>
                            </div>
                        ))}
                    </div>
                )}
                {status && (
                    <p role="status" className="px-2 py-1 text-sm text-muted">
                        {status}
                    </p>
                )}
            </PopoverContent>
        </Popover>
    );
}
