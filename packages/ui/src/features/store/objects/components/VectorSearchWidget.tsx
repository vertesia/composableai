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
import { useEffect, useMemo, useRef, useState } from 'react';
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
}

/** What the search field looks in: one at a time, the server cannot combine them. */
type ObjectSearchTarget = 'content' | 'name' | 'id';

const embeddingTypes = Object.values(SupportedEmbeddingTypes);

/**
 * The search field of the objects: in their content (by words, meaning, images, properties), their name or their
 * id, one at a time (`SearchTargetsMenu`, kept in the URL). An old link that filtered on the id or the name
 * (`?filters=name:…`) opens with that text in the field, on that target.
 */
export function VectorSearchWidget({ onChange, isLoading, refresh, searchTypes }: VectorSearchWidgetProps) {
    const { client, project } = useUserSession();
    const { t } = useUITranslation();
    const toast = useToast();

    const targets = useMemo<SearchTarget[]>(
        () => [
            { value: 'content', label: t('store.searchTargetContent'), hint: t('store.searchTargetContentHint') },
            { value: 'name', label: t('store.searchTargetName'), hint: t('store.searchTargetNameHint') },
            { value: 'id', label: t('store.searchTargetId'), hint: t('store.searchTargetIdHint') },
        ],
        [t],
    );
    const textTargets = useSearchTargets({ targets, multiple: false });
    const target = textTargets.selected[0] as ObjectSearchTarget;

    // An old link's ID or Name filter, read once before the filter bar drops it from the URL.
    const [legacy] = useState(readLegacyFilter);
    const [searchText, setSearchText] = useState<string | undefined>(legacy?.text);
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
        if (!text) return;
        // The name and the id need no embeddings: they work before the project has any.
        if (target === 'name' || target === 'id') {
            onChange({ [target]: text });
            activeSearchRef.current = true;
            return;
        }
        if (!isReady) return;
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
        setStatus('Searching...');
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
    const settingsKey = `${target}|${selectedTypes.join(',')}|${limit}|${diversify}`;
    const previousSettingsKey = useRef(settingsKey);
    useEffect(() => {
        if (previousSettingsKey.current === settingsKey) return;
        previousSettingsKey.current = settingsKey;
        if (activeSearchRef.current) fireSearchRef.current();
    }, [settingsKey]);

    // An old link's filter: first its target, then its search, once. After the effect above, which sees the change
    // of target before any search is on screen, so the search runs once.
    const legacyRef = useRef(legacy);
    const { toggle } = textTargets;
    useEffect(() => {
        const pending = legacyRef.current;
        if (!pending) return;
        if (target !== pending.target) {
            toggle(pending.target, true);
            return;
        }
        legacyRef.current = undefined;
        fireSearchRef.current();
    }, [target, toggle]);

    return (
        <ListSearchField
            value={searchText ?? ''}
            onChange={setSearchText}
            onSubmit={fireSearch}
            onClear={clearSearch}
            placeholder={textTargets.placeholder}
            isLoading={isLoading}
            submitDisabled={target === 'content' && !isReady}
            settings={
                <SearchTargetsMenu
                    search={textTargets}
                    customized={contentSearchCustomized(selectedTypes, limit, diversify)}
                    onReset={resetContentSettings}
                >
                    <ContentSearchSettings
                        enabled={target === 'content'}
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

/** `?filters=id:…` or `?filters=name:…` from a link made when the ID and Name were filters: the text and target. */
function readLegacyFilter(): { target: 'name' | 'id'; text: string } | undefined {
    const param = new URLSearchParams(window.location.search).get('filters');
    if (!param) return undefined;
    for (const pair of param.split(';')) {
        const separator = pair.indexOf(':');
        if (separator === -1) continue;
        const name = decodeURIComponent(pair.slice(0, separator));
        if (name !== 'id' && name !== 'name') continue;
        const raw = pair.slice(separator + 1).replace(/^\[|\]$/g, '');
        const text = decodeURIComponent(raw.split(',')[0] ?? '').trim();
        if (text) return { target: name, text };
    }
    return undefined;
}
