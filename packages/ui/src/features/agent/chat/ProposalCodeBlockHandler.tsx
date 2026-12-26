import {
    CodeBlockErrorBoundary,
    CodeBlockPlaceholder,
    type CodeBlockRendererProps,
    isIncompleteJson,
    useCodeBlockContext,
} from '@vertesia/ui/widgets';
import { useMemo } from 'react';
import { type AskUserOption, AskUserWidget, type AskUserWidgetProps } from './AskUserWidget';
import { useProposalState } from './proposalContext';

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
    const { onProposalSelect, onProposalSubmit } = useCodeBlockContext();
    const proposal = useProposalState(code);
    // Outside a conversation, the host of the markdown handles the answer.
    const onSelect = proposal?.respond ?? onProposalSelect;
    const onSubmit = proposal?.respond ?? onProposalSubmit;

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
                onSelect,
                // Joined like the selections of an ask_user prompt.
                onMultiSelect: (optionIds) => onSubmit?.(optionIds.join(', ')),
                onSubmit,
            };

            if (!props.question || !props.options?.length) {
                return null;
            }

            return props;
        } catch {
            return null;
        }
    }, [code, onSelect, onSubmit, incomplete]);

    if (incomplete) {
        return <CodeBlockPlaceholder type="proposal" message="Loading options..." />;
    }

    if (!widgetProps) {
        return <CodeBlockPlaceholder type="proposal" error="Invalid proposal specification" />;
    }

    return (
        <CodeBlockErrorBoundary type="proposal" fallbackCode={code}>
            {proposal?.closed ? (
                <AskUserWidget
                    question={widgetProps.question}
                    description={widgetProps.description}
                    variant={widgetProps.variant}
                    body={<ClosedOptions options={widgetProps.options ?? []} />}
                />
            ) : (
                <AskUserWidget {...widgetProps} />
            )}
        </CodeBlockErrorBoundary>
    );
}

/** The options of a question that takes no answer any more, to read the conversation back. */
function ClosedOptions({ options }: { options: AskUserOption[] }) {
    return (
        <ul className="not-prose list-disc space-y-1 ps-5 text-sm text-foreground">
            {options.map((option) => (
                <li key={option.id}>
                    {option.label}
                    {option.description && <span className="block text-muted">{option.description}</span>}
                </li>
            ))}
        </ul>
    );
}
