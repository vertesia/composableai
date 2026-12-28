import { Button, cn } from '@vertesia/ui/core';
import { useUITranslation } from '@vertesia/ui/i18n';
import { MarkdownRenderer } from '@vertesia/ui/widgets';
import { ChevronRight } from 'lucide-react';
import { createContext, useContext, useMemo, useState } from 'react';
import { AGENT_PROSE_CLASS } from './agentMarkdownStyles.js';
import { splitStreamingMarkdownBlocks } from './streamingMarkdownBlocks.js';

/**
 * The blocks the user opened or closed, by stream. The stored message replaces the live one in another place of the
 * list, and must not close the reasoning someone is reading.
 */
export const ThinkingChoicesContext = createContext<Map<string, boolean> | undefined>(undefined);

interface ThinkingBlockProps {
    /** The model's reasoning, as markdown. */
    text: string;
    /** The stream the reasoning was shown in, which its live and its stored message share. */
    streamingId?: string;
    /** The model is still reasoning: the block is open until the answer starts, unless the user closes it. */
    isThinking?: boolean;
    artifactRunId?: string;
    className?: string;
}

/** The reasoning of the model behind a "Thinking" toggle, apart from the text it wrote for the user. */
export function ThinkingBlock({ text, streamingId, isThinking = false, artifactRunId, className }: ThinkingBlockProps) {
    const { t } = useUITranslation();
    const choices = useContext(ThinkingChoicesContext);
    const [userExpanded, setUserExpanded] = useState(() => (streamingId ? choices?.get(streamingId) : undefined));
    const isExpanded = userExpanded ?? isThinking;
    const blocks = useMemo(() => (isExpanded ? splitStreamingMarkdownBlocks(text) : []), [isExpanded, text]);

    const toggle = () => {
        setUserExpanded(!isExpanded);
        if (streamingId) choices?.set(streamingId, !isExpanded);
    };

    return (
        <div className={cn('min-w-0', className)} data-testid="thinking-block">
            <Button
                type="button"
                variant="ghost"
                size="xs"
                className="-ms-2 font-medium text-muted hover:text-foreground"
                aria-expanded={isExpanded}
                onClick={toggle}
            >
                <ChevronRight
                    className={cn('size-3.5 transition-transform', isExpanded ? 'rotate-90' : 'rtl:rotate-180')}
                    aria-hidden="true"
                />
                {isThinking ? t('agent.thinking') : t('agent.thinkingTitle')}
            </Button>
            {isExpanded && (
                <div
                    className={cn(AGENT_PROSE_CLASS, 'mt-1 border-s-2 border-border ps-3 text-sm text-muted')}
                    style={{ overflowWrap: 'anywhere' }}
                >
                    {blocks.map((block, index) => (
                        <MarkdownRenderer key={index} artifactRunId={artifactRunId}>
                            {block}
                        </MarkdownRenderer>
                    ))}
                </div>
            )}
        </div>
    );
}
