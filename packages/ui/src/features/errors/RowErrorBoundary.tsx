import { useUITranslation } from '@vertesia/ui/i18n';
import type { ReactNode } from 'react';
import { type ErrorFallbackComponentProps, VertesiaErrorBoundary } from './VertesiaErrorBoundary';

interface ErrorBoundaryProps {
    children: ReactNode;
    fallback?: ReactNode;
}

export function RowErrorBoundary({ children }: ErrorBoundaryProps) {
    return <VertesiaErrorBoundary fallback={RowErrorFallback}>{children}</VertesiaErrorBoundary>;
}

function RowErrorFallback({ error }: ErrorFallbackComponentProps) {
    const { t } = useUITranslation();
    const message = error instanceof Error ? error.message : undefined;
    return (
        <tr>
            <td colSpan={100}>
                <span className="text-xs">{t('errors.cannotDisplayRow')}</span>
                <br />
                <span className="bg-muted">{message}</span>
            </td>
        </tr>
    );
}
