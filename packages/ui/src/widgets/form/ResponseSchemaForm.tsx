import {
    type ResponseContentError,
    type ResponseField,
    type ResponseFieldOption,
    validateResponseContent,
} from '@vertesia/common';
import { Button, Checkbox, cn, FormItem, Input } from '@vertesia/ui/core';
import { useUITranslation } from '@vertesia/ui/i18n';
import { Send } from 'lucide-react';
import { type ReactNode, type SubmitEvent, useId, useRef, useState } from 'react';

export interface ResponseSchemaFormProps {
    /** What to ask, from `parseResponseSchema`. */
    fields: ResponseField[];
    /** Called with an answer the fields accept. */
    onSubmit: (content: Record<string, unknown>) => void;
    /** Shows a button to refuse to answer. */
    onDecline?: () => void;
    disabled?: boolean;
    isSubmitting?: boolean;
    className?: string;
    /** Styles the fields without the buttons, so that a long form can scroll above them. */
    fieldsClassName?: string;
    /** What was typed before in a form for the same fields, from `onDraftsChange`. Read once. */
    initialDrafts?: ResponseFormDrafts;
    /** Called at each change, so that what is typed can outlive the form. */
    onDraftsChange?: (drafts: ResponseFormDrafts) => void;
}

type Translate = ReturnType<typeof useUITranslation>['t'];

/** What a control holds while it is edited: numbers and dates stay the text that was typed. */
type Draft = string | string[] | boolean | undefined;
export type ResponseFormDrafts = Record<string, Draft>;

/**
 * A form for the answer a response schema describes. A schema can come from a model, so its titles and descriptions
 * are shown as plain text.
 */
export function ResponseSchemaForm({
    fields,
    onSubmit,
    onDecline,
    disabled = false,
    isSubmitting = false,
    className,
    fieldsClassName,
    initialDrafts,
    onDraftsChange,
}: ResponseSchemaFormProps) {
    const { t } = useUITranslation();
    const formRef = useRef<HTMLFormElement>(null);
    const [drafts, setDrafts] = useState<ResponseFormDrafts>(() => initialDrafts ?? defaultDrafts(fields));
    const [errors, setErrors] = useState<ResponseContentError[]>([]);
    const isDisabled = disabled || isSubmitting;

    const update = (name: string, draft: Draft) => {
        const next = { ...drafts, [name]: draft };
        setDrafts(next);
        onDraftsChange?.(next);
        setErrors((current) => current.filter((error) => error.field !== name));
    };

    const fieldElement = (index: number) => formRef.current?.querySelector(`[data-response-field="${index}"]`);

    const submit = (event: SubmitEvent) => {
        event.preventDefault();
        if (isDisabled) return;
        const content = draftsToContent(fields, drafts);
        const problems = validateResponseContent(fields, content);
        const invalid = fields.flatMap(
            (field, index) =>
                unreadableInputError(field, fieldElement(index)) ??
                problems.filter((problem) => problem.field === field.name),
        );
        setErrors(invalid);
        if (invalid.length === 0) {
            onSubmit(content);
            return;
        }
        fieldElement(fields.findIndex((field) => field.name === invalid[0].field))
            ?.querySelector<HTMLElement>('input, select, button[role="checkbox"]')
            ?.focus();
    };

    return (
        <form ref={formRef} noValidate onSubmit={submit} className={cn('flex flex-col gap-4', className)}>
            <div className={cn('flex flex-col gap-4', fieldsClassName)}>
                {fields.map((field, index) => {
                    const error = errors.find((candidate) => candidate.field === field.name);
                    return (
                        <div key={field.name} data-response-field={index}>
                            <ResponseFieldControl
                                field={field}
                                draft={drafts[field.name]}
                                onChange={(draft) => update(field.name, draft)}
                                error={error && responseErrorText(error, t)}
                                disabled={isDisabled}
                            />
                        </div>
                    );
                })}
            </div>
            <div className="flex items-center justify-end gap-2">
                {onDecline && (
                    <Button type="button" variant="outline" size="sm" onClick={onDecline} disabled={isDisabled}>
                        {t('responseForm.decline')}
                    </Button>
                )}
                <Button type="submit" size="sm" disabled={isDisabled} isLoading={isSubmitting}>
                    <Send className="size-4" aria-hidden="true" />
                    {t('responseForm.submit')}
                </Button>
            </div>
        </form>
    );
}

interface ResponseFieldControlProps {
    field: ResponseField;
    draft: Draft;
    onChange: (draft: Draft) => void;
    error?: string;
    disabled: boolean;
}

function ResponseFieldControl({ field, draft, onChange, error, disabled }: ResponseFieldControlProps) {
    const { t } = useUITranslation();
    const label = field.title ?? field.name;

    if (field.kind === 'boolean') {
        return (
            <BooleanField
                label={label}
                field={field}
                checked={draft === true}
                onChange={onChange}
                error={error}
                disabled={disabled}
            />
        );
    }
    if (field.kind === 'multi_select') {
        return (
            <MultiSelectField
                label={label}
                description={field.description}
                required={field.required}
                options={field.options}
                selected={Array.isArray(draft) ? draft : []}
                onChange={onChange}
                error={error}
                disabled={disabled}
            />
        );
    }

    const value = typeof draft === 'string' ? draft : '';
    const required = field.required || undefined;
    return (
        <FormItem label={label} required={field.required} helpText={field.description} error={error}>
            {field.kind === 'select' ? (
                <select
                    className="w-full rounded-md border border-input bg-background px-2 py-2 text-sm text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:opacity-50"
                    value={value}
                    onChange={(event) => onChange(event.target.value)}
                    disabled={disabled}
                    aria-required={required}
                >
                    <option value="">{t('responseForm.selectOption')}</option>
                    {field.options.map((option) => (
                        <option key={option.value} value={option.value}>
                            {option.label}
                        </option>
                    ))}
                </select>
            ) : (
                <Input
                    // The browser draws a date field's calendar button in the color scheme, not in the theme.
                    className="px-2 scheme-light dark:scheme-dark"
                    type={inputType(field)}
                    step={field.kind === 'number' && !field.integer ? 'any' : undefined}
                    clearable={false}
                    value={value}
                    onChange={onChange}
                    disabled={disabled}
                    aria-required={required}
                />
            )}
        </FormItem>
    );
}

function BooleanField({
    label,
    field,
    checked,
    onChange,
    error,
    disabled,
}: Pick<ResponseFieldControlProps, 'field' | 'onChange' | 'error' | 'disabled'> & { label: string; checked: boolean }) {
    const id = useId();
    const messagesId = useId();
    return (
        <div className="flex flex-col gap-1">
            <div className="flex items-center gap-2">
                <Checkbox
                    id={id}
                    checked={checked}
                    onCheckedChange={(next) => onChange(next === true)}
                    disabled={disabled}
                    aria-describedby={field.description || error ? messagesId : undefined}
                    aria-invalid={error ? true : undefined}
                />
                <label htmlFor={id} className="text-sm font-medium">
                    {label}
                </label>
            </div>
            <FieldMessages id={messagesId} description={field.description} error={error} />
        </div>
    );
}

function MultiSelectField({
    label,
    description,
    required,
    options,
    selected,
    onChange,
    error,
    disabled,
}: Pick<ResponseFieldControlProps, 'onChange' | 'error' | 'disabled'> & {
    label: string;
    description?: string;
    required: boolean;
    options: ResponseFieldOption[];
    selected: string[];
}) {
    const id = useId();
    const messagesId = useId();
    const toggle = (value: string, checked: boolean) => {
        // In the schema's order, so that the same choices always make the same answer.
        onChange(
            options
                .map((option) => option.value)
                .filter((option) => (option === value ? checked : selected.includes(option))),
        );
    };
    return (
        <fieldset
            className="flex flex-col gap-1.5"
            aria-describedby={description || error ? messagesId : undefined}
            disabled={disabled}
        >
            <legend className="mb-1.5 text-sm font-medium">
                {label}
                {required && <RequiredMark />}
            </legend>
            {options.map((option, index) => (
                <div key={option.value} className="flex items-center gap-2">
                    <Checkbox
                        id={`${id}-${index}`}
                        checked={selected.includes(option.value)}
                        onCheckedChange={(next) => toggle(option.value, next === true)}
                        disabled={disabled}
                        aria-invalid={error ? true : undefined}
                    />
                    <label htmlFor={`${id}-${index}`} className="text-sm">
                        {option.label}
                    </label>
                </div>
            ))}
            <FieldMessages id={messagesId} description={description} error={error} />
        </fieldset>
    );
}

function RequiredMark() {
    return <span className="ms-1 text-destructive">*</span>;
}

/** Help and error under a control `FormItem` cannot wire, because it is a group or has its label beside it. */
function FieldMessages({ id, description, error }: { id: string; description?: ReactNode; error?: string }) {
    if (!description && !error) return null;
    return (
        <div id={id} className="flex flex-col gap-1 text-xs">
            {description && <p className="text-muted">{description}</p>}
            {error && <p className="text-destructive">{error}</p>}
        </div>
    );
}

function inputType(field: Extract<ResponseField, { kind: 'text' | 'number' }>): string {
    if (field.kind === 'number') return 'number';
    switch (field.format) {
        case 'email':
            return 'email';
        case 'uri':
            return 'url';
        case 'date':
            return 'date';
        case 'date-time':
            return 'datetime-local';
        default:
            return 'text';
    }
}

/**
 * What is typed in a number or date field but is not one (`12-`, half a date). The browser reports such an input as
 * empty, so without this the answer would silently leave it out.
 */
function unreadableInputError(field: ResponseField, element?: Element | null): ResponseContentError | undefined {
    if (!element?.querySelector('input')?.validity.badInput) return undefined;
    if (field.kind === 'number') {
        const expected = field.integer ? 'integer' : 'number';
        return { field: field.name, code: 'type', expected, message: 'must be a number' };
    }
    return { field: field.name, code: 'format', expected: 'date', message: 'must be a date' };
}

const isDateTime = (field: ResponseField) => field.kind === 'text' && field.format === 'date-time';

function defaultDrafts(fields: readonly ResponseField[]): ResponseFormDrafts {
    return Object.fromEntries(
        fields.map((field) => {
            const value = field.default;
            if (typeof value === 'number') return [field.name, String(value)];
            if (typeof value === 'string' && isDateTime(field)) return [field.name, toLocalDateTime(value)];
            return [field.name, value];
        }),
    );
}

/** The answer the drafts stand for. What was left empty is left out, for the validator to judge. */
function draftsToContent(fields: readonly ResponseField[], drafts: ResponseFormDrafts): Record<string, unknown> {
    const content: Record<string, unknown> = {};
    for (const field of fields) {
        const draft = drafts[field.name];
        if (field.kind === 'boolean') {
            // A checkbox cannot look unanswered: one that must be answered and is unticked says no.
            if (draft !== undefined || field.required) content[field.name] = draft === true;
        } else if (draft !== undefined && typeof draft !== 'boolean' && draft.length > 0) {
            content[field.name] = readDraft(field, draft);
        }
    }
    return content;
}

function readDraft(field: ResponseField, draft: string | string[]): unknown {
    if (typeof draft !== 'string') return draft;
    if (field.kind === 'number') return Number(draft);
    if (!isDateTime(field)) return draft;
    // A year of more than 4 digits can be typed but not read: the validator then reports the text as it is.
    const date = new Date(draft);
    return Number.isNaN(date.getTime()) ? draft : date.toISOString();
}

/** The value of a `datetime-local` input for an instant: that time where the user is, without its offset. */
function toLocalDateTime(value: string): string {
    const date = new Date(value);
    return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

function responseErrorText({ code, expected, message }: ResponseContentError, t: Translate): string {
    switch (code) {
        case 'required':
            return t('responseForm.error.required');
        case 'type':
            return expected === 'integer' ? t('responseForm.error.integer') : t('responseForm.error.number');
        case 'min_length':
            return t('responseForm.error.minLength', { limit: expected });
        case 'max_length':
            return t('responseForm.error.maxLength', { limit: expected });
        case 'format':
            return expected === 'email'
                ? t('responseForm.error.email')
                : expected === 'uri'
                  ? t('responseForm.error.uri')
                  : t('responseForm.error.date');
        case 'minimum':
            return t('responseForm.error.minimum', { limit: expected });
        case 'maximum':
            return t('responseForm.error.maximum', { limit: expected });
        case 'min_items':
            return t('responseForm.error.minItems', { limit: expected });
        case 'max_items':
            return t('responseForm.error.maxItems', { limit: expected });
        default:
            return message;
    }
}
