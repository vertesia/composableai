import { Button, Input, Textarea } from '@vertesia/ui/core';
import { useUITranslation } from '@vertesia/ui/i18n';
import { useUserSession } from '@vertesia/ui/session';
import { Sparkles } from 'lucide-react';
import { useState } from 'react';
import { usePageTitle } from '../../../../ui/usePageTitle';
import { FIELD_SUGGESTER_INTERACTION } from '../constants';
import type { FieldSuggestionResult } from './content-types';

export function IdeasPage() {
    const { t } = useUITranslation();
    usePageTitle(t('content.ideas.title'));
    const { client } = useUserSession();
    const [interest, setInterest] = useState('quiet alpine routes');
    const [region, setRegion] = useState('Pacific Northwest');
    const [season, setSeason] = useState('late summer');
    const [constraints, setConstraints] = useState('family-friendly, low permit friction');
    const [result, setResult] = useState<FieldSuggestionResult | undefined>();
    const [isRunning, setIsRunning] = useState(false);
    const [error, setError] = useState<string | undefined>();

    const runInteraction = async () => {
        setIsRunning(true);
        setError(undefined);
        try {
            const response = await client.interactions.executeByName<FieldSuggestionResult>(
                FIELD_SUGGESTER_INTERACTION,
                {
                    data: { interest, region, season, constraints },
                },
                undefined,
                { query: { include_prompt: false } },
            );
            setResult(response.result.object<FieldSuggestionResult>());
        } catch (err: unknown) {
            setError(err instanceof Error ? err.message : String(err));
        } finally {
            setIsRunning(false);
        }
    };

    return (
        <div className="min-h-0 overflow-auto p-6">
            <section className="grid gap-6 lg:grid-cols-[420px_minmax(0,1fr)]">
                <div className="space-y-4">
                    <div>
                        <h1 className="text-xl font-semibold">{t('content.ideas.title')}</h1>
                        <p className="text-sm text-muted">{t('content.ideas.description')}</p>
                    </div>
                    <div className="space-y-3 rounded-md border border-border bg-card p-4">
                        <div className="block text-sm">
                            <span className="mb-1 block font-medium">{t('content.ideas.interest')}</span>
                            <Input value={interest} onChange={setInterest} aria-label={t('content.ideas.interest')} />
                        </div>
                        <div className="block text-sm">
                            <span className="mb-1 block font-medium">{t('content.ideas.region')}</span>
                            <Input value={region} onChange={setRegion} aria-label={t('content.ideas.region')} />
                        </div>
                        <div className="block text-sm">
                            <span className="mb-1 block font-medium">{t('content.ideas.season')}</span>
                            <Input value={season} onChange={setSeason} aria-label={t('content.ideas.season')} />
                        </div>
                        <div className="block text-sm">
                            <label htmlFor="idea-constraints" className="mb-1 block font-medium">
                                {t('content.ideas.constraints')}
                            </label>
                            <Textarea
                                id="idea-constraints"
                                value={constraints}
                                onChange={(event) => setConstraints(event.target.value)}
                                rows={3}
                            />
                        </div>
                        <Button onClick={() => void runInteraction()} disabled={isRunning}>
                            <Sparkles className="me-2 size-4" />
                            {t('content.ideas.generate')}
                        </Button>
                    </div>
                </div>

                <div className="rounded-md border border-border bg-card p-4">
                    <h2 className="text-sm font-semibold">{t('content.ideas.suggestions')}</h2>
                    {error && (
                        <p role="alert" className="mt-3 text-sm text-destructive">
                            {error}
                        </p>
                    )}
                    {result ? (
                        <div className="mt-4 grid gap-3">
                            {result.suggestions.map((suggestion) => (
                                <article key={suggestion.title} className="rounded-md border border-border p-3">
                                    <h3 className="font-medium">{suggestion.title}</h3>
                                    <p className="mt-1 text-sm text-muted">{suggestion.rationale}</p>
                                    <div className="mt-2 flex flex-wrap gap-1">
                                        {suggestion.tags.map((tag) => (
                                            <span
                                                key={tag}
                                                className="rounded border border-border px-2 py-0.5 text-xs"
                                            >
                                                {tag}
                                            </span>
                                        ))}
                                    </div>
                                </article>
                            ))}
                        </div>
                    ) : (
                        <p className="mt-3 text-sm text-muted">{t('content.ideas.empty')}</p>
                    )}
                </div>
            </section>
        </div>
    );
}
