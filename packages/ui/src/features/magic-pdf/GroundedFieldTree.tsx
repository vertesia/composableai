import { Button, cn, Input, SelectBox, VTooltip } from '@vertesia/ui/core';
import { useUITranslation } from '@vertesia/ui/i18n';
import { computeTitleFromName } from '@vertesia/ui/widgets';
import { Check, CheckCheck, CheckCircle2, Eye, Info, Pencil, Sparkles, X } from 'lucide-react';
import {
    createContext,
    type KeyboardEvent,
    type ReactNode,
    useContext,
    useEffect,
    useId,
    useMemo,
    useRef,
    useState,
} from 'react';
import type { FieldSelection } from './GroundedDocumentPane.js';
import {
    type ConfidenceTier,
    childPointer,
    type FieldValueType,
    formatConfidencePercent,
    type GroundedFieldProvenance,
    type GroundedViewModel,
    isBlank,
    type NormalizedFieldInfo,
    parseEditedValue,
    resolveFieldValueType,
} from './grounded-extraction-model.js';

interface FieldTreeContextValue {
    model: GroundedViewModel;
    /** Schema of the document's content type, which gives the type of a field that has no value. */
    schema?: Record<string, unknown>;
    selection?: FieldSelection;
    onlyNeedsReview: boolean;
    canEdit: boolean;
    editingPointer?: string;
    isSaving: boolean;
    onSelect: (pointer: string) => void;
    onStartEdit: (pointer: string) => void;
    onCancelEdit: () => void;
    onSave: (pointer: string, value: unknown) => void;
    onAccept: (pointer: string) => void;
}

const FieldTreeContext = createContext<FieldTreeContextValue | undefined>(undefined);

function useFieldTree(): FieldTreeContextValue {
    const context = useContext(FieldTreeContext);
    if (!context) throw new Error('useFieldTree must be used inside GroundedFieldTree');
    return context;
}

/** The extracted data as a tree: objects as groups, lists of objects as tables, every value editable. */
export function GroundedFieldTree(props: FieldTreeContextValue) {
    return (
        <FieldTreeContext.Provider value={props}>
            <ObjectFields value={props.model.displayData} pointer="" />
        </FieldTreeContext.Provider>
    );
}

/**
 * Whether the "Needs review" filter shows this field: it needs a review, or something inside it does, or it is inside a
 * container that does.
 */
function useIsShown(): (pointer: string) => boolean {
    const { model, onlyNeedsReview } = useFieldTree();
    return (pointer) => {
        if (!onlyNeedsReview || model.reviewPointers.has(pointer)) return true;
        for (let end = pointer.lastIndexOf('/'); end > 0; end = pointer.lastIndexOf('/', end - 1)) {
            if (model.fields.get(pointer.slice(0, end))?.needsReview) return true;
        }
        return false;
    };
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isTable(value: unknown): value is Record<string, unknown>[] {
    return Array.isArray(value) && value.length > 0 && value.every(isRecord);
}

function ObjectFields({ value, pointer }: { value: Record<string, unknown>; pointer: string }) {
    return (
        <div className={cn('space-y-0.5', pointer && 'border-s border-border ps-3')}>
            {Object.entries(value).map(([key, child]) => (
                <Field key={key} label={propertyTitle(key)} value={child} pointer={childPointer(pointer, key)} />
            ))}
        </div>
    );
}

function Field({ label, value, pointer }: { label: string; value: unknown; pointer: string }) {
    const isShown = useIsShown();
    if (!isShown(pointer)) return null;
    if (value === null || typeof value !== 'object') {
        return <LeafRow label={label} value={value} pointer={pointer} />;
    }
    return (
        <div className="pt-1">
            <ContainerHeading label={isTable(value) ? `${label} (${value.length})` : label} pointer={pointer} />
            <ContainerFields value={value} pointer={pointer} />
        </div>
    );
}

/** The content of an object or a list, without its heading. */
function ContainerFields({ value, pointer }: { value: object; pointer: string }) {
    if (isTable(value)) return <RowsTable rows={value} pointer={pointer} />;
    if (!Array.isArray(value)) return <ObjectFields value={value as Record<string, unknown>} pointer={pointer} />;
    if (value.length === 0) return <span className="ps-1 text-xs text-muted">—</span>;
    return (
        <div className="space-y-0.5 border-s border-border ps-3">
            {value.map((item, i) => {
                const itemPointer = childPointer(pointer, i);
                return <Field key={itemPointer} label={`#${i + 1}`} value={item} pointer={itemPointer} />;
            })}
        </div>
    );
}

/** Title of a group. When the group itself needs a review, such as a list the document gives twice, it says so. */
function ContainerHeading({ label, pointer }: { label: string; pointer: string }) {
    const { model } = useFieldTree();
    const needsReview = model.fields.get(pointer)?.needsReview === true;
    return (
        <div
            data-grounded-field={pointer}
            className={cn(
                'flex items-center gap-1.5 text-sm font-semibold',
                needsReview && 'rounded bg-attention/10 px-1',
            )}
        >
            <span className="flex-1">{label}</span>
            {needsReview && <AcceptButton pointer={pointer} />}
        </div>
    );
}

function RowsTable({ rows, pointer }: { rows: Record<string, unknown>[]; pointer: string }) {
    const { t } = useUITranslation();
    const { model } = useFieldTree();
    const isShown = useIsShown();
    const needsReview = (i: number) => model.fields.get(childPointer(pointer, i))?.needsReview === true;
    const hasRowToReview = rows.some((_, i) => needsReview(i));
    const columns = useMemo(() => [...new Set(rows.flatMap((row) => Object.keys(row)))], [rows]);
    return (
        <div className="overflow-x-auto">
            <table className="w-full text-xs">
                <thead>
                    <tr className="text-start text-muted">
                        {columns.map((column) => (
                            <th key={column} scope="col" className="py-1 pe-2 text-start font-medium">
                                {propertyTitle(column)}
                            </th>
                        ))}
                        {hasRowToReview && (
                            <th scope="col">
                                <span className="sr-only">{t('grounded.acceptField')}</span>
                            </th>
                        )}
                    </tr>
                </thead>
                <tbody>
                    {rows.map((row, i) => {
                        const rowPointer = childPointer(pointer, i);
                        if (!isShown(rowPointer)) return null;
                        return (
                            <tr
                                key={rowPointer}
                                data-grounded-field={rowPointer}
                                className={cn(
                                    'border-t border-border/50 align-top',
                                    needsReview(i) && 'bg-attention/10',
                                )}
                            >
                                {columns.map((column) => (
                                    <td key={column} className="py-0.5 pe-2">
                                        <TableCell value={row[column]} pointer={childPointer(rowPointer, column)} />
                                    </td>
                                ))}
                                {hasRowToReview && (
                                    <td className="py-0.5">
                                        {needsReview(i) && <AcceptButton pointer={rowPointer} />}
                                    </td>
                                )}
                            </tr>
                        );
                    })}
                </tbody>
            </table>
        </div>
    );
}

function TableCell({ value, pointer }: { value: unknown; pointer: string }) {
    const { model } = useFieldTree();
    if (value === null || typeof value !== 'object') return <LeafRow value={value} pointer={pointer} />;
    if (!model.fields.get(pointer)?.needsReview) return <ContainerFields value={value} pointer={pointer} />;
    return (
        <div data-grounded-field={pointer} className="flex items-start gap-1 rounded bg-attention/10 px-1">
            <div className="flex-1">
                <ContainerFields value={value} pointer={pointer} />
            </div>
            <AcceptButton pointer={pointer} />
        </div>
    );
}

/** One value: what it is, how sure the extraction is of it, and the ways to correct or accept it. */
function LeafRow({ label, value, pointer }: { label?: string; value: unknown; pointer: string }) {
    const { t } = useUITranslation();
    const { model, selection, canEdit, editingPointer, isSaving, onSelect, onStartEdit } = useFieldTree();
    const info = model.fields.get(pointer);
    const evidenceCount = info?.evidence.length ?? 0;
    const isSelected = selection?.pointer === pointer;
    const isEditing = editingPointer === pointer;
    // In a table the column header names the field.
    const compact = label === undefined;
    const labelText = label !== undefined && <span className="min-w-28 shrink-0 font-semibold">{label}:</span>;

    if (isEditing) {
        return (
            <div
                data-grounded-field={pointer}
                className="flex w-full items-start gap-1.5 rounded bg-muted px-1.5 py-1 text-sm"
            >
                {labelText}
                <FieldEditor pointer={pointer} value={value} name={info?.path ?? label ?? pointer} />
            </div>
        );
    }

    const content = (
        <>
            {labelText}
            <span className={cn('wrap-break-word', !compact && 'flex-1')}>{formatValue(value)}</span>
            {isSelected && evidenceCount > 1 && (
                <span className="shrink-0 font-mono text-[10px] text-muted">
                    {selection.evidenceIndex + 1}/{evidenceCount}
                </span>
            )}
            {info && <ConfidenceLabel info={info} compact={compact} />}
            {info && !compact && <ProvenanceIcon provenance={info.provenance} />}
        </>
    );
    const contentStyle = cn(
        'flex min-w-0 flex-1 items-center justify-start text-start',
        compact ? 'flex-wrap gap-1' : 'gap-2',
    );
    return (
        <div
            data-grounded-field={pointer}
            className={cn(
                'group/field flex w-full items-center gap-1 rounded',
                compact ? 'px-1' : 'px-1.5 py-0.5 text-sm',
                isSelected
                    ? 'bg-info/15 ring-1 ring-info'
                    : cn(info?.needsReview && 'bg-attention/10', evidenceCount > 0 && 'hover:bg-muted'),
            )}
        >
            {evidenceCount > 0 ? (
                <Button
                    variant="unstyled"
                    size="none"
                    className={cn(contentStyle, 'cursor-pointer whitespace-normal')}
                    aria-pressed={isSelected}
                    onClick={() => onSelect(pointer)}
                >
                    {content}
                </Button>
            ) : (
                <div className={contentStyle}>{content}</div>
            )}
            {info?.needsReview && <AcceptButton pointer={pointer} />}
            {canEdit && (
                <VTooltip description={t('grounded.editField')} size="xs" asChild>
                    <Button
                        variant="ghost"
                        size="xs"
                        disabled={isSaving}
                        aria-label={t('grounded.editField')}
                        className="size-5 shrink-0 p-0 opacity-0 focus:opacity-100 group-hover/field:opacity-100"
                        onClick={() => onStartEdit(pointer)}
                    >
                        <Pencil className="size-3" />
                    </Button>
                </VTooltip>
            )}
        </div>
    );
}

function AcceptButton({ pointer }: { pointer: string }) {
    const { t } = useUITranslation();
    const { canEdit, isSaving, onAccept } = useFieldTree();
    if (!canEdit) return null;
    return (
        <VTooltip description={t('grounded.acceptField')} size="xs" asChild>
            <Button
                variant="ghost"
                size="xs"
                disabled={isSaving}
                aria-label={t('grounded.acceptField')}
                className="size-5 shrink-0 p-0"
                onClick={() => onAccept(pointer)}
            >
                <CheckCheck className="size-3.5 text-success" />
            </Button>
        </VTooltip>
    );
}

function editorOptions(type: FieldValueType): string[] | undefined {
    return type.kind === 'boolean' ? ['true', 'false'] : type.options;
}

function FieldEditor({ pointer, value, name }: { pointer: string; value: unknown; name: string }) {
    const { t } = useUITranslation();
    const { model, schema, isSaving, onSave, onCancelEdit } = useFieldTree();
    const type = useMemo(
        () => resolveFieldValueType(model.displayData, pointer, schema),
        [model.displayData, pointer, schema],
    );
    const options = editorOptions(type);
    const [draft, setDraft] = useState(isBlank(value) ? '' : String(value));
    const [isInvalid, setIsInvalid] = useState(false);
    const errorId = useId();
    const editor = useRef<HTMLFieldSetElement>(null);

    // Its controls are disabled during a save, and lose the focus: the editor keeps it, and with it the Escape key. After a
    // save that failed, the user goes on with the value.
    const isOpened = useRef(false);
    useEffect(() => {
        const { activeElement, body } = document;
        const hasMovedOn = activeElement !== body && !editor.current?.contains(activeElement);
        if (isOpened.current && hasMovedOn) return;
        isOpened.current = true;
        const input = isSaving ? undefined : editor.current?.querySelector<HTMLElement>('input, button');
        (input ?? editor.current)?.focus();
    }, [isSaving]);

    const save = () => {
        if (isSaving) return;
        const parsed = parseEditedValue(draft, type, value);
        if (parsed.ok) onSave(pointer, parsed.value);
        else setIsInvalid(true);
    };
    const onKeyDown = (e: KeyboardEvent) => {
        if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
            e.preventDefault();
            save();
        }
    };

    // From any control of the editor. An open list has used the key to close.
    const cancelOnEscape = (e: KeyboardEvent) => {
        if (e.key !== 'Escape' || e.defaultPrevented) return;
        e.preventDefault();
        e.stopPropagation();
        if (!isSaving) onCancelEdit();
    };

    return (
        <fieldset
            ref={editor}
            tabIndex={-1}
            aria-label={name}
            className="flex min-w-32 flex-1 flex-col gap-0.5"
            onKeyDown={cancelOnEscape}
        >
            <div className="flex items-center gap-1">
                {options ? (
                    <SelectBox
                        options={options}
                        value={draft || undefined}
                        onChange={(option) => setDraft(option ?? '')}
                        isClearable
                        disabled={isSaving}
                        className="h-7 flex-1 text-xs"
                        aria-label={name}
                    />
                ) : (
                    <Input
                        value={draft}
                        onChange={(text) => {
                            setDraft(text);
                            setIsInvalid(false);
                        }}
                        onKeyDown={onKeyDown}
                        size="xs"
                        inputMode={type.kind === 'string' ? undefined : 'decimal'}
                        disabled={isSaving}
                        invalid={isInvalid}
                        aria-label={name}
                        aria-describedby={isInvalid ? errorId : undefined}
                    />
                )}
                <Button
                    variant="outline"
                    size="xs"
                    disabled={isSaving}
                    aria-label={t('grounded.saveField')}
                    onClick={save}
                >
                    <Check className="size-3.5 text-success" />
                </Button>
                <Button
                    variant="ghost"
                    size="xs"
                    disabled={isSaving}
                    aria-label={t('grounded.cancelEdit')}
                    onClick={onCancelEdit}
                >
                    <X className="size-3.5" />
                </Button>
            </div>
            {isInvalid && (
                <span id={errorId} role="alert" className="text-xs text-destructive">
                    {type.kind === 'integer' ? t('grounded.invalidInteger') : t('grounded.invalidNumber')}
                </span>
            )}
        </fieldset>
    );
}

export function confidenceColor(tier: ConfidenceTier): string {
    switch (tier) {
        case 'high':
            return 'text-success';
        case 'check':
            return 'text-attention';
        case 'low':
            return 'text-destructive';
        case 'unknown':
            return 'text-muted';
    }
}

function provenanceDescription(
    t: ReturnType<typeof useUITranslation>['t'],
    provenance: GroundedFieldProvenance,
): string {
    switch (provenance) {
        case 'exact_text':
            return t('grounded.provenanceExactText');
        case 'ocr':
            return t('grounded.provenanceOcr');
        case 'snapped':
            return t('grounded.provenanceSnapped');
        case 'verifier_patched':
            return t('grounded.provenanceVerifierPatched');
        case 'human_edited':
            return t('grounded.provenanceHumanEdited');
        case 'image_read':
            return t('grounded.provenanceImageRead');
        case 'page_only':
            return t('grounded.provenancePageOnly');
        case 'inferred':
            return t('grounded.provenanceInferred');
    }
}

function ConfidenceLabel({ info, compact }: { info: NormalizedFieldInfo; compact: boolean }) {
    const { t } = useUITranslation();
    const { model } = useFieldTree();
    if (info.confidence === undefined || info.confidenceTier === 'unknown') return null;
    const percent = formatConfidencePercent(info.confidence);
    const tierLabels = {
        high: t('grounded.confidenceHigh'),
        check: t('grounded.confidenceCheck'),
        low: t('grounded.confidenceLow'),
    };
    const label = `${tierLabels[info.confidenceTier]} · ${percent}`;
    const tooltip = (
        <div className="space-y-1 text-xs">
            <div className="font-medium">{label}</div>
            <div className="opacity-85">
                {t('grounded.tooltipOrigin')}: {provenanceDescription(t, info.provenance)}
            </div>
            {info.disputed && <div className="font-medium text-attention">{t('grounded.tooltipDisputed')}</div>}
            <div className="opacity-75">
                {t('grounded.tooltipThreshold', { percent: formatConfidencePercent(model.threshold) })}
            </div>
            <p className="pt-0.5 opacity-85">{t('grounded.scoreHint')}</p>
        </div>
    );
    return (
        <VTooltip description={tooltip} size="sm" asChild>
            <span className={cn('shrink-0', compact ? 'text-[10px]' : 'text-xs', confidenceColor(info.confidenceTier))}>
                {compact ? percent : label}
            </span>
        </VTooltip>
    );
}

function ProvenanceIcon({ provenance }: { provenance: GroundedFieldProvenance }) {
    const { t } = useUITranslation();
    const icon = (label: string, element: ReactNode) => (
        <span role="img" aria-label={label} title={label} className="shrink-0">
            {element}
        </span>
    );
    switch (provenance) {
        case 'exact_text':
        case 'ocr':
        case 'snapped':
            return icon(t('grounded.verified'), <CheckCircle2 className="size-3.5 text-success" />);
        case 'human_edited':
            return icon(t('grounded.breakdownHumanEdited'), <CheckCheck className="size-3.5 text-success" />);
        case 'verifier_patched':
            return icon(t('grounded.aiVerified'), <Sparkles className="size-3.5 text-info" />);
        case 'image_read':
            return icon(t('grounded.readFromImage'), <Eye className="size-3.5 text-attention" />);
        case 'page_only':
            return icon(t('grounded.breakdownPageOnly'), <Eye className="size-3.5 text-attention" />);
        case 'inferred':
            return icon(t('grounded.inferred'), <Info className="size-3.5 text-muted" />);
    }
}

function propertyTitle(name: string): string {
    return name ? computeTitleFromName(name) : name;
}

function formatValue(value: unknown): string {
    return isBlank(value) ? '—' : String(value);
}
