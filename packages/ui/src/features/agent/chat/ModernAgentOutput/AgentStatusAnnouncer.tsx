import { useUITranslation } from '@vertesia/ui/i18n';
import { useEffect, useRef, useState } from 'react';

export type AgentStatus = 'working' | 'needsAnswer' | 'finished' | 'failed';

const STATUS_LABEL_KEYS: Record<AgentStatus, string> = {
    working: 'agent.status.working',
    needsAnswer: 'agent.status.needsAnswer',
    finished: 'agent.status.finished',
    failed: 'agent.status.failed',
};

/**
 * Tells a screen reader that the agent works, has finished or failed, or waits for an answer, which sighted users see happen. The
 * reply itself is not read out: it arrives in pieces, and can be long. Without a `status` it says nothing, and starts again.
 */
export function AgentStatusAnnouncer({ status }: { status: AgentStatus | undefined }) {
    const { t } = useUITranslation();
    const known = useRef<AgentStatus>(undefined);
    const [announced, setAnnounced] = useState<AgentStatus>();

    useEffect(() => {
        if (status === known.current) return;
        // A conversation that opens with its work done has no news.
        const hasEnded = status === 'finished' || status === 'failed';
        setAnnounced(!known.current && hasEnded ? undefined : status);
        known.current = status;
    }, [status]);

    return (
        // `aria-live` repeats the role: a modal dialog of Radix keeps what has it.
        <output className="sr-only" aria-live="polite" data-over-layers data-testid="agent-status">
            {status && announced ? t(STATUS_LABEL_KEYS[announced]) : ''}
        </output>
    );
}
