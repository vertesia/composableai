import {
    type ComplexSearchQuery,
    type ProjectConfiguration,
    type SearchTypes,
    SupportedEmbeddingTypes,
} from '@vertesia/common';
import { useToast } from '@vertesia/ui/core';
import { useUITranslation } from '@vertesia/ui/i18n';
import { ListSearchField, type SearchTarget, SearchTargetsMenu, useSearchTargets } from '@vertesia/ui/layout';
import { useUserSession } from '@vertesia/ui/session';
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import {
    ALL_SEARCH_KINDS,
    ContentSearchSettings,
    contentSearchCustomized,
    DEFAULT_SEARCH_LIMIT,
    type SearchType,
} from './ContentSearchSettings';

interface VectorSearchWidgetProps {
    onChange: (query?: ComplexSearchQuery) => void;
    className?: string;
    status?: boolean;
    isLoading?: boolean;
    refresh: number;
    /** The kinds of search in the content checked by default; all of them when omitted. */
    searchTypes?: (keyof typeof SearchTypes)[];
    /** Where the list looks, joined to the field's start (see `ListSearchField`). */
    scope?: ReactNode;
}

const embeddingTypes: SupportedEmbeddingTypes[] = [SupportedEmbeddingTypes.text, SupportedEmbeddingTypes.image];

/**
 * The search field of the objects, in their content (by words, meaning, images, properties), set on its gear
 * (`SearchTargetsMenu`). The name and the id are filters (ID, Name), which combine with it.
 */
export function VectorSearchWidget({ onChange, isLoading, refresh, searchTypes, scope }: VectorSearchWidgetProps) {
    const { client, project } = useUserSession();
    const { t } = useUITranslation();
    const toast = useToast();

    const targets = useMemo<SearchTarget[]>(() => [{ value: 'content', label: t('store.searchTargetContent') }], [t]);
    // One target: the menu holds the settings of the search in the content, the placeholder names it.
    const textTargets = useSearchTargets({ targets, multiple: false });
    const [searchText, setSearchText] = useState<string | undefined>(undefined);
    const [config, setConfig] = useState<ProjectConfiguration | undefined>(undefined);
    const isReady = !!project && (!!config?.embeddings.text || !!config?.embeddings.image);
    const [status, setStatus] = useState<string | undefined>(undefined);
    const refreshRef = useRef(refresh);
    /** A search is on screen (fired, and its text not cleared): a change of settings runs it again. */
    const activeSearchRef = useRef(false);

    const defaultTypes = searchTypes ?? ALL_SEARCH_KINDS;
    const [selectedTypes, setSelectedTypes] = useState<SearchType[]>(defaultTypes);
    const [limit, setLimit] = useState<number>(DEFAULT_SEARCH_LIMIT);
    const [diversify, setDiversify] = useState(false);
    useEffect(() => {
        if (searchTypes) setSelectedTypes(searchTypes);
    }, [searchTypes]);

    // Always derive embeddingSearchTypes and full_text from selectedTypes
    const embeddingSearchTypes: Record<string, boolean> = {};
    let fullTextEnabled = false;
    let vectorSearchEnabled = false;
    selectedTypes.forEach((type) => {
        if (type === 'full_text') {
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

    // The field was emptied: back to the list without a search.
    const clearSearch = () => {
        activeSearchRef.current = false;
        onChange(undefined);
    };

    const fireSearch = () => {
        const text = searchText?.trim();
        if (!text || !isReady) return;
        const query: ComplexSearchQuery = {
            vector: vectorSearchEnabled
                ? {
                      text: searchText ?? text,
                      config: embeddingSearchTypes,
                  }
                : undefined,
            full_text: fullTextEnabled ? searchText : undefined,
            diversity: vectorSearchEnabled && diversify ? { type: 'mmr' } : undefined,
            limit: limit,
        };
        onChange(query);
        activeSearchRef.current = true;
        setStatus(t('store.searching'));
    };

    const toggleType = (type: SearchType, checked: boolean) => {
        setSelectedTypes((prev) =>
            checked ? Array.from(new Set([...prev, type])) : prev.filter((current) => current !== type),
        );
    };
    const resetContentSettings = () => {
        setSelectedTypes(defaultTypes);
        setLimit(DEFAULT_SEARCH_LIMIT);
        setDiversify(false);
    };

    const fireSearchRef = useRef(fireSearch);
    fireSearchRef.current = fireSearch;

    // A change of settings applies at once to the search on screen: no "Apply" step.
    const settingsKey = `${selectedTypes.join(',')}|${limit}|${diversify}`;
    const previousSettingsKey = useRef(settingsKey);
    useEffect(() => {
        if (previousSettingsKey.current === settingsKey) return;
        previousSettingsKey.current = settingsKey;
        if (activeSearchRef.current) fireSearchRef.current();
    }, [settingsKey]);

    return (
        <ListSearchField
            value={searchText ?? ''}
            onChange={setSearchText}
            onSubmit={fireSearch}
            onClear={clearSearch}
            placeholder={textTargets.placeholder}
            isLoading={isLoading}
            submitDisabled={!isReady}
            scope={scope}
            settings={
                <SearchTargetsMenu
                    search={textTargets}
                    customized={contentSearchCustomized(selectedTypes, limit, diversify)}
                    onReset={resetContentSettings}
                >
                    <ContentSearchSettings
                        selectedTypes={selectedTypes}
                        onToggleType={toggleType}
                        limit={limit}
                        onLimitChange={setLimit}
                        diversify={diversify}
                        onDiversifyChange={setDiversify}
                    />
                </SearchTargetsMenu>
            }
        />
    );
}
