import { Button, Spinner } from '@vertesia/ui/core';
import { useLocaleFormat, useUITranslation } from '@vertesia/ui/i18n';
import { useUserSession } from '@vertesia/ui/session';
import { RefreshCw } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { usePageTitle } from '../../../../ui/usePageTitle';
import { REVIEW_TASK_TYPE, SEED_MARKER } from '../constants';
import { priorityClass, type ReviewTaskObject, statusClass } from './content-types';

/** A date without a time is midnight UTC: shown in another time zone, it could be the day before. */
const DATE_ONLY: Intl.DateTimeFormatOptions = { dateStyle: 'long', timeZone: 'UTC' };

export function ReviewQueuePage() {
    const { t } = useUITranslation();
    usePageTitle(t('content.reviews.title'));
    const { formatDate } = useLocaleFormat();
    const { client } = useUserSession();
    const [tasks, setTasks] = useState<ReviewTaskObject[]>([]);
    const [isLoading, setIsLoading] = useState(true);
    const [error, setError] = useState<string | undefined>();

    const loadTasks = useCallback(async () => {
        setIsLoading(true);
        setError(undefined);
        try {
            const response = await client.objects.search({
                query: {
                    type: REVIEW_TASK_TYPE,
                    match: { 'properties.seed_marker': SEED_MARKER },
                },
                limit: 50,
            });
            setTasks(response.results as unknown as ReviewTaskObject[]);
        } catch (err: unknown) {
            setError(err instanceof Error ? err.message : String(err));
        } finally {
            setIsLoading(false);
        }
    }, [client]);

    useEffect(() => {
        void loadTasks();
    }, [loadTasks]);

    return (
        <div className="flex h-full flex-col">
            <header className="border-b border-border p-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                        <h1 className="text-xl font-semibold">{t('content.reviews.title')}</h1>
                        <p className="text-sm text-muted">{t('content.reviews.description')}</p>
                    </div>
                    <Button variant="outline" size="sm" onClick={() => void loadTasks()}>
                        <RefreshCw className="me-2 size-4" />
                        {t('content.refresh')}
                    </Button>
                </div>
            </header>

            <section className="min-h-0 flex-1 overflow-auto p-4">
                {error && (
                    <div role="alert" className="rounded-md border border-destructive p-3 text-sm text-destructive">
                        {error}
                    </div>
                )}
                {isLoading ? (
                    <div className="flex h-40 items-center justify-center">
                        <Spinner />
                    </div>
                ) : (
                    <div className="grid gap-3">
                        {tasks.map((task) => (
                            <article key={task.id} className="rounded-md border border-border bg-card p-4">
                                <div className="flex flex-wrap items-start justify-between gap-3">
                                    <div>
                                        <h2 className="font-semibold">{task.properties.title}</h2>
                                        <p className="text-sm text-muted">
                                            {t('content.reviews.guide', { guide: task.properties.guide_slug })}
                                        </p>
                                    </div>
                                    <div className="flex gap-2">
                                        <span
                                            className={`rounded border px-2 py-0.5 text-xs ${priorityClass(
                                                task.properties.priority,
                                            )}`}
                                        >
                                            {t(`content.priority.${task.properties.priority}`)}
                                        </span>
                                        <span
                                            className={`rounded border px-2 py-0.5 text-xs ${statusClass(
                                                task.properties.status,
                                            )}`}
                                        >
                                            {t(`content.status.${task.properties.status}`)}
                                        </span>
                                    </div>
                                </div>
                                <div className="mt-3 grid gap-3 md:grid-cols-[220px_1fr]">
                                    <dl className="grid grid-cols-[80px_1fr] gap-2 text-sm">
                                        <dt className="text-muted">{t('content.owner')}</dt>
                                        <dd>{task.properties.assignee}</dd>
                                        <dt className="text-muted">{t('content.reviews.due')}</dt>
                                        <dd>{formatDate(task.properties.due_date, DATE_ONLY)}</dd>
                                    </dl>
                                    <ul className="list-disc space-y-1 ps-5 text-sm">
                                        {task.properties.checklist.map((item) => (
                                            <li key={item}>{item}</li>
                                        ))}
                                    </ul>
                                </div>
                            </article>
                        ))}
                        {tasks.length === 0 && (
                            <div className="rounded-md border border-border p-8 text-center text-muted">
                                {t('content.reviews.empty')}
                            </div>
                        )}
                    </div>
                )}
            </section>
        </div>
    );
}
