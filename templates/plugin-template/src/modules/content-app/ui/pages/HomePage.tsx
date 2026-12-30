import { Button } from '@vertesia/ui/core';
import { useUITranslation } from '@vertesia/ui/i18n';
import { useNavigate } from '@vertesia/ui/router';
import { BookOpen, CheckSquare, GitBranch, Lightbulb } from 'lucide-react';
import { usePageTitle } from '../../../../ui/usePageTitle';

const cards = [
    {
        titleKey: 'content.library.title',
        descriptionKey: 'content.home.library',
        to: '/content/library',
        icon: BookOpen,
    },
    {
        titleKey: 'content.reviews.title',
        descriptionKey: 'content.home.reviews',
        to: '/content/reviews',
        icon: CheckSquare,
    },
    {
        titleKey: 'content.process.title',
        descriptionKey: 'content.home.process',
        to: '/content/process',
        icon: GitBranch,
    },
];

export function HomePage() {
    const { t } = useUITranslation();
    usePageTitle(t('content.home.title'));
    const navigate = useNavigate();

    return (
        <div className="p-6 space-y-6">
            <section className="space-y-2">
                <div className="flex items-center gap-2 text-sm text-muted">
                    <Lightbulb className="size-4" />
                    {t('content.home.preset')}
                </div>
                <h1 className="text-2xl font-semibold">{t('content.home.title')}</h1>
                <p className="max-w-3xl text-muted">{t('content.home.description')}</p>
            </section>

            <section className="grid gap-3 md:grid-cols-3">
                {cards.map((card) => {
                    const Icon = card.icon;
                    return (
                        <article key={card.to} className="rounded-md border border-border bg-card p-4">
                            <div className="mb-3 flex items-center gap-2">
                                <Icon className="size-4 text-info" />
                                <h2 className="text-base font-semibold">{t(card.titleKey)}</h2>
                            </div>
                            <p className="min-h-12 text-sm text-muted">{t(card.descriptionKey)}</p>
                            <Button
                                className="mt-4"
                                variant="outline"
                                size="sm"
                                aria-label={t('content.home.openCard', { title: t(card.titleKey) })}
                                onClick={() => navigate(card.to)}
                            >
                                {t('content.home.open')}
                            </Button>
                        </article>
                    );
                })}
            </section>
        </div>
    );
}
