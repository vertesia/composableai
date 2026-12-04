import {
    type ComplexSearchQuery,
    type ProjectConfiguration,
    SearchTypes,
    SupportedEmbeddingTypes,
} from '@vertesia/common';
import { Button, cn, Input, useToast } from '@vertesia/ui/core';
import { useUITranslation } from '@vertesia/ui/i18n';
import { useUserSession } from '@vertesia/ui/session';
import { Loader2, Search } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { SearchSettingsMenu } from './SearchSettingsMenu';

interface VectorSearchWidgetProps {
    onChange: (query?: ComplexSearchQuery) => void;
    className?: string;
    status?: boolean;
    isLoading?: boolean;
    refresh: number;
    searchTypes?: (keyof typeof SearchTypes)[];
}

const allTypes = Object.values(SearchTypes);
/** A full object id (24 hex digits); a word never matches it. */
const OBJECT_ID_PATTERN = /^[0-9a-f]{24}$/i;
const embeddingTypes = Object.values(SupportedEmbeddingTypes);
const DEFAULT_LIMIT = 100;

export function VectorSearchWidget({ onChange, isLoading, refresh, searchTypes }: VectorSearchWidgetProps) {
    const { client, project } = useUserSession();
    const { t } = useUITranslation();
    const toast = useToast();

    const [searchText, setSearchText] = useState<string | undefined>(undefined);
    const [config, setConfig] = useState<ProjectConfiguration | undefined>(undefined);
    const isReady = !!project && (!!config?.embeddings.text || !!config?.embeddings.image);
    const [status, setStatus] = useState<string | undefined>(undefined);
    const refreshRef = useRef(refresh);
    const previousSearchTextRef = useRef<string | undefined>(undefined);
    /** A search is on screen (fired, and its text not cleared): a change of settings runs it again. */
    const activeSearchRef = useRef(false);

    // Default to all types, or use prop if provided
    const [selectedTypes, setSelectedTypes] = useState<(keyof typeof SearchTypes)[]>(searchTypes || allTypes);
    const [limit, setLimit] = useState<number>(DEFAULT_LIMIT);
    useEffect(() => {
        if (searchTypes) setSelectedTypes(searchTypes);
    }, [searchTypes]);

    // Always derive embeddingSearchTypes and full_text from selectedTypes
    const embeddingSearchTypes: Record<string, boolean> = {};
    let fullTextEnabled = false;
    let vectorSearchEnabled = false;
    selectedTypes.forEach((type) => {
        if (type === SearchTypes.full_text) {
            fullTextEnabled = true;
        } else {
            vectorSearchEnabled = true;
        }
        if (embeddingTypes.includes(type as SupportedEmbeddingTypes)) {
            embeddingSearchTypes[type] = true;
        }
    });

    useEffect(() => {
        if (refreshRef.current !== refresh) {
            refreshRef.current = refresh;
            setSearchText(undefined);
            setStatus(undefined);
        }
    });

    useEffect(() => {
        if (!project) return;
        client.projects.retrieve(project.id).then((project) => {
            setConfig(project.configuration);
        });
    }, [client.projects.retrieve, project]);

    useEffect(() => {
        if (status) {
            toast({ title: status, status: 'success', duration: 2000 });
        }
    }, [status, toast]);

    useEffect(() => {
        const previousSearchText = previousSearchTextRef.current;
        previousSearchTextRef.current = searchText;

        if (previousSearchText && (!searchText || searchText.length === 0)) {
            activeSearchRef.current = false;
            onChange(undefined);
        }
    }, [onChange, searchText]);

    const fireSearch = () => {
        if (!searchText) return;
        // An object id finds that object, whatever the search settings: neither full text nor vectors
        // search ids. This needs no embeddings, so it also works before the project has any.
        const objectId = searchText.trim();
        if (OBJECT_ID_PATTERN.test(objectId)) {
            onChange({ id: objectId });
            return;
        }
        if (!isReady) return;
        const query: ComplexSearchQuery = {
            vector: vectorSearchEnabled
                ? {
                      text: searchText,
                      config: embeddingSearchTypes,
                  }
                : undefined,
            full_text: fullTextEnabled ? searchText : undefined,
            limit: limit,
        };
        onChange(query);
        activeSearchRef.current = true;
        setStatus('Searching...');
    };

    const handleKeyPress = (e: React.KeyboardEvent<HTMLInputElement>) => {
        if (e.key === 'Enter') {
            fireSearch();
        }
    };

    const toggleType = (type: keyof typeof SearchTypes, checked: boolean) => {
        setSelectedTypes((prev) =>
            checked ? Array.from(new Set([...prev, type])) : prev.filter((current) => current !== type),
        );
    };
    const resetSettings = () => {
        setSelectedTypes(searchTypes || allTypes);
        setLimit(DEFAULT_LIMIT);
    };

    // A change of settings applies at once to the search on screen: no "Apply" step.
    const fireSearchRef = useRef(fireSearch);
    fireSearchRef.current = fireSearch;
    const settingsKey = `${selectedTypes.join(',')}|${limit}`;
    const previousSettingsKey = useRef(settingsKey);
    useEffect(() => {
        if (previousSettingsKey.current === settingsKey) return;
        previousSettingsKey.current = settingsKey;
        if (activeSearchRef.current) fireSearchRef.current();
    }, [settingsKey]);

    return (
        // One control: the field with its settings button inside, on the right, and the submit button attached.
        // Grows up to max-w-lg; below min-w-64 the filters next to it wrap to the next line instead.
        <div data-slot="search-field" className="flex w-full max-w-lg min-w-64 flex-1 items-center">
            <div
                className={cn(
                    'relative min-w-0 flex-1',
                    // Room for the settings button, and for the input's clear button next to it once there is text.
                    searchText ? '[&_input]:pe-16' : '[&_input]:pe-10',
                    '[&_[data-action=clear]]:inset-e-8',
                )}
            >
                <Input
                    placeholder={t('store.searchPlaceholder')}
                    aria-label={t('store.search')}
                    value={searchText}
                    onChange={setSearchText}
                    onKeyDown={handleKeyPress}
                    className="h-9 min-w-[200px] rounded-e-none"
                />
                <SearchSettingsMenu
                    selectedTypes={selectedTypes}
                    onToggleType={toggleType}
                    limit={limit}
                    onLimitChange={setLimit}
                    onReset={resetSettings}
                />
            </div>
            <Button
                onClick={fireSearch}
                isDisabled={(!isReady && !OBJECT_ID_PATTERN.test(searchText?.trim() ?? '')) || isLoading}
                aria-label={t('store.search')}
                className="h-9 w-9 shrink-0 rounded-s-none px-0"
            >
                {isLoading ? <Loader2 className="animate-spin" /> : <Search />}
            </Button>
        </div>
    );
}
