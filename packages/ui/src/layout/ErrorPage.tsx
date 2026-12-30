import { Button } from '@vertesia/ui/core';
import { useUITranslation } from '@vertesia/ui/i18n';

type ErrorPageProps = {
    title?: string;
    message?: string;
    actionLabel?: string;
    onAction?: () => void;
};

export function ErrorPage({ title, message, actionLabel, onAction }: ErrorPageProps) {
    const { t } = useUITranslation();
    return (
        <div className="flex min-h-screen items-center justify-center bg-background text-foreground px-6 py-12 text-center">
            <div className="max-w-md space-y-6">
                <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-destructive text-3xl font-semibold text-destructive">
                    !
                </div>

                <div className="space-y-2">
                    <h1 className="text-2xl font-semibold tracking-tight">{title ?? t('layout.errorTitle')}</h1>
                    <p className="text-sm leading-6 text-muted">{message ?? t('layout.errorMessage')}</p>
                </div>

                {onAction ? <Button onClick={onAction}>{actionLabel ?? t('mcpOAuth.stepUpRetry')}</Button> : null}
            </div>
        </div>
    );
}
