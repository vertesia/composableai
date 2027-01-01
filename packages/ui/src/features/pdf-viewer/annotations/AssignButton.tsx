import {
    Button,
    Command,
    CommandInput,
    CommandItem,
    CommandList,
    Popover,
    PopoverContent,
    PopoverTrigger,
} from '@vertesia/ui/core';
import { useUITranslation } from '@vertesia/ui/i18n';
import { UserRoundPlus } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { PersonLabel, useMyRef } from './AnnotationParts.js';
import type { PdfAnnotationPerson, PdfAnnotations } from './types.js';

interface AssignButtonProps {
    /** Of the button: what is assigned. */
    label: string;
    /** The ref of the one who has it now. */
    assignee?: string;
    onFindPeople: NonNullable<PdfAnnotations['onFindPeople']>;
    /** Without a user, nobody has it any more. */
    onAssign: (user?: string) => Promise<unknown>;
}

/** The people found for a name, or that they could not be loaded. */
interface Found {
    text: string;
    people: PdfAnnotationPerson[];
    isFailed?: boolean;
}

/** Chooses who deals with an annotation, among those who can open the document. */
export function AssignButton({ label, assignee, onFindPeople, onAssign }: AssignButtonProps) {
    const { t } = useUITranslation();
    const me = useMyRef();
    const [isOpen, setIsOpen] = useState(false);
    const [isSaving, setIsSaving] = useState(false);
    const [query, setQuery] = useState('');
    const [found, setFound] = useState<Found>();
    const text = query.trim();
    const isSearching = isOpen && found?.text !== text;

    const latestFind = useRef(onFindPeople);
    useLayoutEffect(() => {
        latestFind.current = onFindPeople;
    });
    useEffect(() => {
        if (!isSearching) return;
        const search = new AbortController();
        const isCurrent = () => !search.signal.aborted;
        latestFind.current(text, search.signal).then(
            (people) => {
                if (isCurrent()) setFound({ text, people });
            },
            (error: unknown) => {
                if (!isCurrent()) return;
                console.error('Loading the people to assign failed', error);
                setFound({ text, people: [], isFailed: true });
            },
        );
        return () => search.abort();
    }, [isSearching, text]);

    const open = (isOpen: boolean) => {
        // Someone may have got or lost access since the last time.
        setQuery('');
        setFound(undefined);
        setIsOpen(isOpen && !isSaving);
    };
    const choose = async (user?: string) => {
        open(false);
        setIsSaving(true);
        await onAssign(user);
        setIsSaving(false);
    };

    // Those on the screen may not be the ones for what was just typed.
    const people = (isSearching ? [] : (found?.people ?? [])).filter(({ user }) => `user:${user}` !== assignee);
    let status: string | undefined;
    if (isSearching) status = t('pdf.searchingPeople');
    else if (found?.isFailed) status = t('pdf.peopleNotLoaded');
    else if (found && people.length === 0) status = t('pdf.nobodyFound');
    return (
        <Popover open={isOpen} onOpenChange={open}>
            <PopoverTrigger asChild>
                {/* It keeps the focus: a button that is off would lose it. */}
                <Button variant="ghost" size="xs" aria-label={label} aria-disabled={isSaving}>
                    <UserRoundPlus />
                    {t('pdf.assign')}
                </Button>
            </PopoverTrigger>
            <PopoverContent align="start" className="w-64 p-0" aria-label={label}>
                {/* The host has found them already. */}
                <Command shouldFilter={false} label={t('pdf.findPerson')}>
                    <CommandInput
                        value={query}
                        onValueChange={setQuery}
                        aria-label={t('pdf.findPerson')}
                        placeholder={t('pdf.findPerson')}
                    />
                    <CommandList label={t('pdf.people')} className="max-h-56 p-1">
                        {!text && assignee && (
                            <CommandItem value="nobody" onSelect={() => void choose()}>
                                {t('pdf.unassign')}
                            </CommandItem>
                        )}
                        {!text && me && me !== assignee && (
                            <CommandItem value="me" onSelect={() => void choose(me.slice('user:'.length))}>
                                {t('pdf.assignToMe')}
                            </CommandItem>
                        )}
                        {people.map((person) => (
                            <CommandItem
                                key={person.user}
                                value={`user:${person.user}`}
                                className="gap-2"
                                onSelect={() => void choose(person.user)}
                            >
                                <PersonLabel person={person} />
                            </CommandItem>
                        ))}
                    </CommandList>
                    <p role="status" className="px-3 py-2 text-sm text-muted empty:hidden">
                        {status}
                    </p>
                </Command>
            </PopoverContent>
        </Popover>
    );
}
