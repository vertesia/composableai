import { Button, cn } from '@vertesia/ui/core';
import { useUITranslation } from '@vertesia/ui/i18n';
import { Bot } from 'lucide-react';
import { createContext, useContext } from 'react';
import { getWorkstreamDisplayName, type WorkstreamLaunchDetails } from '../workstreams.js';

export interface LaunchedWorkstreams {
    byToolUseId: Map<string, WorkstreamLaunchDetails>;
    onSelect: (workstreamId: string) => void;
}

/** The sub-agents of the conversation, for the tool rows that launched them. */
export const LaunchedWorkstreamsContext = createContext<LaunchedWorkstreams | undefined>(undefined);

/** Opens the sub-agent a tool call launched. Renders nothing for any other tool call. */
export function LaunchedWorkstreamLink({ toolUseId, className }: { toolUseId: unknown; className?: string }) {
    const { t } = useUITranslation();
    const launched = useContext(LaunchedWorkstreamsContext);
    const workstream = typeof toolUseId === 'string' ? launched?.byToolUseId.get(toolUseId) : undefined;
    if (!launched || !workstream) return null;

    return (
        <Button
            variant="outline"
            size="xs"
            className={cn('max-w-full gap-1.5', className)}
            onClick={() => launched.onSelect(workstream.workstreamId)}
        >
            <Bot className="size-3 shrink-0" aria-hidden="true" />
            <span className="truncate">
                {t('agent.openWorkstream', {
                    workstream: getWorkstreamDisplayName(workstream.workstreamId, workstream.interaction),
                })}
            </span>
        </Button>
    );
}
