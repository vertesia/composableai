import { useUITranslation } from '@vertesia/ui/i18n';
import type { ReactNode } from 'react';
import { type ErrorFallbackComponentProps, VertesiaErrorBoundary } from './VertesiaErrorBoundary';

export function WidgetErrorBoundary({ children }: { children: ReactNode }) {
    return <VertesiaErrorBoundary fallback={WidgetErrorFallback}>{children}</VertesiaErrorBoundary>;
}

function WidgetErrorFallback({ error }: ErrorFallbackComponentProps) {
    const { t } = useUITranslation();
    const message = error instanceof Error ? error.message : undefined;

    console.log('WidgetError', error);

    return (
        <div className="text-sm">
            {t('errors.areaCannotRender')}
            {message && <pre>{message}</pre>}
        </div>
    );
}
