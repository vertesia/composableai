import type {
    CatalogInteractionRef,
    ContentTypeIntakePolicy,
    InferenceProfileRecord,
    IntakePageRanges,
    InteractionExecutionConfiguration,
} from '@vertesia/common';
import { Button, FormItem, InfoTip, NumberInput, SelectBox, Textarea, VTooltip } from '@vertesia/ui/core';
import { useUITranslation } from '@vertesia/ui/i18n';
import { ChevronDown, ChevronRight, Plus, Trash2 } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { SelectEnvironment, SelectModel } from '../../environment/SelectEnvironment.js';
import {
    type IntakePolicyPath,
    replaceIntakeRange,
    updateExecutionEnvironment,
    updateExecutionModel,
    updateExecutionProfile,
    updateIntakePolicy,
} from './intake-policy-editor.logic.js';

export interface IntakeProfileChoices {
    items: InferenceProfileRecord[];
    loading?: boolean;
    error?: boolean;
}

export interface IntakeInteractionChoices {
    items: CatalogInteractionRef[];
    loading?: boolean;
    error?: boolean;
}

interface IntakePolicyFormProps {
    policy: ContentTypeIntakePolicy;
    onChange: (policy: ContentTypeIntakePolicy) => void;
    readonly?: boolean;
    /** Show per-type identification guidance fields (true on Content Types, or automatically when already set). */
    showIdentification?: boolean;
    profileOptions?: IntakeProfileChoices;
    interactionOptions?: IntakeInteractionChoices;
}

interface SelectOption<T extends string | number> {
    value: T;
    label: string;
}

function hasAdvancedOverrides(policy: ContentTypeIntakePolicy): boolean {
    const conv = policy.text_conversion;
    const ext = policy.extraction;
    const grounding = ext?.grounding;
    const media = policy.media_analysis;
    return Boolean(
        conv?.config ||
            conv?.page_ranges?.length ||
            conv?.method === 'custom' ||
            conv?.custom?.interaction ||
            ext?.config ||
            ext?.interaction ||
            ext?.max_pages !== undefined ||
            ext?.page_ranges?.length ||
            grounding?.max_pages !== undefined ||
            grounding?.update_properties !== undefined ||
            media?.audio ||
            media?.video ||
            media?.image,
    );
}

export function IntakePolicyForm({
    policy,
    onChange,
    readonly = false,
    showIdentification = false,
    profileOptions = { items: [] },
    interactionOptions = { items: [] },
}: IntakePolicyFormProps) {
    const { t } = useUITranslation();
    const [advancedOpen, setAdvancedOpen] = useState(() => hasAdvancedOverrides(policy));
    const setValue = (path: IntakePolicyPath, value: unknown) => onChange(updateIntakePolicy(policy, path, value));

    const grounding = policy.extraction?.grounding;
    const conversionMethods: readonly ('auto' | 'basic' | 'llm' | 'custom')[] =
        policy.text_conversion?.method === 'llm' ? ['auto', 'basic', 'llm', 'custom'] : ['auto', 'basic', 'custom'];
    const optonTiers: readonly ('auto' | 'eco' | 'standard' | 'plus' | 'mini' | 'small')[] =
        policy.opton?.tier === 'mini' || policy.opton?.tier === 'small'
            ? ['auto', 'eco', 'standard', 'plus', policy.opton.tier]
            : ['auto', 'eco', 'standard', 'plus'];

    const showTypeIdentification =
        showIdentification || Boolean(policy.identification?.guidance || policy.identification?.distinguish_from);

    const mediaKinds: readonly { kind: 'audio' | 'video' | 'image'; title: string; fallback: string }[] = policy
        .media_analysis?.image
        ? [
              { kind: 'audio', title: t('intakePolicy.field.audioAnalysis'), fallback: 'sys:AnalyzeAudio' },
              { kind: 'video', title: t('intakePolicy.field.videoAnalysis'), fallback: 'sys:AnalyzeVideo' },
              { kind: 'image', title: t('intakePolicy.field.imageAnalysis'), fallback: 'sys:ExtractInformation' },
          ]
        : [
              { kind: 'audio', title: t('intakePolicy.field.audioAnalysis'), fallback: 'sys:AnalyzeAudio' },
              { kind: 'video', title: t('intakePolicy.field.videoAnalysis'), fallback: 'sys:AnalyzeVideo' },
          ];

    return (
        <div className="w-full px-1 py-2">
            <FormSection title={t('intakePolicy.section.opton')} description={t('intakePolicy.help.section.opton')}>
                <div className="grid gap-4 md:grid-cols-2">
                    <SelectField
                        label={t('intakePolicy.field.optonTier')}
                        description={t('intakePolicy.help.optonTier')}
                        value={policy.opton?.tier}
                        options={options(t, optonTiers)}
                        onChange={(value) => setValue(['opton', 'tier'], value)}
                        readonly={readonly}
                    />
                    <TriStateField
                        label={t('intakePolicy.field.sovereign')}
                        description={t('intakePolicy.help.sovereign')}
                        value={policy.opton?.sovereign}
                        onChange={(value) => setValue(['opton', 'sovereign'], value)}
                        readonly={readonly}
                    />
                </div>
            </FormSection>

            <FormSection
                title={t('intakePolicy.section.conversion')}
                description={t('intakePolicy.help.section.conversion')}
            >
                <div className="grid gap-4 md:grid-cols-2">
                    <TriStateField
                        label={t('intakePolicy.field.enabled')}
                        value={policy.text_conversion?.enabled}
                        onChange={(value) => setValue(['text_conversion', 'enabled'], value)}
                        readonly={readonly}
                    />
                    <SelectField
                        label={t('intakePolicy.field.method')}
                        description={t('intakePolicy.help.method')}
                        value={policy.text_conversion?.method}
                        options={options(t, conversionMethods)}
                        onChange={(value) => setValue(['text_conversion', 'method'], value)}
                        readonly={readonly}
                    />
                </div>
                <TextAreaField
                    label={t('intakePolicy.field.instructions')}
                    value={policy.text_conversion?.instructions}
                    onChange={(value) => setValue(['text_conversion', 'instructions'], value)}
                    readonly={readonly}
                    minLines={2}
                />
            </FormSection>

            <FormSection
                title={t('intakePolicy.section.extraction')}
                description={t('intakePolicy.help.section.extraction')}
            >
                <div className="grid gap-4 md:grid-cols-3">
                    <TriStateField
                        label={t('intakePolicy.field.enabled')}
                        value={policy.extraction?.enabled}
                        onChange={(value) => setValue(['extraction', 'enabled'], value)}
                        readonly={readonly}
                    />
                    <TriStateField
                        label={t('intakePolicy.field.groundingEnabled')}
                        description={t('intakePolicy.help.grounding')}
                        value={grounding?.enabled}
                        onChange={(value) => setValue(['extraction', 'grounding', 'enabled'], value)}
                        readonly={readonly}
                    />
                    <NumberField
                        label={t('intakePolicy.field.confidenceThreshold')}
                        description={t('intakePolicy.help.confidenceThreshold')}
                        value={grounding?.confidence_threshold}
                        min={0}
                        max={1}
                        step={0.05}
                        onChange={(value) => setValue(['extraction', 'grounding', 'confidence_threshold'], value)}
                        readonly={readonly}
                    />
                </div>
                <TextAreaField
                    label={t('intakePolicy.field.instructions')}
                    value={policy.extraction?.instructions}
                    onChange={(value) => setValue(['extraction', 'instructions'], value)}
                    readonly={readonly}
                    minLines={2}
                />
            </FormSection>

            <FormSection
                title={t('intakePolicy.section.classification')}
                description={t('intakePolicy.help.section.classification')}
            >
                <div className="grid gap-4 md:grid-cols-2">
                    <SelectField
                        label={t('intakePolicy.field.mode')}
                        description={t('intakePolicy.help.mode')}
                        value={policy.mode}
                        options={options(t, ['programmatic', 'agentic'])}
                        onChange={(value) => setValue(['mode'], value)}
                        readonly={readonly}
                    />
                    <SelectField
                        label={t('intakePolicy.field.defaultView')}
                        value={policy.default_view}
                        options={options(t, ['auto', 'pdf', 'text', 'image', 'properties'])}
                        onChange={(value) => setValue(['default_view'], value)}
                        readonly={readonly}
                    />
                </div>
                {showTypeIdentification && (
                    <div className="grid gap-4 md:grid-cols-2">
                        <TextAreaField
                            label={t('intakePolicy.field.identificationGuidance')}
                            description={t('intakePolicy.help.identificationGuidance')}
                            value={policy.identification?.guidance}
                            onChange={(value) => setValue(['identification', 'guidance'], value)}
                            readonly={readonly}
                            minLines={2}
                        />
                        <TextAreaField
                            label={t('intakePolicy.field.distinguishFrom')}
                            description={t('intakePolicy.help.distinguishFrom')}
                            value={policy.identification?.distinguish_from}
                            onChange={(value) => setValue(['identification', 'distinguish_from'], value)}
                            readonly={readonly}
                            minLines={2}
                        />
                    </div>
                )}
            </FormSection>

            <FormSection
                title={t('intakePolicy.section.embeddings')}
                description={t('intakePolicy.help.section.embeddings')}
            >
                <div className="grid gap-4 md:grid-cols-3">
                    <TriStateField
                        label={t('intakePolicy.field.textEmbedding')}
                        description={t('intakePolicy.help.textEmbedding')}
                        value={policy.embeddings?.text}
                        onChange={(value) => setValue(['embeddings', 'text'], value)}
                        readonly={readonly}
                    />
                    <TriStateField
                        label={t('intakePolicy.field.imageEmbedding')}
                        value={policy.embeddings?.image}
                        onChange={(value) => setValue(['embeddings', 'image'], value)}
                        readonly={readonly}
                    />
                    <TriStateField
                        label={t('intakePolicy.field.generateToc')}
                        value={policy.generate_toc}
                        onChange={(value) => setValue(['generate_toc'], value)}
                        readonly={readonly}
                    />
                </div>
                <TextAreaField
                    label={t('intakePolicy.field.renderingTemplate')}
                    description={t('intakePolicy.help.renderingTemplate')}
                    value={policy.rendering_template}
                    onChange={(value) => setValue(['rendering_template'], value)}
                    readonly={readonly}
                    monospace
                    minLines={3}
                />
            </FormSection>

            <section className="pb-3">
                <div className="mb-3 flex items-center gap-2">
                    <button
                        type="button"
                        onClick={() => setAdvancedOpen((open) => !open)}
                        aria-expanded={advancedOpen}
                        className="flex items-center gap-2 text-start text-sm font-semibold text-foreground hover:opacity-80"
                    >
                        {advancedOpen ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}
                        <span>{t('intakePolicy.section.advanced')}</span>
                    </button>
                    <InfoTip description={t('intakePolicy.help.section.advanced')} />
                </div>

                {advancedOpen && (
                    <div className="space-y-6 rounded-sm border bg-mixer-muted/15 p-4">
                        <div className="space-y-4">
                            <div className="text-xs font-semibold uppercase tracking-wide text-muted">
                                {t('intakePolicy.section.pageScopeLimits')}
                            </div>
                            <div className="grid gap-4 md:grid-cols-2">
                                <TriStateField
                                    label={t('intakePolicy.field.updateProperties')}
                                    description={t('intakePolicy.help.updateProperties')}
                                    value={grounding?.update_properties}
                                    onChange={(value) =>
                                        setValue(['extraction', 'grounding', 'update_properties'], value)
                                    }
                                    readonly={readonly}
                                />
                                <NumberField
                                    label={t('intakePolicy.field.maxPages')}
                                    description={t('intakePolicy.help.extractionMaxPages')}
                                    // A stored limit of the grounding block wins over the extraction's: show
                                    // the one that applies, and keep a single limit once it is edited.
                                    value={grounding?.max_pages ?? policy.extraction?.max_pages}
                                    min={1}
                                    onChange={(value) =>
                                        onChange(
                                            updateIntakePolicy(
                                                updateIntakePolicy(
                                                    policy,
                                                    ['extraction', 'grounding', 'max_pages'],
                                                    undefined,
                                                ),
                                                ['extraction', 'max_pages'],
                                                value,
                                            ),
                                        )
                                    }
                                    readonly={readonly}
                                />
                            </div>
                            <div className="grid gap-4 md:grid-cols-2">
                                <PageRangesField
                                    label={t('intakePolicy.field.extractionPageRanges')}
                                    value={policy.extraction?.page_ranges}
                                    onChange={(value) => setValue(['extraction', 'page_ranges'], value)}
                                    readonly={readonly}
                                />
                                <PageRangesField
                                    label={t('intakePolicy.field.conversionPageRanges')}
                                    value={policy.text_conversion?.page_ranges}
                                    onChange={(value) => setValue(['text_conversion', 'page_ranges'], value)}
                                    readonly={readonly}
                                />
                            </div>
                        </div>

                        <div className="space-y-3 border-t pt-4">
                            <div className="text-xs font-semibold uppercase tracking-wide text-muted">
                                {t('intakePolicy.section.conversionModel')}
                            </div>
                            <ModelRoutingRow
                                title={t('intakePolicy.section.conversionModel')}
                                interaction={
                                    policy.text_conversion?.method === 'custom'
                                        ? {
                                              title: t('intakePolicy.section.customConversion'),
                                              value: policy.text_conversion.custom?.interaction,
                                              onChange: (value) =>
                                                  setValue(['text_conversion', 'custom', 'interaction'], value),
                                          }
                                        : undefined
                                }
                                config={policy.text_conversion?.config}
                                onConfigChange={(value) => setValue(['text_conversion', 'config'], value)}
                                profileOptions={profileOptions}
                                interactionOptions={interactionOptions}
                                readonly={readonly}
                            />
                        </div>

                        <div className="space-y-3 border-t pt-4">
                            <div className="text-xs font-semibold uppercase tracking-wide text-muted">
                                {t('intakePolicy.section.extractionModel')}
                            </div>
                            <ModelRoutingRow
                                title={t('intakePolicy.section.extractionModel')}
                                interaction={{
                                    title: t('intakePolicy.tab.extraction'),
                                    description: t('intakePolicy.help.extractionInteraction'),
                                    value: policy.extraction?.interaction,
                                    onChange: (value) => setValue(['extraction', 'interaction'], value),
                                }}
                                config={policy.extraction?.config}
                                onConfigChange={(value) => setValue(['extraction', 'config'], value)}
                                profileOptions={profileOptions}
                                interactionOptions={interactionOptions}
                                readonly={readonly}
                            />
                        </div>

                        <div className="space-y-4 border-t pt-4">
                            <div className="flex items-center gap-2">
                                <span className="text-xs font-semibold uppercase tracking-wide text-muted">
                                    {t('intakePolicy.tab.media')}
                                </span>
                                <InfoTip description={t('intakePolicy.help.section.media')} />
                            </div>
                            {mediaKinds.map(({ kind, title, fallback }, index) => (
                                <div
                                    key={kind}
                                    className={index > 0 ? 'space-y-2 border-t border-border/50 pt-3' : 'space-y-2'}
                                >
                                    <div className="text-xs font-medium text-foreground">{title}</div>
                                    <ModelRoutingRow
                                        title={title}
                                        interaction={{
                                            title,
                                            fallback,
                                            value: policy.media_analysis?.[kind]?.interaction,
                                            onChange: (value) =>
                                                setValue(['media_analysis', kind, 'interaction'], value),
                                        }}
                                        config={policy.media_analysis?.[kind]?.config}
                                        onConfigChange={(value) => setValue(['media_analysis', kind, 'config'], value)}
                                        profileOptions={profileOptions}
                                        interactionOptions={interactionOptions}
                                        readonly={readonly}
                                    />
                                </div>
                            ))}
                        </div>
                    </div>
                )}
            </section>
        </div>
    );
}

function FormSection({
    title,
    description,
    children,
    last = false,
}: {
    title: string;
    /** Tooltip on an Info icon beside the heading. Hover-only, like every `InfoTip`. */
    description?: ReactNode;
    children: ReactNode;
    last?: boolean;
}) {
    return (
        <section className={last ? 'pb-3' : 'mb-6 border-b pb-6'}>
            <div className="mb-3 flex items-center gap-2">
                <h3 className="text-sm font-semibold">{title}</h3>
                <InfoTip description={description} />
            </div>
            <div className="space-y-4">{children}</div>
        </section>
    );
}

function TextAreaField({
    label,
    value,
    onChange,
    readonly,
    description,
    minLines = 3,
    monospace = false,
}: {
    label: string;
    value?: string;
    onChange: (value: string | undefined) => void;
    readonly: boolean;
    description?: string;
    minLines?: number;
    monospace?: boolean;
}) {
    return (
        <FormItem label={label} description={description}>
            <Textarea
                value={value ?? ''}
                onChange={(event) => onChange(event.target.value || undefined)}
                disabled={readonly}
                minLines={minLines}
                maxLines={14}
                className={monospace ? 'font-mono' : undefined}
            />
        </FormItem>
    );
}

function NumberField({
    label,
    description,
    value,
    onChange,
    readonly,
    min,
    max,
    step,
}: {
    label: string;
    description?: string;
    value?: number;
    onChange: (value: number | undefined) => void;
    readonly: boolean;
    min?: number;
    max?: number;
    step?: number;
}) {
    return (
        <FormItem label={label} description={description}>
            <NumberInput
                value={value}
                onChange={(value) => onChange(value === undefined || Number.isFinite(value) ? value : undefined)}
                disabled={readonly}
                min={min}
                max={max}
                step={step ?? 1}
                noScroll
            />
        </FormItem>
    );
}

function SelectField<T extends string | number>({
    label,
    description,
    value,
    options,
    onChange,
    readonly,
}: {
    label: string;
    description?: string;
    value?: T;
    options: SelectOption<T>[];
    onChange: (value: T | undefined) => void;
    readonly: boolean;
}) {
    const { t } = useUITranslation();
    const choices: SelectOption<T | '__inherit__'>[] = [
        { value: '__inherit__', label: t('intakePolicy.option.inherit') },
        ...options,
    ];
    const selected = choices.find((option) => option.value === value) ?? choices[0];
    return (
        <FormItem label={label} description={description}>
            <SelectBox
                aria-label={label}
                options={choices}
                value={selected}
                by="value"
                optionLabel={(option) => option.label}
                onChange={(option) => onChange(option.value === '__inherit__' ? undefined : option.value)}
                disabled={readonly}
            />
        </FormItem>
    );
}

function TriStateField({
    label,
    description,
    value,
    onChange,
    readonly,
}: {
    label: string;
    description?: string;
    value?: boolean;
    onChange: (value: boolean | undefined) => void;
    readonly: boolean;
}) {
    const { t } = useUITranslation();
    const choices = [
        { value: 'inherit', label: t('intakePolicy.option.inherit') },
        { value: 'enabled', label: t('intakePolicy.option.enabled') },
        { value: 'disabled', label: t('intakePolicy.option.disabled') },
    ] as const;
    const selectedValue = value === undefined ? 'inherit' : value ? 'enabled' : 'disabled';
    return (
        <FormItem label={label} description={description}>
            <SelectBox
                aria-label={label}
                options={[...choices]}
                value={choices.find((option) => option.value === selectedValue)}
                by="value"
                optionLabel={(option) => option.label}
                onChange={(option) => onChange(option.value === 'inherit' ? undefined : option.value === 'enabled')}
                disabled={readonly}
            />
        </FormItem>
    );
}

function PageRangesField({
    label,
    value,
    onChange,
    readonly,
}: {
    label?: string;
    value?: IntakePageRanges;
    onChange: (value: IntakePageRanges | undefined) => void;
    readonly: boolean;
}) {
    const { t } = useUITranslation();
    const remove = (index: number) => {
        const next = value?.filter((_, rangeIndex) => rangeIndex !== index);
        onChange(next?.length ? next : undefined);
    };
    return (
        <FormItem label={label ?? t('intakePolicy.field.pageRanges')} description={t('intakePolicy.help.pageRanges')}>
            <div className="space-y-2">
                {value?.map((range, index) => (
                    <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_2.25rem] gap-2" key={`${index}`}>
                        <NumberInput
                            aria-label={t('intakePolicy.field.rangeStart')}
                            value={range[0]}
                            onChange={(next) => {
                                if (next !== undefined && Number.isFinite(next)) {
                                    onChange(replaceIntakeRange(value, index, 0, next));
                                }
                            }}
                            disabled={readonly}
                            step={1}
                            noScroll
                        />
                        <NumberInput
                            aria-label={t('intakePolicy.field.rangeEnd')}
                            value={range[1]}
                            onChange={(next) => {
                                if (next !== undefined && Number.isFinite(next)) {
                                    onChange(replaceIntakeRange(value, index, 1, next));
                                }
                            }}
                            disabled={readonly}
                            step={1}
                            noScroll
                        />
                        <VTooltip description={t('intakePolicy.action.removeRange')}>
                            <Button
                                type="button"
                                variant="ghost"
                                size="icon"
                                aria-label={t('intakePolicy.action.removeRange')}
                                onClick={() => remove(index)}
                                disabled={readonly}
                            >
                                <Trash2 className="size-4" />
                            </Button>
                        </VTooltip>
                    </div>
                ))}
                <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => onChange([...(value ?? []), [1, 1]])}
                    disabled={readonly}
                >
                    <Plus className="size-4" />
                    {t('intakePolicy.action.addRange')}
                </Button>
            </div>
        </FormItem>
    );
}

/**
 * Single-row routing control: Interaction (optional) + Inference profile side-by-side.
 * When Ad hoc is chosen, shows Environment + Model on the next line; detailed model options
 * belong in an Inference Profile.
 */
function ModelRoutingRow({
    title,
    interaction,
    config,
    onConfigChange,
    profileOptions,
    interactionOptions,
    readonly,
}: {
    title: string;
    interaction?: {
        title: string;
        fallback?: string;
        description?: string;
        value?: string;
        onChange: (value: string | undefined) => void;
    };
    config?: InteractionExecutionConfiguration;
    onConfigChange: (value: InteractionExecutionConfiguration | undefined) => void;
    profileOptions: IntakeProfileChoices;
    interactionOptions: IntakeInteractionChoices;
    readonly: boolean;
}) {
    const { t } = useUITranslation();
    const inherit = '__inherit__';
    const bypass = '__bypass__';
    // Older policies specified manual routing before profile selection was exposed.
    const adHoc =
        config?.inference_profile === null ||
        (config?.inference_profile === undefined && !!(config?.environment || config?.model));
    const selected = adHoc ? bypass : (config?.inference_profile ?? inherit);
    const profileIds = profileOptions.items.map((item) => item.id);
    if (selected !== inherit && selected !== bypass && !profileIds.includes(selected)) profileIds.push(selected);

    const profileLabel = (id: string) =>
        id === inherit
            ? t('intakePolicy.option.inherit')
            : id === bypass
              ? t('intakePolicy.option.noInferenceProfile')
              : (profileOptions.items.find((item) => item.id === id)?.name ?? id);

    const profileSelect = (
        <FormItem
            className={interaction ? undefined : 'w-full md:max-w-sm'}
            label={t('intakePolicy.field.inferenceProfile')}
            description={t('intakePolicy.help.inferenceProfile')}
            helpText={profileOptions.error ? t('intakePolicy.error.loadProfiles') : undefined}
        >
            <SelectBox
                aria-label={`${title}: ${t('intakePolicy.field.inferenceProfile')}`}
                value={selected}
                options={[inherit, bypass, ...profileIds]}
                optionLabel={profileLabel}
                filterBy={(id) => `${profileLabel(id)} ${id}`}
                onChange={(id) =>
                    onConfigChange(
                        updateExecutionProfile(
                            config,
                            id === inherit || id === undefined ? undefined : id === bypass ? null : id,
                        ),
                    )
                }
                isLoading={profileOptions.loading}
                disabled={readonly}
            />
        </FormItem>
    );

    return (
        <div className="space-y-3">
            {interaction ? (
                <div className="grid gap-4 md:grid-cols-2">
                    <InteractionField
                        title={interaction.title}
                        fallback={interaction.fallback}
                        description={interaction.description}
                        value={interaction.value}
                        choices={interactionOptions}
                        onChange={interaction.onChange}
                        readonly={readonly}
                    />
                    {profileSelect}
                </div>
            ) : (
                profileSelect
            )}
            {adHoc && (
                <div className="grid gap-4 md:grid-cols-2">
                    <FormItem label={t('intakePolicy.field.environment')}>
                        <SelectEnvironment
                            selectedEnvId={config?.environment}
                            onChange={(environment) =>
                                onConfigChange(updateExecutionEnvironment(config, environment?.id))
                            }
                            isClearable
                            disabled={readonly || !adHoc}
                        />
                    </FormItem>
                    <FormItem label={t('intakePolicy.field.model')}>
                        <SelectModel
                            envId={config?.environment}
                            selectedModelId={config?.model}
                            onChange={(model) => onConfigChange(updateExecutionModel(config, model?.id))}
                            isClearable
                            disabled={readonly || !adHoc || !config?.environment}
                        />
                    </FormItem>
                </div>
            )}
        </div>
    );
}

function InteractionField({
    title,
    fallback,
    description,
    value,
    choices,
    onChange,
    readonly,
}: {
    title: string;
    fallback?: string;
    description?: string;
    value?: string;
    choices: IntakeInteractionChoices;
    onChange: (value: string | undefined) => void;
    readonly: boolean;
}) {
    const { t } = useUITranslation();
    const inherit = '__inherit__';
    const entries = new Map<string, { value: string; label: string; group: string }>();
    entries.set(inherit, { value: inherit, label: t('intakePolicy.option.inherit'), group: '' });
    for (const item of choices.items) {
        const stored = item.type === 'stored' || item.type === 'draft';
        const reference = stored ? `${item.name}${item.type === 'draft' ? '@draft' : ''}` : item.id;
        const group = t(stored ? 'intakePolicy.option.databaseInteraction' : 'intakePolicy.option.codeInteraction');
        entries.set(reference, { value: reference, label: `${item.title ?? item.name} (${reference})`, group });
        if (stored && item.published && item.version !== undefined) {
            const version = `${item.name}@${item.version}`;
            entries.set(version, { value: version, label: `${item.title ?? item.name} (${version})`, group });
        }
        for (const tag of stored ? (item.tags ?? []) : []) {
            const tagged = `${item.name}@${tag}`;
            entries.set(tagged, { value: tagged, label: `${item.title ?? item.name} (${tagged})`, group });
        }
    }
    if (value && !entries.has(value)) entries.set(value, { value, label: value, group: '' });
    const options = [...entries.values()].sort((a, b) =>
        a.value === inherit ? -1 : b.value === inherit ? 1 : a.label.localeCompare(b.label),
    );
    return (
        <FormItem
            label={t('intakePolicy.field.interaction')}
            description={
                description ??
                (fallback ? t('intakePolicy.help.mediaInteraction', { interaction: fallback }) : undefined)
            }
            helpText={choices.error ? t('intakePolicy.error.loadInteractions') : undefined}
        >
            <SelectBox
                aria-label={`${title}: ${t('intakePolicy.field.interaction')}`}
                options={options}
                value={entries.get(value ?? inherit)}
                by="value"
                optionLabel={(item) => item.label}
                groupBy={(item) => item.group}
                filterBy={(item) => `${item.label} ${item.value}`}
                onChange={(item) => onChange(item && item.value !== inherit ? item.value : undefined)}
                isLoading={choices.loading}
                disabled={readonly}
            />
        </FormItem>
    );
}

function options<T extends string>(t: (key: string) => string, values: readonly T[]): SelectOption<T>[] {
    return values.map((value) => ({ value, label: t(`intakePolicy.option.${value}`) }));
}
