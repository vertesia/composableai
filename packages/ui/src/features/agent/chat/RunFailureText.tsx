import { useUITranslation } from '@vertesia/ui/i18n';
import { type RunFailure, safeErrorText } from './runFailure';

interface RunFailureTextProps {
    failure: RunFailure;
    /** Whether the reader may see the raw cause. */
    showCause: boolean;
    /** Whether the reader can restart the run, and so needs to know if that may help. */
    canRestart: boolean;
}

/** Says why a run failed, and whether starting it again may help. */
export function RunFailureText({ failure: { error, cause }, showCause, canRestart }: RunFailureTextProps) {
    const { t } = useUITranslation();
    // A run stored before messages carried a code has only its raw text.
    if (!error) return <>{showCause && cause ? cause : t('agent.runError.unknown')}</>;

    return (
        <>
            <p>{safeErrorText(error, t)}</p>
            {canRestart && error.retryable !== undefined && (
                <p>{error.retryable ? t('agent.runError.restartMayWork') : t('agent.runError.restartMayFail')}</p>
            )}
            {showCause && cause && (
                <details className="mt-2">
                    <summary className="cursor-pointer">{t('agent.runError.technicalDetails')}</summary>
                    <p className="mt-1 whitespace-pre-wrap wrap-break-word">{cause}</p>
                </details>
            )}
        </>
    );
}
