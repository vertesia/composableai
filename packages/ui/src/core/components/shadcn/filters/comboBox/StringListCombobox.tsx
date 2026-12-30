import { useUITranslation } from '@vertesia/ui/i18n';
import { useState } from 'react';
import { InputList } from '../../../InputList';
import { Button } from '../../button';
import { Popover, PopoverContent, PopoverTrigger } from '../../popover';

export const StringListCombobox = ({
    filterType,
    filterValues,
    setFilterValues,
}: {
    filterType: string;
    filterValues: string[];
    setFilterValues: (values: string[]) => void;
}) => {
    const { t, i18n } = useUITranslation();
    const [open, setOpen] = useState(false);
    const [tags, setTags] = useState<string[]>(filterValues);

    // Inside a sentence, except in German, which capitalizes its nouns.
    const name = i18n.language === 'de' ? filterType : filterType.toLocaleLowerCase(i18n.language);

    const handleApply = () => {
        setFilterValues(tags);
        setOpen(false);
    };

    return (
        <Popover
            _open={open}
            onOpenChange={(open) => {
                setOpen(open);
                if (!open && JSON.stringify(tags) !== JSON.stringify(filterValues)) {
                    setTags(filterValues);
                }
            }}
        >
            <PopoverTrigger className="rounded-none p-1 h-8 bg-muted hover:bg-muted/50 text-muted hover:text-info shrink-0 transition">
                {/* Raw button: PopoverTrigger renders the Radix trigger asChild, which spreads its props onto it. */}
                <button type="button" className="flex gap-1.5 items-center">
                    {filterValues.length > 0
                        ? filterValues.length === 1
                            ? filterValues[0]
                            : t('filter.tagCount', { count: filterValues.length })
                        : t('filter.addTags')}
                </button>
            </PopoverTrigger>
            <PopoverContent className="w-[300px] p-3">
                <div className="flex flex-col gap-3">
                    <div className="flex items-center p-1.5 text-xs text-muted">
                        <span>{filterType}</span>
                    </div>
                    <InputList value={tags} onChange={setTags} placeholder={t('filter.addValue', { name })} />
                    <div className="flex gap-2 justify-end">
                        <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => {
                                setTags(filterValues);
                                setOpen(false);
                            }}
                        >
                            {t('modal.cancel')}
                        </Button>
                        <Button size="sm" onClick={handleApply}>
                            {t('filter.apply')}
                        </Button>
                    </div>
                </div>
            </PopoverContent>
        </Popover>
    );
};
