import {
    type ContentObjectTypeCatalogEntry,
    type ContentTypeIntakePolicy,
    ContentTypeIntakePolicySchema,
} from '@vertesia/common';
import {
    Badge,
    Button,
    Dropdown,
    errorMessage,
    MenuGroup,
    MenuItem,
    Panel,
    Tabs,
    TabsBar,
    TabsPanel,
    useFetch,
    useTheme,
    useToast,
} from '@vertesia/ui/core';
import { useUITranslation } from '@vertesia/ui/i18n';
import { useUserSession } from '@vertesia/ui/session';
import { type EditorApi, type Monaco, MonacoEditor } from '@vertesia/ui/widgets';
import Ajv, { type ErrorObject, type ValidateFunction } from 'ajv';
import addFormats from 'ajv-formats';
import type { TFunction } from 'i18next';
import { Braces, CheckCircle2, FileText, RotateCcw, WandSparkles } from 'lucide-react';
import { type ReactNode, useMemo, useRef, useState } from 'react';
import { type IntakeInteractionChoices, IntakePolicyForm, type IntakeProfileChoices } from './IntakePolicyForm.js';
import { loadIntakeInteractions } from './intake-policy-catalog.js';

/** A tab rendered above the policy tabs. The owner supplies its own Panel and actions. */
export interface IntakePolicyEditorTab {
    name: string;
    label: string;
    content: ReactNode;
}

interface IntakePolicyEditorProps {
    /** Content type whose intake policy is edited; omit when editing a standalone policy. */
    objectType?: ContentObjectTypeCatalogEntry;
    /** Initial policy value when no objectType is given (e.g. the project default policy). */
    value?: ContentTypeIntakePolicy;
    /** Custom persistence (e.g. save to project configuration). Returns the saved policy.
     *  Defaults to saving the objectType's intake when objectType is provided. */
    onSave?: (policy: ContentTypeIntakePolicy) => Promise<ContentTypeIntakePolicy | undefined>;
    onIntakeUpdate?: (value: ContentTypeIntakePolicy | undefined) => void;
    /** Extra tabs shown above the policy tab, each owning its panel and actions. */
    leadingTabs?: IntakePolicyEditorTab[];
    /** Custom label for the policy tab when leadingTabs are shown (defaults to "Policy"). */
    policyTabLabel?: string;
    readonly?: boolean;
}

type IntakeExampleKey =
    | 'minimal'
    | 'extraction_only'
    | 'grounded'
    | 'visual_first'
    | 'structured_spreadsheet'
    | 'media_no_transcript'
    | 'full_reference';

interface IntakeExample {
    key: IntakeExampleKey;
    value: ContentTypeIntakePolicy;
}

const INTAKE_EXAMPLES: IntakeExample[] = [
    {
        key: 'minimal',
        value: {
            identification: {
                guidance: 'Documents that match this content type.',
                distinguish_from: 'Do not select this type for unrelated documents.',
            },
        },
    },
    {
        key: 'grounded',
        value: {
            opton: {
                tier: 'auto',
            },
            extraction: {
                enabled: true,
                grounding: {
                    enabled: true,
                    confidence_threshold: 0.8,
                },
            },
            default_view: 'pdf',
        },
    },
    {
        key: 'extraction_only',
        value: {
            opton: {
                tier: 'standard',
            },
            text_conversion: {
                enabled: false,
            },
            extraction: {
                enabled: true,
                instructions:
                    'Extract required fields only. Ignore cover pages, appendices, legal boilerplate, and marketing content.',
                grounding: {
                    enabled: true,
                    confidence_threshold: 0.8,
                },
            },
            rendering_template: '# {{properties.title}}\n\n{{properties.summary}}',
            embeddings: {
                text: true,
            },
            default_view: 'pdf',
        },
    },
    {
        key: 'visual_first',
        value: {
            opton: {
                tier: 'plus',
            },
            identification: {
                guidance: 'Presentation decks or visual reports with slides, charts, diagrams, tables, or callouts.',
            },
            text_conversion: {
                enabled: true,
                method: 'auto',
            },
            extraction: {
                enabled: true,
                instructions:
                    'Use visual evidence when layout, charts, diagrams, or slide structure contain material information.',
                grounding: {
                    enabled: true,
                    confidence_threshold: 0.8,
                },
            },
            default_view: 'pdf',
        },
    },
    {
        key: 'structured_spreadsheet',
        value: {
            text_conversion: {
                enabled: true,
                method: 'basic',
                instructions: 'Preserve sheet names, headers, row labels, totals, and period columns.',
            },
            extraction: {
                enabled: true,
                instructions: 'Extract values from worksheet text. Do not infer values from charts.',
            },
            default_view: 'properties',
        },
    },
    {
        key: 'media_no_transcript',
        value: {
            text_conversion: {
                enabled: false,
            },
            extraction: {
                enabled: true,
                instructions: 'Analyze available metadata and source evidence without creating a transcript.',
            },
            default_view: 'properties',
        },
    },
    {
        key: 'full_reference',
        value: {
            mode: 'programmatic',
            opton: {
                tier: 'auto',
                sovereign: false,
            },
            identification: {
                guidance:
                    'Supplier invoices: billing documents with an invoice number, line items, ' +
                    'amounts due, tax breakdown, and payment terms.',
                distinguish_from:
                    'Quotes and estimates are offers, not payment requests. Credit notes carry ' +
                    'negative amounts. Receipts confirm a payment already made.',
            },
            text_conversion: {
                enabled: true,
                method: 'auto',
                instructions: 'Keep the commercial terms and totals. Drop boilerplate and legal footers.',
            },
            extraction: {
                enabled: true,
                instructions:
                    'Extract totals from the summary block, not from line items. ' +
                    'Amounts include currency. Dates use ISO 8601.',
                grounding: {
                    enabled: true,
                    confidence_threshold: 0.8,
                    update_properties: true,
                },
            },
            rendering_template:
                '# Invoice {{properties.invoice_number}}\n\n' +
                '- Vendor: {{properties.vendor_name}}\n' +
                '- Total: {{properties.currency}} {{properties.total_amount}}\n' +
                '- Due: {{properties.due_date}}',
            embeddings: {
                text: true,
                image: false,
            },
            generate_toc: false,
            default_view: 'pdf',
        },
    },
];

const EMPTY_POLICY: ContentTypeIntakePolicy = {};

export function IntakePolicyEditor({
    objectType,
    value,
    onSave: onSaveProp,
    onIntakeUpdate,
    leadingTabs,
    policyTabLabel,
    readonly = false,
}: IntakePolicyEditorProps) {
    const { store, client, project } = useUserSession();
    const {
        data: profiles,
        isLoading: loadingProfiles,
        error: profileError,
    } = useFetch(
        async () => ({
            projectId: project?.id,
            items: await client.inferenceProfiles.list(),
        }),
        [client, project?.id],
    );
    const profileOptions: IntakeProfileChoices = {
        items: profiles?.projectId === project?.id ? (profiles?.items ?? []) : [],
        loading: loadingProfiles,
        error: !!profileError,
    };
    const {
        data: catalog,
        isLoading: loadingInteractions,
        error: interactionError,
    } = useFetch(
        async () => ({
            projectId: project?.id,
            ...(await loadIntakeInteractions(client.interactions.catalog)),
        }),
        [client, project?.id],
    );
    const interactionOptions: IntakeInteractionChoices = {
        items: catalog?.projectId === project?.id ? (catalog?.items ?? []) : [],
        loading: loadingInteractions,
        error: !!interactionError || (catalog?.projectId === project?.id && !!catalog?.failed),
    };
    const { t } = useUITranslation();
    const toast = useToast();
    const { theme } = useTheme();
    const editorRef = useRef<EditorApi | undefined>(undefined);
    const validatePolicy = useMemo(() => createPolicyValidator(), []);

    const [isUpdating, setUpdating] = useState(false);
    const initialPolicy = objectType?.intake ?? value;
    const [editorValue, setEditorValue] = useState(() => stringifyPolicy(initialPolicy));
    const [savedValue, setSavedValue] = useState(() => stringifyPolicy(initialPolicy));
    const [validationMessage, setValidationMessage] = useState<string | undefined>(undefined);
    // Open on the first leading tab when a consumer supplies one (settings opens on Overview/General);
    // otherwise render the single policy view directly with no sidebar.
    const [activeTab, setActiveTab] = useState<string>(leadingTabs?.[0]?.name ?? 'policy');
    const [viewMode, setViewMode] = useState<'form' | 'json'>('form');

    const isDirty = editorValue !== savedValue;
    const currentPolicy = useMemo(() => {
        const result = parseAndValidatePolicy(editorValue, validatePolicy);
        return result.ok ? result.policy : undefined;
    }, [editorValue, validatePolicy]);
    const summaryPolicy = currentPolicy ?? initialPolicy ?? EMPTY_POLICY;

    const beforeMount = (monaco: Monaco) => {
        const namespace = monaco as unknown as {
            languages?: { json?: { jsonDefaults?: { setDiagnosticsOptions(options: unknown): void } } };
            json?: { jsonDefaults?: { setDiagnosticsOptions(options: unknown): void } };
        };
        const jsonDefaults = namespace.languages?.json?.jsonDefaults ?? namespace.json?.jsonDefaults;
        // ContentTypeIntakePolicySchema (from @vertesia/common) drives autocomplete,
        // hover docs, and validation. Clone so Monaco cannot mutate the shared export.
        const schema = structuredClone(ContentTypeIntakePolicySchema) as typeof ContentTypeIntakePolicySchema;
        jsonDefaults?.setDiagnosticsOptions({
            validate: true,
            allowComments: false,
            schemas: [
                {
                    uri: 'vertesia://schemas/content-type-intake-policy.json',
                    fileMatch: ['*'],
                    schema,
                },
            ],
        });
    };

    const validateCurrentEditorValue = () => {
        const value = viewMode === 'json' ? (editorRef.current?.getValue() ?? editorValue) : editorValue;
        const result = parseAndValidatePolicy(value, validatePolicy);
        if (!result.ok) {
            setValidationMessage(result.message);
            return undefined;
        }
        setValidationMessage(undefined);
        return result.policy;
    };

    const onSave = () => {
        const policy = validateCurrentEditorValue();
        if (!policy) {
            return;
        }

        const persist =
            onSaveProp ??
            (objectType
                ? (next: ContentTypeIntakePolicy) =>
                      store.types
                          .update(objectType.id, {
                              intake: next,
                              ...(objectType.edit_revision === undefined
                                  ? {}
                                  : { expected_edit_revision: objectType.edit_revision }),
                          })
                          .then((response) => {
                              objectType.edit_revision = response.edit_revision;
                              return response.intake;
                          })
                : undefined);
        if (!persist) {
            return;
        }

        setUpdating(true);
        persist(policy)
            .then((saved) => {
                const nextValue = stringifyPolicy(saved ?? policy);
                setEditorValue(nextValue);
                setSavedValue(nextValue);
                onIntakeUpdate?.(saved ?? policy);
                toast({
                    status: 'success',
                    title: t('intakePolicy.toast.updated'),
                    description: t('intakePolicy.toast.saved'),
                    duration: 2000,
                });
            })
            .catch((err: unknown) => {
                toast({
                    status: 'error',
                    title: t('intakePolicy.toast.updateFailed'),
                    description: errorMessage(err),
                    duration: 5000,
                });
            })
            .finally(() => {
                setUpdating(false);
            });
    };

    const onValidate = () => {
        const value = viewMode === 'json' ? (editorRef.current?.getValue() ?? editorValue) : editorValue;
        const result = parseAndValidatePolicy(value, validatePolicy);
        setValidationMessage(result.ok ? undefined : result.message);
        toast({
            status: result.ok ? 'success' : 'error',
            title: result.ok ? t('intakePolicy.toast.valid') : t('intakePolicy.toast.invalid'),
            description: result.ok ? t('intakePolicy.toast.schemaValid') : result.message,
            duration: 3000,
        });
    };

    const onRevert = () => {
        setEditorValue(savedValue);
        editorRef.current?.setValue(savedValue);
        setValidationMessage(undefined);
    };

    const onFormat = () => {
        const policy = validateCurrentEditorValue();
        if (!policy) {
            return;
        }
        const value = stringifyPolicy(policy);
        setEditorValue(value);
        editorRef.current?.setValue(value);
    };

    const insertExample = (example: IntakeExample) => {
        const value = stringifyPolicy(example.value);
        setEditorValue(value);
        editorRef.current?.setValue(value);
        setValidationMessage(undefined);
        setViewMode('form');
    };

    const onFormChange = (policy: ContentTypeIntakePolicy) => {
        setEditorValue(stringifyPolicy(policy));
        setValidationMessage(undefined);
    };

    const switchViewMode = (nextMode: 'form' | 'json') => {
        if (nextMode === 'form' && !currentPolicy) {
            setValidationMessage(t('intakePolicy.error.fixJsonBeforeForm'));
            return;
        }
        setViewMode(nextMode);
    };

    const title = (
        <div className="flex items-center gap-2">
            <div>{policyTabLabel ?? t('intakePolicy.title')}</div>
            {isDirty && <Badge variant="attention">{t('intakePolicy.status.unsaved')}</Badge>}
        </div>
    );

    const viewToggle = (
        <div className="inline-flex rounded-sm border bg-mixer-muted/20 p-0.5">
            <Button
                type="button"
                variant={viewMode === 'form' ? 'secondary' : 'ghost'}
                size="xs"
                aria-pressed={viewMode === 'form'}
                onClick={() => switchViewMode('form')}
            >
                {t('intakePolicy.view.form')}
            </Button>
            <Button
                type="button"
                variant={viewMode === 'json' ? 'secondary' : 'ghost'}
                size="xs"
                aria-pressed={viewMode === 'json'}
                onClick={() => switchViewMode('json')}
            >
                {t('intakePolicy.tab.json')}
            </Button>
        </div>
    );

    const action = (
        <>
            {viewToggle}
            {!readonly && (
                <>
                    <Dropdown
                        align="right"
                        trigger={
                            <Button variant="outline" size="md">
                                <WandSparkles className="size-4" />
                                {t('intakePolicy.action.examples')}
                            </Button>
                        }
                    >
                        <MenuGroup label={t('intakePolicy.action.insertExample')}>
                            {INTAKE_EXAMPLES.map((example) => (
                                <MenuItem key={example.key} onClick={() => insertExample(example)}>
                                    <FileText className="size-4" />
                                    <div className="flex flex-col">
                                        <span>{t(`intakePolicy.example.${example.key}.label`)}</span>
                                        <span className="text-xs text-muted">
                                            {t(`intakePolicy.example.${example.key}.description`)}
                                        </span>
                                    </div>
                                </MenuItem>
                            ))}
                        </MenuGroup>
                    </Dropdown>
                    {viewMode === 'json' && (
                        <>
                            <Button variant="outline" size="md" onClick={onFormat}>
                                <Braces className="size-4" />
                                {t('intakePolicy.action.format')}
                            </Button>
                            <Button variant="outline" size="md" onClick={onValidate}>
                                <CheckCircle2 className="size-4" />
                                {t('intakePolicy.action.validate')}
                            </Button>
                        </>
                    )}
                    <Button variant="outline" size="md" onClick={onRevert} disabled={!isDirty}>
                        <RotateCcw className="size-4" />
                        {t('intakePolicy.action.revert')}
                    </Button>
                    <Button isLoading={isUpdating} size="md" onClick={onSave} disabled={!isDirty}>
                        {t('intakePolicy.action.save')}
                    </Button>
                </>
            )}
        </>
    );

    const policyPanel = (
        <Panel title={title} className="bg-background! h-full overflow-hidden" action={action}>
            <div
                className={`flex min-h-0 flex-1 flex-col gap-3 ${viewMode === 'json' ? 'overflow-hidden' : 'overflow-auto'}`}
            >
                <IntakeSummary policy={summaryPolicy} />
                {validationMessage && (
                    <div className="rounded-sm border border-destructive bg-mixer-destructive/10 px-3 py-2 text-sm whitespace-pre-line text-destructive">
                        {validationMessage}
                    </div>
                )}
                {viewMode === 'form' ? (
                    <IntakePolicyForm
                        policy={currentPolicy ?? EMPTY_POLICY}
                        onChange={onFormChange}
                        readonly={readonly}
                        showIdentification={!!objectType}
                        profileOptions={profileOptions}
                        interactionOptions={interactionOptions}
                    />
                ) : (
                    <div className="@container flex min-h-0 flex-1 gap-4">
                        {/* Absolute child gives Monaco's height="100%" a definite box to fill. */}
                        <div className="relative min-w-0 flex-1 overflow-hidden rounded-sm border">
                            <div className="absolute inset-0">
                                <MonacoEditor
                                    value={editorValue}
                                    language="json"
                                    editorRef={editorRef}
                                    beforeMount={beforeMount}
                                    onChange={(update) => {
                                        setEditorValue(update.state.doc.toString());
                                        setValidationMessage(undefined);
                                    }}
                                    theme={theme === 'dark' ? 'vs-dark' : 'vs'}
                                    options={{
                                        readOnly: readonly,
                                        minimap: { enabled: false },
                                        scrollBeyondLastLine: false,
                                        wordWrap: 'on',
                                        lineNumbers: 'on',
                                        automaticLayout: true,
                                        formatOnPaste: true,
                                        formatOnType: true,
                                        tabSize: 2,
                                    }}
                                />
                            </div>
                        </div>
                        <IntakeHelp />
                    </div>
                )}
            </div>
        </Panel>
    );

    if (!leadingTabs?.length) {
        return <div className="flex h-full min-h-0 w-full flex-col">{policyPanel}</div>;
    }

    const tabs: IntakePolicyEditorTab[] = [
        ...leadingTabs,
        {
            name: 'policy',
            label: policyTabLabel ?? t('intakePolicy.tab.policy'),
            content: policyPanel,
        },
    ];

    return (
        <div className="flex h-full min-h-0 w-full flex-col">
            <Tabs
                orientation="vertical"
                tabs={tabs}
                current={activeTab}
                onTabChange={setActiveTab}
                updateHash={false}
                fullHeight
                className="px-0 min-h-0 flex-1 flex-row!"
            >
                <TabsBar className="py-2 w-48 shrink-0" />
                <TabsPanel className="min-h-0 min-w-0 flex-1 overflow-auto pb-0!" />
            </Tabs>
        </div>
    );
}

function IntakeSummary({ policy }: { policy: ContentTypeIntakePolicy }) {
    const { t } = useUITranslation();
    const grounding = policy.extraction?.grounding;
    const optonLabel = policy.opton?.tier
        ? `${optionLabel(t, policy.opton.tier)}${policy.opton.sovereign ? ` (${t('intakePolicy.field.sovereign')})` : ''}`
        : policy.opton?.sovereign
          ? t('intakePolicy.field.sovereign')
          : t('intakePolicy.option.inherit');
    const groundingLabel =
        grounding?.enabled === true && grounding.confidence_threshold !== undefined
            ? `${enabledLabel(t, true)} (≥${Math.round(grounding.confidence_threshold * 100)}%)`
            : enabledLabel(t, grounding?.enabled);
    const values = [
        [t('intakePolicy.summary.opton'), optonLabel],
        [t('intakePolicy.summary.mode'), optionLabel(t, policy.mode)],
        [t('intakePolicy.summary.conversion'), enabledLabel(t, policy.text_conversion?.enabled)],
        [t('intakePolicy.summary.extraction'), enabledLabel(t, policy.extraction?.enabled)],
        [t('intakePolicy.summary.grounding'), groundingLabel],
        [t('intakePolicy.summary.defaultView'), optionLabel(t, policy.default_view)],
        [t('intakePolicy.summary.toc'), enabledLabel(t, policy.generate_toc)],
        [
            t('intakePolicy.summary.template'),
            policy.rendering_template ? t('intakePolicy.option.set') : t('intakePolicy.option.inherit'),
        ],
    ];

    return (
        <div className="flex flex-wrap gap-2">
            {values.map(([label, value]) => (
                <Badge key={label} variant="outline" className="gap-1">
                    <span className="text-muted">{label}:</span>
                    <span>{value}</span>
                </Badge>
            ))}
        </div>
    );
}

function IntakeHelp() {
    const { t } = useUITranslation();
    return (
        <aside className="hidden w-80 shrink-0 overflow-y-auto rounded-sm border bg-mixer-muted/20 p-3 text-sm @3xl:block">
            <div className="mb-3 font-semibold">{t('intakePolicy.help.title')}</div>
            <div className="space-y-3 text-muted">
                <HelpItem label="opton" text={t('intakePolicy.help.section.opton')} />
                <HelpItem label="identification" text={t('intakePolicy.help.identification')} />
                <HelpItem label="text_conversion" text={t('intakePolicy.help.textConversion')} />
                <HelpItem label="extraction.grounding" text={t('intakePolicy.help.grounding')} />
                <HelpItem label="rendering_template" text={t('intakePolicy.help.renderingTemplate')} />
                <HelpItem label="embeddings" text={t('intakePolicy.help.embeddings')} />
                <HelpItem label="default_view" text={t('intakePolicy.help.defaultView')} />
            </div>
        </aside>
    );
}

function HelpItem({ label, text }: { label: string; text: string }) {
    return (
        <div>
            <div className="font-medium text-foreground">{label}</div>
            <div>{text}</div>
        </div>
    );
}

function enabledLabel(t: TFunction, value: boolean | undefined) {
    if (value === true) return t('intakePolicy.option.enabled');
    if (value === false) return t('intakePolicy.option.disabled');
    return t('intakePolicy.option.inherit');
}

function optionLabel(t: TFunction, value: string | undefined) {
    return value ? t(`intakePolicy.option.${value}`) : t('intakePolicy.option.inherit');
}

function stringifyPolicy(policy: ContentTypeIntakePolicy | undefined) {
    return JSON.stringify(policy ?? EMPTY_POLICY, null, 2);
}

function createPolicyValidator(): ValidateFunction<ContentTypeIntakePolicy> {
    const ajv = new Ajv({
        strict: false,
        allErrors: true,
    });
    addFormats(ajv);
    // The schema is plain JSON — generated from the canonical Zod schema, and deliberately typed as
    // opaque data so the package root can export it without pulling Zod into the browser bundle. AJV
    // therefore infers `unknown`; the type argument states what compiling THIS schema validates, and
    // `store.contract.test.ts` is what keeps the claim true.
    return ajv.compile<ContentTypeIntakePolicy>(ContentTypeIntakePolicySchema);
}

function parseAndValidatePolicy(
    content: string,
    validatePolicy: ValidateFunction<ContentTypeIntakePolicy>,
): { ok: true; policy: ContentTypeIntakePolicy } | { ok: false; message: string } {
    let parsed: unknown;
    try {
        parsed = content.trim() ? JSON.parse(content) : {};
    } catch (err: unknown) {
        return { ok: false, message: `Invalid JSON: ${errorMessage(err)}` };
    }

    if (!validatePolicy(parsed)) {
        return { ok: false, message: formatAjvErrors(validatePolicy.errors) };
    }

    return { ok: true, policy: parsed as ContentTypeIntakePolicy };
}

function formatAjvErrors(errors: ErrorObject[] | null | undefined) {
    if (!errors?.length) {
        return 'The intake policy does not match the schema.';
    }
    return errors.map((err) => `${err.instancePath || '/'} ${err.message ?? 'is invalid'}`).join('\n');
}
