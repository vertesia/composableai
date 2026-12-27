import { Button, cn } from '@vertesia/ui/core';
import { Env } from '@vertesia/ui/env';
import { useUITranslation } from '@vertesia/ui/i18n';
import { AlertCircle, CheckCircle, HelpCircle, MessageSquare, Send, XCircle } from 'lucide-react';
import React from 'react';
import { MarkdownRenderer } from '../../../widgets/markdown/MarkdownRenderer';

/** Option for user to select */
export interface AskUserOption {
    id: string;
    label: string;
    description?: string;
    icon?: React.ReactNode;
}

export function isAskUserOptions(value: unknown): value is AskUserOption[] {
    return (
        Array.isArray(value) &&
        value.every((option: unknown) => {
            if (!option || typeof option !== 'object' || Array.isArray(option)) return false;
            const { id, label, description } = option as Partial<AskUserOption>;
            return (
                typeof id === 'string' &&
                typeof label === 'string' &&
                (description == null || typeof description === 'string')
            );
        })
    );
}

/** Props for the AskUserWidget component */
export interface AskUserWidgetProps {
    /** The question or prompt to display */
    question: string;
    /** Optional description or additional context */
    description?: string;
    /** Options for the user to choose from */
    options?: AskUserOption[];
    /** Called when user selects an option (single select mode) */
    onSelect?: (optionId: string) => void;
    /** Called when user submits selected options (multi select mode) */
    onMultiSelect?: (optionIds: string[]) => void;
    /** Called when user submits a free-form response */
    onSubmit?: (response: string) => void;
    /** Whether to show a text input for free-form response */
    allowFreeResponse?: boolean;
    /** Whether to allow multiple selections with checkboxes */
    multiSelect?: boolean;
    /** Placeholder for free-form input */
    placeholder?: string;
    /** Label for the free-form submit button */
    submitLabel?: string;
    /** Whether the widget is in a loading/processing state */
    isLoading?: boolean;
    /** Custom icon to display */
    icon?: React.ReactNode;
    /** Variant for styling */
    variant?: 'default' | 'warning' | 'info' | 'success';
    /** Hide the default icon */
    hideIcon?: boolean;
    /** Hide the border */
    hideBorder?: boolean;
    /** Use the compact chat transcript layout */
    compact?: boolean;
    /** Render as a resolved transcript prompt, without pending controls */
    answered?: boolean;
    /** Optional action beside the question, inside the existing card header. */
    headerAction?: React.ReactNode;
    /** ID of the response controls for an accessible disclosure action. */
    responseControlsId?: string;
    /** Hide response controls while keeping drafts and selections mounted. */
    responseControlsHidden?: boolean;
    /** More ways to answer, shown after the options (for example "Edit and run" on a tool approval prompt). */
    extraActions?: React.ReactNode;
    /**
     * What the user should read before answering, shown under the question and above the options (for example the
     * arguments of a tool call waiting for approval). Hidden with the response controls.
     */
    body?: React.ReactNode;

    // Styling props for full customization
    /** Additional className for the outer container */
    className?: string;
    /** Additional className for the card wrapper */
    cardClassName?: string;
    /** Additional className for the header section */
    headerClassName?: string;
    /** Additional className for the icon wrapper */
    iconClassName?: string;
    /** Additional className for the question text */
    questionClassName?: string;
    /** Additional className for the description text */
    descriptionClassName?: string;
    /** Additional className for the options container */
    optionsClassName?: string;
    /** Additional className for option buttons */
    buttonClassName?: string;
    /** Additional className for the input container */
    inputContainerClassName?: string;
    /** Additional className for the text input */
    inputClassName?: string;
    /** Additional className for the submit button */
    submitButtonClassName?: string;
}

const VARIANT_STYLES = {
    default: {
        border: 'border-s-attention',
        bg: 'bg-attention',
        icon: 'text-attention',
    },
    warning: {
        border: 'border-s-destructive',
        bg: 'bg-destructive',
        icon: 'text-destructive',
    },
    info: {
        border: 'border-s-info',
        bg: 'bg-info',
        icon: 'text-info',
    },
    success: {
        border: 'border-s-success',
        bg: 'bg-success',
        icon: 'text-success',
    },
};

const VARIANT_ICONS = {
    default: HelpCircle,
    warning: AlertCircle,
    info: MessageSquare,
    success: CheckCircle,
};

const SCROLLABLE_PROMPT_CLASS = 'max-h-80 overflow-y-auto overscroll-contain pe-2';

/**
 * AskUserWidget - A styled component for displaying agent prompts/questions to users
 *
 * Use this when the agent needs user input, confirmation, or selection from options.
 * Supports both option selection and free-form text input.
 */
export function AskUserWidget({
    question,
    description,
    options,
    onSelect,
    onMultiSelect,
    onSubmit,
    allowFreeResponse = false,
    multiSelect = false,
    placeholder,
    submitLabel,
    isLoading = false,
    icon,
    variant = 'default',
    hideIcon = false,
    hideBorder = false,
    compact = false,
    answered = false,
    headerAction,
    responseControlsId,
    responseControlsHidden = false,
    extraActions,
    body,
    // Styling props
    className,
    cardClassName,
    headerClassName,
    iconClassName,
    questionClassName,
    descriptionClassName,
    optionsClassName,
    buttonClassName,
    inputContainerClassName,
    inputClassName,
    submitButtonClassName,
}: AskUserWidgetProps) {
    const { t } = useUITranslation();
    const resolvedSubmitLabel = submitLabel ?? t('agent.send');
    const [inputValue, setInputValue] = React.useState('');
    const [selectedOptions, setSelectedOptions] = React.useState<Set<string>>(new Set());
    const inputRef = React.useRef<HTMLInputElement>(null);

    const styles = VARIANT_STYLES[variant];
    const DefaultIcon = VARIANT_ICONS[variant];
    const validOptions = isAskUserOptions(options);
    const safeOptions = validOptions ? options : [];
    // Next to predefined options the input is an alternative to picking one, not the whole prompt.
    const resolvedPlaceholder =
        placeholder ?? (safeOptions.length > 0 ? t('agent.typeDifferentResponse') : t('agent.typeYourResponse'));
    const invalidOptionsReported = React.useRef(false);

    React.useEffect(() => {
        if (options === undefined || validOptions || invalidOptionsReported.current) return;

        invalidOptionsReported.current = true;
        Env.logger.warn('AskUserWidget received invalid options; rendering without options', {
            vertesia: {
                component: 'AskUserWidget',
                received_type: typeof options,
            },
        });
    }, [options, validOptions]);

    const toggleOption = (optionId: string) => {
        setSelectedOptions((prev) => {
            const next = new Set(prev);
            if (next.has(optionId)) {
                next.delete(optionId);
            } else {
                next.add(optionId);
            }
            return next;
        });
    };

    const handleMultiSubmit = () => {
        if (selectedOptions.size > 0 && onMultiSelect) {
            onMultiSelect(Array.from(selectedOptions));
            setSelectedOptions(new Set());
        }
    };

    const handleSubmit = () => {
        if (inputValue.trim() && onSubmit) {
            onSubmit(inputValue.trim());
            setInputValue('');
        }
    };

    const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
        if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            handleSubmit();
        }
    };

    const borderClass = hideBorder ? '' : `border-s-4 ${styles.border}`;

    if (compact) {
        const iconNode = icon || <DefaultIcon className="size-4" />;
        const compactQuestion = (
            <div className={cn('agent-ask-question text-sm leading-6 text-foreground/85', questionClassName)}>
                <MarkdownRenderer>{question}</MarkdownRenderer>
            </div>
        );

        if (answered) {
            return (
                <div className={cn('my-1.5 font-sans', className)}>
                    <div className={SCROLLABLE_PROMPT_CLASS}>
                        {compactQuestion}
                        {description && (
                            <p className={cn('mt-1 text-xs leading-5 text-muted', descriptionClassName)}>
                                {description}
                            </p>
                        )}
                    </div>
                </div>
            );
        }

        return (
            <div className={cn('my-2 font-sans', className)}>
                <div className={cn('rounded-lg border border-border bg-background/60 shadow-none', cardClassName)}>
                    <div className={cn('px-3 py-2', headerClassName)}>
                        <div className="flex items-start gap-2.5">
                            {!hideIcon && (
                                <div className={cn('mt-1 shrink-0 text-attention', iconClassName)}>{iconNode}</div>
                            )}
                            <div className="min-w-0 flex-1">
                                <div className={SCROLLABLE_PROMPT_CLASS}>
                                    {compactQuestion}
                                    {description && (
                                        <p className={cn('mt-1 text-xs leading-5 text-muted', descriptionClassName)}>
                                            {description}
                                        </p>
                                    )}
                                </div>
                            </div>
                            {headerAction}
                        </div>
                    </div>

                    <div id={responseControlsId} hidden={responseControlsHidden}>
                        {body && <div className="px-3 pb-2">{body}</div>}
                        {safeOptions.length > 0 && (
                            <div className={cn('flex flex-col gap-1.5 px-3 pb-3 pt-0', optionsClassName)}>
                                {multiSelect ? (
                                    <>
                                        {safeOptions.map((option) => {
                                            const selected = selectedOptions.has(option.id);
                                            return (
                                                <label
                                                    key={option.id}
                                                    className={cn(
                                                        'flex cursor-pointer items-start gap-2.5 rounded-md border px-3 py-2 text-start transition-colors',
                                                        selected
                                                            ? 'border-info/60 bg-info/10'
                                                            : 'border-border bg-background/70 hover:bg-mixer-muted/15',
                                                        isLoading && 'cursor-not-allowed opacity-50',
                                                        buttonClassName,
                                                    )}
                                                >
                                                    <input
                                                        type="checkbox"
                                                        checked={selected}
                                                        onChange={() => toggleOption(option.id)}
                                                        disabled={isLoading}
                                                        className="mt-1 size-4 rounded border-border bg-background text-info checked:bg-current focus:ring-info"
                                                    />
                                                    <span className="min-w-0 flex-1">
                                                        <span className="flex items-center gap-2 text-sm font-medium leading-5 text-foreground">
                                                            {option.icon}
                                                            <span className="wrap-break-word">{option.label}</span>
                                                        </span>
                                                        {option.description && (
                                                            <span className="mt-0.5 block wrap-break-word text-xs leading-5 text-muted">
                                                                {option.description}
                                                            </span>
                                                        )}
                                                    </span>
                                                </label>
                                            );
                                        })}
                                        <div className="pt-1">
                                            <Button
                                                size="sm"
                                                onClick={handleMultiSubmit}
                                                disabled={isLoading || selectedOptions.size === 0}
                                                className="inline-flex items-center gap-2"
                                            >
                                                <Send className="size-4" />
                                                {selectedOptions.size > 0
                                                    ? t('agent.submitSelectionCount', { count: selectedOptions.size })
                                                    : t('agent.submitSelection')}
                                            </Button>
                                        </div>
                                    </>
                                ) : (
                                    safeOptions.map((option) => (
                                        <button
                                            type="button"
                                            key={option.id}
                                            onClick={() => onSelect?.(option.id)}
                                            disabled={isLoading}
                                            className={cn(
                                                'flex w-full cursor-pointer items-start gap-2.5 rounded-md border border-border bg-background/70 px-3 py-2 text-start transition-colors',
                                                'hover:bg-mixer-muted/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                                                isLoading && 'cursor-not-allowed opacity-50',
                                                buttonClassName,
                                            )}
                                        >
                                            <span
                                                className="mt-1 size-4 shrink-0 rounded-full border border-border"
                                                aria-hidden="true"
                                            />
                                            <span className="min-w-0 flex-1">
                                                <span className="flex items-center gap-2 text-sm font-medium leading-5 text-foreground">
                                                    {option.icon}
                                                    <span className="wrap-break-word">{option.label}</span>
                                                </span>
                                                {option.description && (
                                                    <span className="mt-0.5 block wrap-break-word text-xs leading-5 text-muted">
                                                        {option.description}
                                                    </span>
                                                )}
                                            </span>
                                        </button>
                                    ))
                                )}
                            </div>
                        )}

                        {extraActions && <div className="flex flex-col px-3 pb-3 pt-0">{extraActions}</div>}

                        {allowFreeResponse && (
                            <div className={cn('px-3 pb-3 pt-0', inputContainerClassName)}>
                                <div className="flex gap-2">
                                    <input
                                        ref={inputRef}
                                        type="text"
                                        value={inputValue}
                                        onChange={(e) => setInputValue(e.target.value)}
                                        onKeyDown={handleKeyDown}
                                        placeholder={resolvedPlaceholder}
                                        disabled={isLoading}
                                        className={cn(
                                            'min-w-0 flex-1 rounded-md border border-border bg-background/70 px-3 py-2 text-sm text-foreground focus:border-transparent focus:ring-2 focus:ring-ring',
                                            inputClassName,
                                        )}
                                    />
                                    <Button
                                        size="sm"
                                        onClick={handleSubmit}
                                        disabled={isLoading || !inputValue.trim()}
                                        className={submitButtonClassName}
                                    >
                                        {isLoading ? '...' : resolvedSubmitLabel}
                                    </Button>
                                </div>
                            </div>
                        )}
                    </div>
                </div>
            </div>
        );
    }

    return (
        <div className={`my-4 font-sans ${className || ''}`}>
            <div className={`${borderClass} ${styles.bg} rounded-e-lg shadow-sm ${cardClassName || ''}`}>
                {/* Header with icon and question */}
                <div className={`px-4 py-3 ${headerClassName || ''}`}>
                    <div className="flex items-start gap-3">
                        {!hideIcon && (
                            <div className={`shrink-0 mt-0.5 ${styles.icon} ${iconClassName || ''}`}>
                                {icon || <DefaultIcon className="size-5" />}
                            </div>
                        )}
                        <div className="min-w-0 flex-1">
                            <div className={SCROLLABLE_PROMPT_CLASS}>
                                <div
                                    className={`agent-ask-question vprose prose prose-sm max-w-none text-foreground ${questionClassName || ''}`}
                                >
                                    <MarkdownRenderer>{question}</MarkdownRenderer>
                                </div>
                                {description && (
                                    <p className={`mt-1 text-sm text-muted ${descriptionClassName || ''}`}>
                                        {description}
                                    </p>
                                )}
                            </div>
                        </div>
                        {headerAction}
                    </div>
                </div>

                <div id={responseControlsId} hidden={responseControlsHidden}>
                    {body && <div className="px-4 pb-3">{body}</div>}
                    {/* Options */}
                    {safeOptions.length > 0 && (
                        <div className={`px-4 pb-3 pt-1 ${optionsClassName || ''}`}>
                            {multiSelect ? (
                                /* Multi-select mode with checkboxes */
                                <div className="space-y-2">
                                    {safeOptions.map((option) => (
                                        <label
                                            key={option.id}
                                            className={`flex items-start gap-3 px-4 py-3 rounded-lg cursor-pointer transition-colors
                                            ${
                                                selectedOptions.has(option.id)
                                                    ? 'bg-info border border-info'
                                                    : 'bg-card text-card-foreground border border-border hover:bg-muted'
                                            }
                                            ${isLoading ? 'opacity-50 cursor-not-allowed' : ''}`}
                                        >
                                            <input
                                                type="checkbox"
                                                checked={selectedOptions.has(option.id)}
                                                onChange={() => toggleOption(option.id)}
                                                disabled={isLoading}
                                                className="mt-0.5 w-4 h-4 rounded border-border text-info focus:ring-info bg-background checked:bg-current"
                                            />
                                            <div className="flex-1 overflow-hidden">
                                                <div className="flex items-center gap-2 text-sm font-medium text-foreground wrap-break-word">
                                                    {option.icon}
                                                    <span className="wrap-break-word">{option.label}</span>
                                                </div>
                                                {option.description && (
                                                    <div className="mt-1 text-sm text-muted wrap-break-word whitespace-pre-wrap">
                                                        {option.description}
                                                    </div>
                                                )}
                                            </div>
                                        </label>
                                    ))}
                                    <div className="pt-2">
                                        <Button
                                            size="sm"
                                            onClick={handleMultiSubmit}
                                            disabled={isLoading || selectedOptions.size === 0}
                                            className="flex items-center gap-2"
                                        >
                                            <Send className="size-4" />
                                            {selectedOptions.size > 0
                                                ? t('agent.submitSelectionCount', { count: selectedOptions.size })
                                                : t('agent.submitSelection')}
                                        </Button>
                                    </div>
                                </div>
                            ) : (
                                /* Single-select mode - always use full-width card layout for clarity */
                                <div className="flex flex-col gap-2 w-full">
                                    {safeOptions.map((option) => (
                                        <Button
                                            variant="unstyled"
                                            key={option.id}
                                            onClick={() => onSelect?.(option.id)}
                                            disabled={isLoading}
                                            className={`w-full h-auto whitespace-normal text-start px-4 py-3 rounded-lg border border-border
                                            bg-card text-card-foreground
                                            hover:bg-muted hover:border-border
                                            focus:outline-none focus:ring-2 focus:ring-info focus:ring-offset-1
                                            transition-colors
                                            ${isLoading ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'}
                                            ${buttonClassName || ''}`}
                                        >
                                            <div className="flex items-start gap-3">
                                                {option.icon && (
                                                    <span className="shrink-0 mt-0.5 text-muted">{option.icon}</span>
                                                )}
                                                <div className="flex-1 overflow-hidden">
                                                    <div className="font-medium text-sm text-foreground wrap-break-word text-center">
                                                        {option.label}
                                                    </div>
                                                    {option.description && (
                                                        <div className="mt-1 text-sm text-muted wrap-break-word whitespace-pre-wrap">
                                                            {option.description}
                                                        </div>
                                                    )}
                                                </div>
                                            </div>
                                        </Button>
                                    ))}
                                </div>
                            )}
                        </div>
                    )}

                    {extraActions && <div className="flex flex-col px-4 pb-3 pt-1">{extraActions}</div>}

                    {/* Free-form input */}
                    {allowFreeResponse && (
                        <div className={`px-4 pb-3 pt-1 ${inputContainerClassName || ''}`}>
                            <div className="flex gap-2">
                                <input
                                    ref={inputRef}
                                    type="text"
                                    value={inputValue}
                                    onChange={(e) => setInputValue(e.target.value)}
                                    onKeyDown={handleKeyDown}
                                    placeholder={resolvedPlaceholder}
                                    disabled={isLoading}
                                    className={`flex-1 px-3 py-2 text-sm border border-border rounded-md bg-card text-card-foreground focus:ring-2 focus:ring-info focus:border-transparent ${inputClassName || ''}`}
                                />
                                <Button
                                    size="sm"
                                    onClick={handleSubmit}
                                    disabled={isLoading || !inputValue.trim()}
                                    className={submitButtonClassName}
                                >
                                    {isLoading ? '...' : resolvedSubmitLabel}
                                </Button>
                            </div>
                        </div>
                    )}
                </div>
            </div>
        </div>
    );
}

/**
 * Simple confirmation widget - Yes/No options
 */
export interface ConfirmationWidgetProps {
    question: string;
    description?: string;
    onConfirm: () => void;
    onCancel: () => void;
    confirmLabel?: string;
    cancelLabel?: string;
    isLoading?: boolean;
    variant?: 'default' | 'warning';
    className?: string;
}

export function ConfirmationWidget({
    question,
    description,
    onConfirm,
    onCancel,
    confirmLabel,
    cancelLabel,
    isLoading = false,
    variant = 'default',
    className,
}: ConfirmationWidgetProps) {
    const { t } = useUITranslation();
    const resolvedConfirmLabel = confirmLabel ?? t('agent.yes');
    const resolvedCancelLabel = cancelLabel ?? t('agent.no');
    return (
        <AskUserWidget
            question={question}
            description={description}
            variant={variant}
            isLoading={isLoading}
            className={className}
            options={[
                {
                    id: 'confirm',
                    label: resolvedConfirmLabel,
                    icon: <CheckCircle className="size-4" />,
                },
                {
                    id: 'cancel',
                    label: resolvedCancelLabel,
                    icon: <XCircle className="size-4" />,
                },
            ]}
            onSelect={(id) => {
                if (id === 'confirm') onConfirm();
                else onCancel();
            }}
        />
    );
}
