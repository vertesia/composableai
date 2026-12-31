import { useUITranslation } from '@vertesia/ui/i18n';
import {
    CodeBlockErrorBoundary,
    CodeBlockPlaceholder,
    type CodeBlockRendererProps,
    isIncompleteJson,
    useCodeBlockContext,
} from '@vertesia/ui/widgets';
import { useMemo } from 'react';
import { AskUserWidget, type AskUserWidgetProps } from './AskUserWidget';

interface ProposalOption {
    id?: string;
    value?: string;
    label?: string;
    description?: string;
}

interface ProposalSpec {
    question?: string;
    title?: string;
    description?: string;
    options?: ProposalOption[];
    allowFreeResponse?: boolean;
    multiple?: boolean;
    variant?: AskUserWidgetProps['variant'];
}

/**
 * Proposal/AskUser code block handler.
 * Lives in features/agent/chat (not widgets/markdown) because it renders the
 * agent-specific AskUserWidget; placing it here breaks the
 * widgets/markdown ↔ features/agent/chat module cycle.
 */
export function ProposalCodeBlockHandler({ code }: CodeBlockRendererProps) {
    const { t } = useUITranslation();
    const { onProposalSelect, onProposalSubmit } = useCodeBlockContext();

    const incomplete = useMemo(() => isIncompleteJson(code), [code]);

    const widgetProps = useMemo((): AskUserWidgetProps | null => {
        if (incomplete) return null;

        try {
            const raw = code.trim();
            const spec = JSON.parse(raw) as ProposalSpec;

            if (!spec.options || (!spec.question && !spec.title)) {
                return null;
            }

            const props: AskUserWidgetProps = {
                question: spec.question || spec.title || '',
                description: spec.description,
                options: Array.isArray(spec.options)
                    ? spec.options.map((opt) => ({
                          id: opt.id || opt.value || '',
                          label: opt.label || '',
                          description: opt.description,
                      }))
                    : undefined,
                allowFreeResponse: spec.allowFreeResponse,
                multiSelect: spec.multiple,
                variant: spec.variant,
                onSelect: onProposalSelect,
                // Joined like the selections of an ask_user prompt.
                onMultiSelect: (optionIds) => (onProposalSubmit ?? onProposalSelect)?.(optionIds.join(', ')),
                onSubmit: onProposalSubmit,
                // Without a callback nothing takes the answer: a read-only view, or another prompt is waiting.
                isLoading: !onProposalSelect && !onProposalSubmit,
            };

            if (!props.question || !props.options?.length) {
                return null;
            }

            return props;
        } catch {
            return null;
        }
    }, [code, onProposalSelect, onProposalSubmit, incomplete]);

    if (incomplete) {
        return <CodeBlockPlaceholder type="proposal" message={t('markdown.loading.options')} />;
    }

    if (!widgetProps) {
        return <CodeBlockPlaceholder type="proposal" error={t('agent.invalidProposal')} />;
    }

    return (
        <CodeBlockErrorBoundary type="proposal" fallbackCode={code}>
            <AskUserWidget {...widgetProps} />
        </CodeBlockErrorBoundary>
    );
}
