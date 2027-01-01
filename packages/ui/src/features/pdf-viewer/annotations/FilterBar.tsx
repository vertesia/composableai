import { Button, Input, SelectBox } from '@vertesia/ui/core';
import { useUITranslation } from '@vertesia/ui/i18n';
import { UserSessionContext } from '@vertesia/ui/session';
import { useContext, useRef, useState } from 'react';
import { UserName } from '../../user/index.js';
import { AI, type AnnotationFilter, isFiltering, NO_FILTER, peopleIn } from './filter.js';
import type { PdfAnnotation } from './types.js';

interface FilterBarProps {
    filter: AnnotationFilter;
    onChange: (filter: AnnotationFilter) => void;
    /** Says what the text is looked for in. */
    label: string;
    /** All that can be found. */
    items: PdfAnnotation[];
    /** How many of them are found. */
    count: number;
}

/** Finds what people wrote, by the text and by who wrote it. */
export function FilterBar({ filter, onChange, label, items, count }: FilterBarProps) {
    const { t } = useUITranslation();
    const inputRef = useRef<HTMLInputElement>(null);
    const me = `user:${useContext(UserSessionContext)?.user?.user_id}`;
    const isActive = isFiltering(filter);
    // The ones that are chosen stay, also when what they wrote is gone.
    const people = [...new Set([...peopleIn(items), ...filter.people])];
    people.sort((a, b) => Number(b === me) - Number(a === me));
    // Once it is used, it stays: the focus can be in it.
    const [isUsed, setIsUsed] = useState(isActive);
    if (isActive && !isUsed) setIsUsed(true);
    if (items.length < 2 && !isUsed) return null;
    return (
        <search className="flex flex-col gap-1">
            <Input
                ref={inputRef}
                type="search"
                size="xs"
                // The browser has its own button for it, which leaves the focus here, and there is one below.
                clearable={false}
                value={filter.text}
                onChange={(text) => onChange({ ...filter, text })}
                aria-label={label}
                placeholder={label}
            />
            {people.length > (isUsed ? 0 : 1) && (
                <SelectBox
                    multiple
                    options={people}
                    value={filter.people}
                    onChange={(people) => onChange({ ...filter, people })}
                    optionLabel={(person) =>
                        person === AI ? (
                            t('pdf.foundByAi')
                        ) : (
                            <UserName key={person} userRef={person} isMe={person === me} />
                        )
                    }
                    placeholder={t('pdf.people')}
                />
            )}
            <div className="flex flex-wrap items-center gap-x-2 text-xs text-muted empty:hidden">
                {/* Always the same element, so that each change is read out. */}
                <span role="status">{isActive && t('pdf.foundCount', { number: count, total: items.length })}</span>
                {isActive && (
                    <Button
                        variant="ghost"
                        size="xs"
                        onClick={() => {
                            onChange(NO_FILTER);
                            // This button goes away.
                            inputRef.current?.focus();
                        }}
                    >
                        {t('pdf.clearFilters')}
                    </Button>
                )}
            </div>
        </search>
    );
}
