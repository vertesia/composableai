import {
    type ComplexSearchQuery,
    type ProjectConfiguration,
    SearchTypes,
    SupportedEmbeddingTypes,
} from '@vertesia/common';
import {
    Button,
    Checkbox,
    Input,
    Label,
    Modal,
    ModalBody,
    ModalFooter,
    ModalTitle,
    NumberInput,
    useToast,
} from '@vertesia/ui/core';
import { useUITranslation } from '@vertesia/ui/i18n';
import { useUserSession } from '@vertesia/ui/session';
import { Settings } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

interface VectorSearchWidgetProps {
    onChange: (query?: ComplexSearchQuery) => void;
    className?: string;
    status?: boolean;
    isLoading?: boolean;
    refresh: number;
    searchTypes?: (keyof typeof SearchTypes)[];
}

const embeddingTypes: SupportedEmbeddingTypes[] = [SupportedEmbeddingTypes.text, SupportedEmbeddingTypes.image];
const allTypes: (keyof typeof SearchTypes)[] = [SearchTypes.full_text, SearchTypes.text, SearchTypes.image];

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

    const [showSettings, setShowSettings] = useState(false);
    // Default to all types, or use prop if provided
    const [selectedTypes, setSelectedTypes] = useState<(keyof typeof SearchTypes)[]>(searchTypes || allTypes);
    const [limit, setLimit] = useState<number>(100);
    const [diversify, setDiversify] = useState(false);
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
            onChange(undefined);
        }
    }, [onChange, searchText]);

    const fireSearch = () => {
        if (!isReady || !searchText) return;
        const query: ComplexSearchQuery = {
            vector: vectorSearchEnabled
                ? {
                      text: searchText,
                      config: embeddingSearchTypes,
                  }
                : undefined,
            full_text: fullTextEnabled ? searchText : undefined,
            diversity: vectorSearchEnabled && diversify ? { type: 'mmr' } : undefined,
            limit: limit,
        };
        onChange(query);
        setStatus('Searching...');
    };

    const handleKeyPress = (e: React.KeyboardEvent<HTMLInputElement>) => {
        if (e.key === 'Enter') {
            fireSearch();
        }
    };

    // Modal state for search type selection
    const handleCheckboxChange = (type: keyof typeof SearchTypes) => (checked: boolean) => {
        if (checked) {
            setSelectedTypes((prev) => Array.from(new Set([...prev, type])));
        } else {
            setSelectedTypes((prev) => prev.filter((t) => t !== type));
        }
    };

    return (
        <div className="flex gap-1 items-center">
            <Input
                placeholder={t('store.searchPlaceholder')}
                value={searchText}
                onChange={setSearchText}
                onKeyDown={handleKeyPress}
                className="min-w-[200px]"
            />
            <Button
                variant="ghost"
                onClick={() => setShowSettings(true)}
                title={t('store.semanticSearchSettings')}
                className="ms-1"
            >
                <Settings size={18} />
            </Button>
            <Modal isOpen={showSettings} onClose={() => setShowSettings(false)}>
                <ModalTitle>{t('store.searchTypes')}</ModalTitle>
                <ModalBody>
                    <div className="flex flex-col gap-2">
                        <div className="flex items-center gap-2">
                            <Checkbox
                                id="search-type-full_text"
                                checked={selectedTypes.includes(SearchTypes.full_text)}
                                onCheckedChange={(checked) =>
                                    handleCheckboxChange(SearchTypes.full_text)(checked === true)
                                }
                            />
                            <Label htmlFor="search-type-full_text">{t('store.fullText')}</Label>
                        </div>
                        <div className="font-semibold mt-2 mb-1">{t('store.embeddings')}</div>
                        {embeddingTypes.map((type) => (
                            <div key={type} className="flex items-center gap-2">
                                <Checkbox
                                    id={`search-type-${type}`}
                                    checked={selectedTypes.includes(type)}
                                    onCheckedChange={(checked) => handleCheckboxChange(type)(checked === true)}
                                />
                                <Label htmlFor={`search-type-${type}`}>
                                    {type.charAt(0).toUpperCase() + type.slice(1)}
                                </Label>
                            </div>
                        ))}
                        <div className="flex items-center gap-2 mt-2">
                            <Checkbox
                                id="search-diversify"
                                checked={diversify}
                                onCheckedChange={(checked) => setDiversify(checked === true)}
                            />
                            <Label htmlFor="search-diversify">{t('store.diversifyResults')}</Label>
                        </div>
                        <div className="mt-3">
                            <span className="me-2">{t('store.limit')}</span>
                            <NumberInput
                                type="number"
                                min={1}
                                value={limit}
                                onChange={(v) => setLimit(Number(v ?? 100))}
                                style={{ width: 80 }}
                            />
                        </div>
                    </div>
                </ModalBody>
                <ModalFooter>
                    <Button variant="outline" onClick={() => setShowSettings(false)}>
                        {t('store.close')}
                    </Button>
                </ModalFooter>
            </Modal>
            <Button
                variant="secondary"
                isLoading={isLoading}
                onClick={fireSearch}
                isDisabled={!isReady}
                title={t('store.semanticSearch')}
            >
                {t('store.search')}
            </Button>
        </div>
    );
}
