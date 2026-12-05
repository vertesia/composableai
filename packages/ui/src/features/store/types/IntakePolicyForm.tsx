import type {
    CatalogInteractionRef,
    ContentTypeIntakePolicy,
    InferenceProfileRecord,
    IntakePageRanges,
    IntakeVisionDetail,
    InteractionExecutionConfiguration,
} from '@vertesia/common';
import {
    Button,
    FormItem,
    InfoTip,
    Input,
    NumberInput,
    SelectBox,
    TagsInput,
    Textarea,
    VTooltip,
} from '@vertesia/ui/core';
import { useUITranslation } from '@vertesia/ui/i18n';
import { Plus, Trash2 } from 'lucide-react';
import type { ReactNode } from 'react';
import { SelectEnvironment, SelectModel } from '../../environment/SelectEnvironment.js';
import { IntakeModelOptions } from './IntakeModelOptions.js';
import {
    type IntakePolicyPath,
    replaceIntakeRange,
    updateExecutionEnvironment,
    updateExecutionModel,
    updateExecutionProfile,
    updateIntakePolicy,
} from './intake-policy-editor.logic.js';

export type IntakePolicyFormSection =
    | 'classification'
    | 'conversion'
    | 'extraction'
    | 'grounding'
    | 'media'
    | 'memory'
    | 'output';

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
    section: IntakePolicyFormSection;
    onChange: (policy: ContentTypeIntakePolicy) => void;
    readonly?: boolean;
    profileOptions?: IntakeProfileChoices;
    interactionOptions?: IntakeInteractionChoices;
}

interface SelectOption<T extends string | number> {
    value: T;
    label: string;
}

export function IntakePolicyForm({
    policy,
    section,
    onChange,
    readonly = false,
    profileOptions = { items: [] },
    interactionOptions = { items: [] },
}: IntakePolicyFormProps) {
    const { t } = useUITranslation();
    const setValue = (path: IntakePolicyPath, value: unknown) => onChange(updateIntakePolicy(policy, path, value));

    if (section === 'media') {
        const media = [
            { kind: 'image', title: t('intakePolicy.field.imageAnalysis'), fallback: 'sys:ExtractInformation' },
            { kind: 'audio', title: t('intakePolicy.field.audioAnalysis'), fallback: 'sys:AnalyzeAudio' },
            { kind: 'video', title: t('intakePolicy.field.videoAnalysis'), fallback: 'sys:AnalyzeVideo' },
        ] as const;
        return (
            <FormSurface>
                {media.map(({ kind, title, fallback }, index) => (
                    <FormSection
                        key={kind}
                        title={title}
                        description={index === 0 ? t('intakePolicy.help.section.media') : undefined}
                        last={index === media.length - 1}
                    >
                        <InteractionField
                            title={title}
                            fallback={fallback}
                            value={policy.media_analysis?.[kind]?.interaction}
                            onChange={(value) => setValue(['media_analysis', kind, 'interaction'], value)}
                            choices={interactionOptions}
                            readonly={readonly}
                        />
                        <ModelConfigFields
                            title={title}
                            hideTitle
                            config={policy.media_analysis?.[kind]?.config}
                            onChange={(value) => setValue(['media_analysis', kind, 'config'], value)}
                            readonly={readonly}
                            profileOptions={profileOptions}
                        />
                    </FormSection>
                ))}
            </FormSurface>
        );
    }

    if (section === 'classification') {
        return (
            <FormSurface>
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
                            options={options(t, ['auto', 'text', 'pdf', 'image', 'properties'])}
                            onChange={(value) => setValue(['default_view'], value)}
                            readonly={readonly}
                        />
                    </div>
                    <TextAreaField
                        label={t('intakePolicy.field.identificationGuidance')}
                        description={t('intakePolicy.help.identificationGuidance')}
                        value={policy.identification?.guidance}
                        onChange={(value) => setValue(['identification', 'guidance'], value)}
                        readonly={readonly}
                    />
                    <TextAreaField
                        label={t('intakePolicy.field.distinguishFrom')}
                        description={t('intakePolicy.help.distinguishFrom')}
                        value={policy.identification?.distinguish_from}
                        onChange={(value) => setValue(['identification', 'distinguish_from'], value)}
                        readonly={readonly}
                    />
                    <FormItem label={t('intakePolicy.field.examples')} description={t('intakePolicy.help.examples')}>
                        <TagsInput
                            options={policy.identification?.examples ?? []}
                            value={policy.identification?.examples ?? []}
                            onChange={(value) =>
                                setValue(['identification', 'examples'], value.length ? value : undefined)
                            }
                            onOptionsChange={(value) =>
                                setValue(['identification', 'examples'], value.length ? value : undefined)
                            }
                            creatable
                            disabled={readonly}
                            placeholder={t('intakePolicy.placeholder.objectId')}
                        />
                    </FormItem>
                </FormSection>

                <FormSection
                    title={t('intakePolicy.section.locate')}
                    description={t('intakePolicy.help.section.locate')}
                    last
                >
                    <TextAreaField
                        label={t('intakePolicy.field.locateInstructions')}
                        description={t('intakePolicy.help.locateInstructions')}
                        value={policy.locate?.instructions}
                        onChange={(value) =>
                            setValue(['locate'], value ? { ...policy.locate, instructions: value } : undefined)
                        }
                        readonly={readonly}
                    />
                    <div className="grid gap-4 md:grid-cols-2">
                        <SelectField
                            label={t('intakePolicy.field.contactSheetDetail')}
                            description={t('intakePolicy.help.contactSheetDetail')}
                            value={policy.locate?.detail}
                            options={[
                                { value: 8, label: t('intakePolicy.option.pagesPerSheet', { count: 8 }) },
                                { value: 16, label: t('intakePolicy.option.pagesPerSheet', { count: 16 }) },
                            ]}
                            onChange={(value) => setValue(['locate', 'detail'], value)}
                            readonly={readonly || !policy.locate}
                        />
                        <NumberField
                            label={t('intakePolicy.field.locateMinPages')}
                            description={t('intakePolicy.help.locateMinPages')}
                            value={policy.locate?.min_pages}
                            min={0}
                            onChange={(value) => setValue(['locate', 'min_pages'], value)}
                            readonly={readonly || !policy.locate}
                        />
                    </div>
                </FormSection>
            </FormSurface>
        );
    }

    if (section === 'conversion') {
        return (
            <FormSurface>
                <FormSection
                    title={t('intakePolicy.section.conversion')}
                    description={t('intakePolicy.help.section.conversion')}
                >
                    <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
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
                            options={options(t, ['auto', 'basic', 'llm', 'custom'])}
                            onChange={(value) => setValue(['text_conversion', 'method'], value)}
                            readonly={readonly}
                        />
                        <SelectField
                            label={t('intakePolicy.field.outputFormat')}
                            value={policy.text_conversion?.output_format}
                            options={options(t, ['markdown', 'text'])}
                            onChange={(value) => setValue(['text_conversion', 'output_format'], value)}
                            readonly={readonly}
                        />
                        <SelectField
                            label={t('intakePolicy.field.pageScope')}
                            description={t('intakePolicy.help.pageScope')}
                            value={policy.text_conversion?.scope}
                            options={options(t, ['all', 'located'])}
                            onChange={(value) => setValue(['text_conversion', 'scope'], value)}
                            readonly={readonly}
                        />
                        <NumberField
                            label={t('intakePolicy.field.renderDpi')}
                            description={t('intakePolicy.help.renderDpi')}
                            value={policy.text_conversion?.render_dpi}
                            min={72}
                            onChange={(value) => setValue(['text_conversion', 'render_dpi'], value)}
                            readonly={readonly}
                        />
                    </div>
                    <TextAreaField
                        label={t('intakePolicy.field.instructions')}
                        value={policy.text_conversion?.instructions}
                        onChange={(value) => setValue(['text_conversion', 'instructions'], value)}
                        readonly={readonly}
                    />
                </FormSection>

                <FormSection
                    title={t('intakePolicy.section.conversionModel')}
                    description={t('intakePolicy.help.section.conversionModel')}
                >
                    <ModelConfigFields
                        profileOptions={profileOptions}
                        title={t('intakePolicy.field.model')}
                        config={policy.text_conversion?.config}
                        onChange={(value) => setValue(['text_conversion', 'config'], value)}
                        readonly={readonly}
                    />
                </FormSection>

                {policy.text_conversion?.method === 'custom' && (
                    <FormSection
                        title={t('intakePolicy.section.customConversion')}
                        description={t('intakePolicy.help.section.customConversion')}
                    >
                        <div className="grid gap-4 md:grid-cols-2">
                            <InteractionField
                                title={t('intakePolicy.section.customConversion')}
                                choices={interactionOptions}
                                value={policy.text_conversion.custom?.interaction}
                                onChange={(value) => setValue(['text_conversion', 'custom', 'interaction'], value)}
                                readonly={readonly}
                            />
                            <InputField
                                label={t('intakePolicy.field.agent')}
                                value={policy.text_conversion.custom?.agent}
                                onChange={(value) => setValue(['text_conversion', 'custom', 'agent'], value)}
                                readonly={readonly}
                            />
                        </div>
                    </FormSection>
                )}

                <FormSection
                    title={t('intakePolicy.section.pageRanges')}
                    description={t('intakePolicy.help.section.pageRanges')}
                    last
                >
                    <PageRangesField
                        value={policy.text_conversion?.page_ranges}
                        onChange={(value) => setValue(['text_conversion', 'page_ranges'], value)}
                        readonly={readonly}
                    />
                </FormSection>
            </FormSurface>
        );
    }

    if (section === 'extraction') {
        return (
            <FormSurface>
                <FormSection
                    title={t('intakePolicy.section.extraction')}
                    description={t('intakePolicy.help.section.extraction')}
                >
                    <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
                        <TriStateField
                            label={t('intakePolicy.field.enabled')}
                            value={policy.extraction?.enabled}
                            onChange={(value) => setValue(['extraction', 'enabled'], value)}
                            readonly={readonly}
                        />
                        <SelectField
                            label={t('intakePolicy.field.source')}
                            description={t('intakePolicy.help.extractionSource')}
                            value={policy.extraction?.source}
                            options={options(t, ['auto', 'text', 'vision', 'mixed'])}
                            onChange={(value) => setValue(['extraction', 'source'], value)}
                            readonly={readonly}
                        />
                        <SelectField
                            label={t('intakePolicy.field.pageScope')}
                            description={t('intakePolicy.help.pageScope')}
                            value={policy.extraction?.scope}
                            options={options(t, ['all', 'located'])}
                            onChange={(value) => setValue(['extraction', 'scope'], value)}
                            readonly={readonly}
                        />
                        <NumberField
                            label={t('intakePolicy.field.maxPages')}
                            description={t('intakePolicy.help.extractionMaxPages')}
                            value={policy.extraction?.max_pages}
                            min={1}
                            onChange={(value) => setValue(['extraction', 'max_pages'], value)}
                            readonly={readonly}
                        />
                    </div>
                    <InteractionField
                        title={t('intakePolicy.tab.extraction')}
                        choices={interactionOptions}
                        description={t('intakePolicy.help.extractionInteraction')}
                        value={policy.extraction?.interaction}
                        onChange={(value) => setValue(['extraction', 'interaction'], value)}
                        readonly={readonly}
                    />
                    <TextAreaField
                        label={t('intakePolicy.field.instructions')}
                        value={policy.extraction?.instructions}
                        onChange={(value) => setValue(['extraction', 'instructions'], value)}
                        readonly={readonly}
                    />
                    <PageRangesField
                        value={policy.extraction?.page_ranges}
                        onChange={(value) => setValue(['extraction', 'page_ranges'], value)}
                        readonly={readonly}
                    />
                </FormSection>

                <FormSection
                    title={t('intakePolicy.section.extractionModel')}
                    description={t('intakePolicy.help.section.extractionModel')}
                >
                    <ModelConfigFields
                        profileOptions={profileOptions}
                        title={t('intakePolicy.field.model')}
                        config={policy.extraction?.config}
                        onChange={(value) => setValue(['extraction', 'config'], value)}
                        readonly={readonly}
                    />
                </FormSection>

                <FormSection
                    title={t('intakePolicy.section.visionBudget')}
                    description={t('intakePolicy.help.section.visionBudget')}
                    // `last` only because Verification below is hidden; drop it when that is restored.
                    last
                >
                    <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
                        <SelectField
                            label={t('intakePolicy.field.defaultDetail')}
                            description={t('intakePolicy.help.visionDetail')}
                            value={policy.extraction?.vision?.default_detail}
                            options={options(t, ['low', 'standard', 'high'])}
                            onChange={(value) => setValue(['extraction', 'vision', 'default_detail'], value)}
                            readonly={readonly}
                        />
                        <VisionDetailsField
                            description={t('intakePolicy.help.visionDetail')}
                            value={policy.extraction?.vision?.allowed_details}
                            onChange={(value) => setValue(['extraction', 'vision', 'allowed_details'], value)}
                            readonly={readonly}
                        />
                        <NumberField
                            label={t('intakePolicy.field.maxImageTokens')}
                            description={t('intakePolicy.help.maxImageTokens')}
                            value={policy.extraction?.vision?.max_image_tokens}
                            min={1}
                            onChange={(value) => setValue(['extraction', 'vision', 'max_image_tokens'], value)}
                            readonly={readonly}
                        />
                        <NumberField
                            label={t('intakePolicy.field.maxPayloadMb')}
                            description={t('intakePolicy.help.maxPayloadMb')}
                            value={policy.extraction?.vision?.max_payload_mb}
                            min={1}
                            onChange={(value) => setValue(['extraction', 'vision', 'max_payload_mb'], value)}
                            readonly={readonly}
                        />
                        <NumberField
                            label={t('intakePolicy.field.maxPagesPerCall')}
                            value={policy.extraction?.vision?.max_pages_per_call}
                            min={1}
                            onChange={(value) => setValue(['extraction', 'vision', 'max_pages_per_call'], value)}
                            readonly={readonly}
                        />
                    </div>
                </FormSection>

                {/* Verification is hidden until the feature is wired up. The policy schema, the
                    API contract and this form all still carry it; nothing here consumes the values
                    at processing time yet. Uncomment as-is to bring the section back, and remove
                    the `last` prop added to the Vision evidence budget section above.

                <FormSection title={t('intakePolicy.section.verification')} last>
                    <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
                        <TriStateField
                            label={t('intakePolicy.field.enabled')}
                            value={policy.extraction?.verification?.enabled}
                            onChange={(value) => setValue(['extraction', 'verification', 'enabled'], value)}
                            readonly={readonly}
                        />
                        <InputField
                            label={t('intakePolicy.field.model')}
                            value={policy.extraction?.verification?.model}
                            onChange={(value) => setValue(['extraction', 'verification', 'model'], value)}
                            readonly={readonly}
                        />
                        <InputField
                            label={t('intakePolicy.field.environment')}
                            value={policy.extraction?.verification?.environment}
                            onChange={(value) => setValue(['extraction', 'verification', 'environment'], value)}
                            readonly={readonly}
                        />
                        <NumberField
                            label={t('intakePolicy.field.threshold')}
                            value={policy.extraction?.verification?.threshold}
                            min={0}
                            max={1}
                            step={0.05}
                            onChange={(value) => setValue(['extraction', 'verification', 'threshold'], value)}
                            readonly={readonly}
                        />
                        <NumberField
                            label={t('intakePolicy.field.maxRetries')}
                            value={policy.extraction?.verification?.max_retries}
                            min={0}
                            onChange={(value) => setValue(['extraction', 'verification', 'max_retries'], value)}
                            readonly={readonly}
                        />
                        <SelectField
                            label={t('intakePolicy.field.onFailure')}
                            value={policy.extraction?.verification?.on_fail}
                            options={options(t, ['flag', 'block'])}
                            onChange={(value) => setValue(['extraction', 'verification', 'on_fail'], value)}
                            readonly={readonly}
                        />
                    </div>
                    <TextAreaField
                        label={t('intakePolicy.field.materiality')}
                        value={policy.extraction?.verification?.materiality}
                        onChange={(value) => setValue(['extraction', 'verification', 'materiality'], value)}
                        readonly={readonly}
                    />
                </FormSection>
                */}
            </FormSurface>
        );
    }

    if (section === 'grounding') {
        const grounding = policy.extraction?.grounding;
        const review = grounding?.review;
        return (
            <FormSurface>
                <FormSection
                    title={t('intakePolicy.section.grounding')}
                    description={t('intakePolicy.help.section.grounding')}
                >
                    <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
                        <TriStateField
                            label={t('intakePolicy.field.enabled')}
                            value={grounding?.enabled}
                            onChange={(value) => setValue(['extraction', 'grounding', 'enabled'], value)}
                            readonly={readonly}
                        />
                        <NumberField
                            label={t('intakePolicy.field.maxPages')}
                            value={grounding?.max_pages}
                            min={1}
                            onChange={(value) => setValue(['extraction', 'grounding', 'max_pages'], value)}
                            readonly={readonly}
                        />
                        <NumberField
                            label={t('intakePolicy.field.windowPages')}
                            description={t('intakePolicy.help.windowPages')}
                            value={grounding?.window_pages}
                            min={1}
                            onChange={(value) => setValue(['extraction', 'grounding', 'window_pages'], value)}
                            readonly={readonly}
                        />
                        <InteractionField
                            title={t('intakePolicy.tab.grounding')}
                            choices={interactionOptions}
                            value={grounding?.interaction}
                            onChange={(value) => setValue(['extraction', 'grounding', 'interaction'], value)}
                            readonly={readonly}
                        />
                    </div>
                    <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
                        <TriStateField
                            label={t('intakePolicy.field.useVision')}
                            description={t('intakePolicy.help.useVision')}
                            value={grounding?.use_vision}
                            onChange={(value) => setValue(['extraction', 'grounding', 'use_vision'], value)}
                            readonly={readonly}
                        />
                        <TriStateField
                            label={t('intakePolicy.field.forceOcr')}
                            description={t('intakePolicy.help.forceOcr')}
                            value={grounding?.force_ocr}
                            onChange={(value) => setValue(['extraction', 'grounding', 'force_ocr'], value)}
                            readonly={readonly}
                        />
                        <TriStateField
                            label={t('intakePolicy.field.refreshOcr')}
                            description={t('intakePolicy.help.refreshOcr')}
                            value={grounding?.refresh_ocr}
                            onChange={(value) => setValue(['extraction', 'grounding', 'refresh_ocr'], value)}
                            readonly={readonly}
                        />
                        <TriStateField
                            label={t('intakePolicy.field.omitBlockBoxes')}
                            description={t('intakePolicy.help.omitBlockBoxes')}
                            value={grounding?.omit_block_boxes}
                            onChange={(value) => setValue(['extraction', 'grounding', 'omit_block_boxes'], value)}
                            readonly={readonly}
                        />
                        <TriStateField
                            label={t('intakePolicy.field.updateProperties')}
                            description={t('intakePolicy.help.updateProperties')}
                            value={grounding?.update_properties}
                            onChange={(value) => setValue(['extraction', 'grounding', 'update_properties'], value)}
                            readonly={readonly}
                        />
                    </div>
                </FormSection>

                <FormSection
                    title={t('intakePolicy.section.models')}
                    description={t('intakePolicy.help.section.models')}
                >
                    <ModelConfigFields
                        profileOptions={profileOptions}
                        title={t('intakePolicy.field.primaryModel')}
                        config={grounding?.config}
                        onChange={(value) => setValue(['extraction', 'grounding', 'config'], value)}
                        readonly={readonly}
                    />
                    <ModelConfigFields
                        profileOptions={profileOptions}
                        title={t('intakePolicy.field.hardModel')}
                        config={grounding?.hard_config}
                        onChange={(value) => setValue(['extraction', 'grounding', 'hard_config'], value)}
                        readonly={readonly}
                    />
                    <div className="grid gap-4 md:grid-cols-2">
                        <NumberField
                            label={t('intakePolicy.field.hardnessThreshold')}
                            description={t('intakePolicy.help.hardnessThreshold')}
                            value={grounding?.hardness_threshold}
                            min={0}
                            max={1}
                            step={0.05}
                            onChange={(value) => setValue(['extraction', 'grounding', 'hardness_threshold'], value)}
                            readonly={readonly}
                        />
                        <NumberField
                            label={t('intakePolicy.field.minCitationDensity')}
                            description={t('intakePolicy.help.minCitationDensity')}
                            value={grounding?.min_citation_density}
                            min={0}
                            max={1}
                            step={0.05}
                            onChange={(value) => setValue(['extraction', 'grounding', 'min_citation_density'], value)}
                            readonly={readonly}
                        />
                    </div>
                </FormSection>

                <FormSection
                    title={t('intakePolicy.section.review')}
                    description={t('intakePolicy.help.section.review')}
                    last
                >
                    <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
                        <TriStateField
                            label={t('intakePolicy.field.enabled')}
                            value={review?.enabled}
                            onChange={(value) => setValue(['extraction', 'grounding', 'review', 'enabled'], value)}
                            readonly={readonly}
                        />
                        <TriStateField
                            label={t('intakePolicy.field.forceReview')}
                            description={t('intakePolicy.help.forceReview')}
                            value={review?.force}
                            onChange={(value) => setValue(['extraction', 'grounding', 'review', 'force'], value)}
                            readonly={readonly}
                        />
                        <NumberField
                            label={t('intakePolicy.field.reviewThreshold')}
                            value={review?.threshold}
                            min={0}
                            max={1}
                            step={0.05}
                            onChange={(value) => setValue(['extraction', 'grounding', 'review', 'threshold'], value)}
                            readonly={readonly}
                        />
                        <NumberField
                            label={t('intakePolicy.field.coverageThreshold')}
                            description={t('intakePolicy.help.coverageThreshold')}
                            value={review?.coverage_threshold}
                            min={0}
                            max={1}
                            step={0.05}
                            onChange={(value) =>
                                setValue(['extraction', 'grounding', 'review', 'coverage_threshold'], value)
                            }
                            readonly={readonly}
                        />
                    </div>
                    <ModelConfigFields
                        profileOptions={profileOptions}
                        title={t('intakePolicy.field.reviewModel')}
                        config={review?.config}
                        onChange={(value) => setValue(['extraction', 'grounding', 'review', 'config'], value)}
                        readonly={readonly}
                    />
                </FormSection>
            </FormSurface>
        );
    }

    if (section === 'memory') {
        return (
            <FormSurface>
                <FormSection
                    title={t('intakePolicy.section.memory')}
                    description={t('intakePolicy.help.section.memory')}
                >
                    <TriStateField
                        label={t('intakePolicy.field.linkEntities')}
                        value={policy.memory?.link_entities}
                        onChange={(value) => setValue(['memory', 'link_entities'], value)}
                        readonly={readonly}
                    />
                    <p className="text-sm text-muted">{t('intakePolicy.help.entityBindings')}</p>
                    <TriStateField
                        label={t('intakePolicy.field.discoverRelationships')}
                        value={policy.memory?.discover_relationships ?? policy.memory?.enabled}
                        onChange={(value) =>
                            onChange(
                                updateIntakePolicy(
                                    updateIntakePolicy(policy, ['memory', 'enabled'], undefined),
                                    ['memory', 'discover_relationships'],
                                    value,
                                ),
                            )
                        }
                        readonly={readonly}
                    />
                    <ModelConfigFields
                        profileOptions={profileOptions}
                        title={t('intakePolicy.field.model')}
                        config={policy.memory?.config}
                        onChange={(value) => setValue(['memory', 'config'], value)}
                        readonly={readonly}
                    />
                    <div className="grid gap-4 md:grid-cols-2">
                        <InputField
                            label={t('intakePolicy.field.memoryScope')}
                            description={t('intakePolicy.help.memoryScope')}
                            value={policy.memory?.scope}
                            onChange={(value) => setValue(['memory', 'scope'], value)}
                            readonly={readonly}
                        />
                        <NumberField
                            label={t('intakePolicy.field.maxEntities')}
                            value={policy.memory?.max_entities}
                            min={1}
                            max={100}
                            onChange={(value) => setValue(['memory', 'max_entities'], value)}
                            readonly={readonly}
                        />
                        <NumberField
                            label={t('intakePolicy.field.maxRelationships')}
                            value={policy.memory?.max_relationships}
                            min={1}
                            max={100}
                            onChange={(value) => setValue(['memory', 'max_relationships'], value)}
                            readonly={readonly}
                        />
                        <NumberField
                            label={t('intakePolicy.field.maxMemoryTextChars')}
                            value={policy.memory?.max_text_chars}
                            min={1000}
                            max={500000}
                            onChange={(value) => setValue(['memory', 'max_text_chars'], value)}
                            readonly={readonly}
                        />
                    </div>
                </FormSection>
            </FormSurface>
        );
    }

    return (
        <FormSurface>
            <FormSection
                title={t('intakePolicy.section.rendering')}
                description={t('intakePolicy.help.section.rendering')}
            >
                <TextAreaField
                    label={t('intakePolicy.field.renderingTemplate')}
                    description={t('intakePolicy.help.renderingTemplate')}
                    value={policy.rendering_template}
                    onChange={(value) => setValue(['rendering_template'], value)}
                    readonly={readonly}
                    monospace
                    minLines={8}
                />
            </FormSection>
            <FormSection
                title={t('intakePolicy.section.embeddings')}
                description={t('intakePolicy.help.section.embeddings')}
                last
            >
                <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
                    <TriStateField
                        label={t('intakePolicy.field.textEmbedding')}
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
                        label={t('intakePolicy.field.propertiesEmbedding')}
                        value={policy.embeddings?.properties}
                        onChange={(value) => setValue(['embeddings', 'properties'], value)}
                        readonly={readonly}
                    />
                    <TriStateField
                        label={t('intakePolicy.field.generateToc')}
                        value={policy.generate_toc}
                        onChange={(value) => setValue(['generate_toc'], value)}
                        readonly={readonly}
                    />
                </div>
            </FormSection>
        </FormSurface>
    );
}

function FormSurface({ children }: { children: ReactNode }) {
    return <div className="w-full px-1 py-4">{children}</div>;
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
            <div className="mb-4 flex items-center gap-2">
                <h3 className="text-sm font-semibold">{title}</h3>
                <InfoTip description={description} />
            </div>
            <div className="space-y-4">{children}</div>
        </section>
    );
}

function InputField({
    label,
    value,
    onChange,
    readonly,
    description,
}: {
    label: string;
    value?: string;
    onChange: (value: string | undefined) => void;
    readonly: boolean;
    description?: string;
}) {
    return (
        <FormItem label={label} description={description}>
            <Input value={value ?? ''} onChange={(value) => onChange(value || undefined)} disabled={readonly} />
        </FormItem>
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

function VisionDetailsField({
    description,
    value,
    onChange,
    readonly,
}: {
    description?: string;
    value?: IntakeVisionDetail[];
    onChange: (value: IntakeVisionDetail[] | undefined) => void;
    readonly: boolean;
}) {
    const { t } = useUITranslation();
    const choices = options(t, ['low', 'standard', 'high'] as const);
    return (
        <FormItem label={t('intakePolicy.field.allowedDetails')} description={description}>
            <SelectBox<SelectOption<IntakeVisionDetail>>
                multiple
                options={choices}
                value={choices.filter((option) => value?.includes(option.value))}
                by="value"
                optionLabel={(option) => option.label}
                onChange={(selected) => onChange(selected.length ? selected.map((option) => option.value) : undefined)}
                disabled={readonly}
            />
        </FormItem>
    );
}

function PageRangesField({
    value,
    onChange,
    readonly,
}: {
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
        <FormItem label={t('intakePolicy.field.pageRanges')} description={t('intakePolicy.help.pageRanges')}>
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

function ModelConfigFields({
    title,
    hideTitle = false,
    config,
    onChange,
    readonly,
    profileOptions,
}: {
    title: string;
    hideTitle?: boolean;
    config?: InteractionExecutionConfiguration;
    onChange: (value: InteractionExecutionConfiguration | undefined) => void;
    readonly: boolean;
    profileOptions: IntakeProfileChoices;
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

    return (
        <div>
            {!hideTitle && <div className="mb-2 text-xs font-medium text-muted">{title}</div>}
            <FormItem
                className="w-full md:max-w-sm"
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
                        onChange(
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
            {adHoc && (
                <div className="mt-4 grid gap-4 md:grid-cols-2">
                    <FormItem label={t('intakePolicy.field.environment')}>
                        <SelectEnvironment
                            selectedEnvId={config?.environment}
                            onChange={(environment) => onChange(updateExecutionEnvironment(config, environment?.id))}
                            isClearable
                            disabled={readonly || !adHoc}
                        />
                    </FormItem>
                    <FormItem label={t('intakePolicy.field.model')}>
                        <SelectModel
                            envId={config?.environment}
                            selectedModelId={config?.model}
                            onChange={(model) => onChange(updateExecutionModel(config, model?.id))}
                            isClearable
                            disabled={readonly || !adHoc || !config?.environment}
                        />
                    </FormItem>
                </div>
            )}
            {adHoc && config?.environment && config?.model && (
                <IntakeModelOptions config={config} onChange={onChange} readonly={readonly} />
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
            className="w-full md:max-w-sm"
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
