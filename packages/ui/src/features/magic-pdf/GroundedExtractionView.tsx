import type { ContentObject } from '@vertesia/common';
import {
    Badge,
    Button,
    Dropdown,
    ErrorBox,
    errorMessage,
    MenuItem,
    ResizableHandle,
    ResizablePanel,
    ResizablePanelGroup,
    Spinner,
    useFetch,
    useToast,
    VTooltip,
} from '@vertesia/ui/core';
import { useUITranslation } from '@vertesia/ui/i18n';
import { useUserSession } from '@vertesia/ui/session';
import { AlertCircle, CheckCircle2, ChevronRight, Download, FileJson2, FileText, Filter, Info, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useDownloadFile } from '../store/objects/components/useDownloadFile.js';
import { resolveTypeCached } from '../store/types/typeCatalogCache.js';
import { type EvidenceTarget, type FieldSelection, GroundedDocumentPane } from './GroundedDocumentPane.js';
import { confidenceColor, GroundedFieldTree } from './GroundedFieldTree.js';
import {
    buildGroundedViewModel,
    type FieldDecision,
    formatConfidencePercent,
    type GroundedBreakdown,
    type GroundedExtractionFile,
    type NormalizedFieldEvidence,
} from './grounded-extraction-model.js';
import {
    hasGroundedExtraction,
    loadGroundedExtraction,
    processingArtifactPath,
    saveFieldDecision,
} from './grounded-extraction-storage.js';

interface GroundedExtractionViewProps {
    objectId: string;
    onClose?: () => void;
    /** Whether the fields can be corrected and accepted. Default: true, and the server refuses who may not. */
    canEdit?: boolean;
    /** Start with the "Needs review" filter active when flagged fields exist. */
    initialOnlyNeedsReview?: boolean;
    /** Called after an attempt to save a field, which may have changed the properties of the document. */
    onPropertiesUpdated?: () => void;
}

/** True when a grounded extraction result exists for the object */
export function useGroundedExtractionAvailable(objectId: string, enabled = true): boolean {
    const { client } = useUserSession();
    const [available, setAvailable] = useState(false);
    useEffect(() => {
        let cancelled = false;
        setAvailable(false);
        if (!enabled) return;
        hasGroundedExtraction(client, objectId)
            .then((exists) => {
                if (!cancelled) setAvailable(exists);
            })
            .catch(() => {
                // no grounded extraction for this object
            });
        return () => {
            cancelled = true;
        };
    }, [client, objectId, enabled]);
    return available;
}

/**
 * Review of a grounded extraction (fills its container): the source document with a box at each place a value was read
 * from, next to the extracted values, which a person can correct or accept.
 */
export function GroundedExtractionPanel(props: GroundedExtractionViewProps) {
    const { objectId, onClose } = props;
    const { t } = useUITranslation();
    const { client } = useUserSession();

    const {
        data: extraction,
        error,
        isLoading,
    } = useFetch<GroundedExtractionFile>(async () => {
        const file = await loadGroundedExtraction(client, objectId);
        if (!file) throw new Error(t('grounded.notFound'));
        return file;
    }, [client, objectId]);

    if (error) {
        return (
            <div className="flex h-full items-center justify-center">
                <div className="flex flex-col items-center gap-4 p-8 max-w-md">
                    <ErrorBox title={t('grounded.failedToLoad')}>{errorMessage(error)}</ErrorBox>
                    {onClose && (
                        <Button variant="outline" onClick={onClose}>
                            {t('pdf.close')}
                        </Button>
                    )}
                </div>
            </div>
        );
    }

    if (isLoading || !extraction) {
        return (
            <div className="flex h-full items-center justify-center">
                <Spinner size="lg" />
            </div>
        );
    }

    return (
        <div className="relative h-full">
            <GroundedExtractionReview {...props} key={objectId} initialExtraction={extraction} />
        </div>
    );
}

/**
 * Full-screen route wrapper around GroundedExtractionPanel.
 */
export function GroundedExtractionView(props: GroundedExtractionViewProps) {
    return (
        <div className="fixed inset-0 bg-background z-50">
            <GroundedExtractionPanel {...props} />
        </div>
    );
}

function GroundedExtractionReview({
    initialExtraction,
    objectId,
    onClose,
    canEdit = true,
    initialOnlyNeedsReview = false,
    onPropertiesUpdated,
}: GroundedExtractionViewProps & { initialExtraction: GroundedExtractionFile }) {
    const { t } = useUITranslation();
    const { client } = useUserSession();
    const toast = useToast();
    const [extraction, setExtraction] = useState(initialExtraction);
    const [selection, setSelection] = useState<FieldSelection>();
    const [target, setTarget] = useState<EvidenceTarget>();
    const [showDetails, setShowDetails] = useState(false);
    const [onlyNeedsReview, setOnlyNeedsReview] = useState(initialOnlyNeedsReview);
    const [editingPointer, setEditingPointer] = useState<string>();
    const [isSaving, setIsSaving] = useState(false);
    const fieldsContainer = useRef<HTMLDivElement>(null);

    const model = useMemo(() => buildGroundedViewModel(extraction), [extraction]);
    const { breakdown, fields } = model;
    const reviewCount = breakdown.reviewFields.length;

    // The document to draw, and the schema that gives the type of a field with no value.
    const { data: object, isLoading: isLoadingObject } = useFetch<ContentObject | undefined>(
        () => client.objects.retrieve(objectId).catch(() => undefined),
        [client, objectId],
    );
    const typeId = object?.type?.id;
    const { data: type } = useFetch(
        () => (typeId ? resolveTypeCached(client, typeId) : Promise.resolve(undefined)),
        [client, typeId],
    );

    /** Select a field and show where its value is in the document. Selecting it again goes to its next place. */
    const selectField = useCallback(
        (pointer: string) => {
            const evidence = fields.get(pointer)?.evidence ?? [];
            const evidenceIndex =
                selection?.pointer === pointer && evidence.length > 0
                    ? (selection.evidenceIndex + 1) % evidence.length
                    : 0;
            setSelection({ pointer, evidenceIndex });
            const place = evidence[evidenceIndex];
            if (place?.page) setTarget({ page: place.page, hasBox: place.boxes.length > 0 });
        },
        [fields, selection],
    );

    /** Select the field a box in the document belongs to. The document stays where it is. */
    const selectEvidence = useCallback(
        (evidence: NormalizedFieldEvidence) =>
            setSelection({ pointer: evidence.pointer, evidenceIndex: evidence.index }),
        [],
    );

    useEffect(() => {
        if (!selection) return;
        const rows = fieldsContainer.current?.querySelectorAll<HTMLElement>('[data-grounded-field]') ?? [];
        Array.from(rows)
            .find((row) => row.dataset.groundedField === selection.pointer)
            ?.scrollIntoView({ block: 'nearest' });
    }, [selection]);

    const selectNextReviewField = () => {
        const current = breakdown.reviewFields.findIndex((field) => field.pointer === selection?.pointer);
        const next = breakdown.reviewFields[(current + 1) % reviewCount];
        if (next) selectField(next.pointer);
    };

    const saveDecision = async (decision: FieldDecision) => {
        if (isSaving) return;
        setIsSaving(true);
        try {
            const result = await saveFieldDecision(client, objectId, extraction, decision);
            if (result.status === 'conflict') {
                toast({ status: 'error', title: t('grounded.valueChangedElsewhere'), duration: 6000 });
                return;
            }
            if (result.extraction) setExtraction(result.extraction);
            setEditingPointer(undefined);
            if (result.status === 'replaced') {
                setSelection(undefined);
                toast({ status: 'warning', title: t('grounded.extractionReplaced'), duration: 6000 });
            } else {
                toast({ status: 'success', title: t('grounded.fieldSaved'), duration: 2000 });
            }
        } catch (err: unknown) {
            toast({
                status: 'error',
                title: t('grounded.fieldSaveFailed'),
                description: errorMessage(err),
                duration: 6000,
            });
        } finally {
            setIsSaving(false);
            onPropertiesUpdated?.();
        }
    };

    const { downloadFromContentSource } = useDownloadFile({ client, toast });
    const download = (path: string) => void downloadFromContentSource(path, path.split('/').pop());

    const verdict = extraction.verdict ?? (reviewCount === 0 ? 'good_to_go' : 'needs_review');
    const isGoodToGo = verdict === 'good_to_go';

    return (
        <ResizablePanelGroup direction="horizontal" className="absolute inset-0">
            <ResizablePanel defaultSize={55} minSize={25} className="flex flex-col bg-muted">
                <GroundedDocumentPane
                    object={object}
                    isLoading={isLoadingObject}
                    evidenceByPage={model.evidenceByPage}
                    selection={selection}
                    target={target}
                    onSelectEvidence={selectEvidence}
                />
            </ResizablePanel>
            <ResizableHandle className="w-[4px] bg-border cursor-ew-resize" />
            <ResizablePanel defaultSize={45} minSize={20} className="flex flex-col">
                <div className="flex h-9 items-center justify-between shrink-0 bg-sidebar px-2 border-b border-sidebar-border">
                    <div className="flex items-center gap-2 min-w-0">
                        <span className="text-sm font-medium truncate">{t('grounded.title')}</span>
                        {extraction.tier && (
                            <Badge variant="outline" className="text-[10px] px-1.5 py-0 font-normal">
                                Opton {extraction.tier}
                            </Badge>
                        )}
                    </div>
                    <div className="flex items-center gap-1.5">
                        <VTooltip description={t('grounded.verdictHint')} placement="bottom" size="xs" asChild>
                            <button
                                type="button"
                                className="inline-flex cursor-pointer rounded-full focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                                onClick={() => setShowDetails((shown) => !shown)}
                                aria-expanded={showDetails}
                            >
                                <Badge variant={isGoodToGo ? 'success' : 'attention'} className="gap-1 text-nowrap">
                                    <VerdictLabel verdict={verdict} reviewCount={reviewCount} />
                                </Badge>
                            </button>
                        </VTooltip>
                        <Dropdown
                            align="right"
                            trigger={
                                <Button
                                    variant="ghost"
                                    size="xs"
                                    aria-label={t('pdf.download')}
                                    title={t('pdf.download')}
                                >
                                    <Download className="size-4" />
                                </Button>
                            }
                        >
                            <MenuItem
                                className="text-xs"
                                onClick={() => download(processingArtifactPath(objectId, 'grounded-extraction.json'))}
                            >
                                <FileJson2 className="size-4" />
                                {t('grounded.downloadCitations')}
                            </MenuItem>
                            {extraction.layout_path && (
                                <MenuItem
                                    className="text-xs"
                                    onClick={() => download(extraction.layout_path as string)}
                                >
                                    <FileText className="size-4" />
                                    {t('grounded.downloadLayout')}
                                </MenuItem>
                            )}
                        </Dropdown>
                        {!!onClose && (
                            <Button variant="ghost" size="xs" onClick={onClose} aria-label={t('pdf.close')}>
                                <X className="size-4" />
                            </Button>
                        )}
                    </div>
                </div>

                {reviewCount > 0 && (
                    <div className="flex items-center justify-between gap-2 shrink-0 border-b border-border px-3 py-1.5 text-xs">
                        <Button
                            variant={onlyNeedsReview ? 'outline' : 'ghost'}
                            size="xs"
                            onClick={() => setOnlyNeedsReview((only) => !only)}
                            aria-pressed={onlyNeedsReview}
                        >
                            <Filter className="size-3" />
                            {t('grounded.needsReviewFilter', { count: reviewCount })}
                        </Button>
                        <Button variant="outline" size="xs" onClick={selectNextReviewField}>
                            {t('grounded.nextReviewField')}
                            <ChevronRight className="size-3 cn-rtl-flip" />
                        </Button>
                    </div>
                )}

                {showDetails && (
                    <VerdictDetails
                        extraction={extraction}
                        breakdown={breakdown}
                        onSelect={(pointer) => {
                            selectField(pointer);
                            setShowDetails(false);
                        }}
                    />
                )}

                <div ref={fieldsContainer} className="flex-1 overflow-auto p-3">
                    <GroundedFieldTree
                        model={model}
                        schema={type?.object_schema}
                        selection={selection}
                        // The filter ends with the queue: its button is gone, and it would hide every field.
                        onlyNeedsReview={onlyNeedsReview && reviewCount > 0}
                        canEdit={canEdit}
                        editingPointer={editingPointer}
                        isSaving={isSaving}
                        onSelect={selectField}
                        onStartEdit={setEditingPointer}
                        onCancelEdit={() => setEditingPointer(undefined)}
                        onSave={(pointer, value) => void saveDecision({ pointer, value })}
                        onAccept={(pointer) => void saveDecision({ pointer, accept: true })}
                    />
                    {extraction.conflicts && extraction.conflicts.length > 0 && (
                        <div className="mt-4 text-xs text-attention">
                            {t('grounded.conflicts', { count: extraction.conflicts.length })}
                        </div>
                    )}
                </div>
            </ResizablePanel>
        </ResizablePanelGroup>
    );
}

/** "Good to go", or "Needs review" with the number of fields to check when it is known. */
export function VerdictLabel({
    verdict,
    reviewCount = 0,
}: {
    verdict: 'good_to_go' | 'needs_review';
    reviewCount?: number;
}) {
    const { t } = useUITranslation();
    if (verdict === 'good_to_go') {
        return (
            <>
                <CheckCircle2 className="size-3.5" />
                {t('grounded.verdictGoodToGo')}
            </>
        );
    }
    return (
        <>
            <AlertCircle className="size-3.5" />
            {reviewCount > 0
                ? t('grounded.verdictNeedsReviewCount', { count: reviewCount })
                : t('grounded.verdictNeedsReview')}
        </>
    );
}

function VerdictDetails({
    extraction,
    breakdown,
    onSelect,
}: {
    extraction: GroundedExtractionFile;
    breakdown: GroundedBreakdown;
    onSelect: (pointer: string) => void;
}) {
    const { t } = useUITranslation();
    const { groups, totalTracked } = breakdown;
    const unverified = totalTracked - breakdown.totalVerified;
    const verdictReason = extraction.verdict_reason ?? extraction.review?.verdict_reason;
    const corrections = extraction.review?.corrections_applied ?? 0;
    const thresholdPercent = Math.round((extraction.confidence_threshold ?? 0.8) * 100);
    const meanPercent =
        typeof extraction.confidence === 'number' && Number.isFinite(extraction.confidence)
            ? Math.round(extraction.confidence * 100)
            : undefined;
    return (
        <div className="shrink-0 border-b border-border bg-background px-3 py-2 text-sm max-h-72 overflow-auto">
            {verdictReason && <p className="mb-2 text-xs">{verdictReason}</p>}
            <div className="mb-1 flex items-center gap-1">
                <span className="font-medium">{t('grounded.breakdownTitle')}</span>
                <VTooltip description={t('grounded.breakdownVerificationHelp')} size="xs">
                    <Info className="size-3 text-muted" />
                </VTooltip>
            </div>
            <div className="grid grid-cols-2 gap-x-4 text-xs">
                <span className="col-span-2 mt-1 font-medium text-success">
                    {t('grounded.digitalVerifiedOf', { count: breakdown.digitallyVerified, total: totalTracked })}
                </span>
                <BreakdownRow label={t('grounded.breakdownDigital')} count={groups.exactText} color="text-success" />
                <BreakdownRow label={t('grounded.breakdownOcr')} count={groups.ocr} color="text-success" />
                <BreakdownRow label={t('grounded.breakdownSnapped')} count={groups.snapped} color="text-success" />
                <BreakdownRow
                    label={t('grounded.breakdownHumanEdited')}
                    count={groups.humanEdited}
                    color="text-success"
                />
                <span className="col-span-2 mt-2 font-medium text-info">
                    {t('grounded.modelVerifiedOf', { count: breakdown.modelVerified, total: totalTracked })}
                </span>
                {unverified > 0 && (
                    <span className="col-span-2 mt-2 font-medium text-attention">
                        {t('grounded.unverifiedCount', { count: unverified })}
                    </span>
                )}
                <BreakdownRow
                    label={t('grounded.breakdownImageRead')}
                    count={groups.imageRead}
                    color="text-attention"
                />
                <BreakdownRow label={t('grounded.breakdownPageOnly')} count={groups.pageOnly} color="text-attention" />
                <BreakdownRow label={t('grounded.breakdownInferred')} count={groups.inferred} color="text-attention" />
            </div>
            <div className="mt-2 border-t border-border/60 pt-2 text-xs">
                <div className="flex items-center justify-between gap-2">
                    <span className="font-medium text-foreground">{t('grounded.scoreDetailsTitle')}</span>
                    <span className="text-muted">
                        {meanPercent !== undefined
                            ? t('grounded.scoreSummaryWithMean', {
                                  mean: meanPercent,
                                  threshold: thresholdPercent,
                              })
                            : t('grounded.scoreThreshold', { threshold: thresholdPercent })}
                    </span>
                </div>
                <p className="mt-0.5 text-muted">{t('grounded.scoreDetails')}</p>
            </div>
            {typeof extraction.hardness?.score === 'number' && (
                <p className="mt-2 text-xs text-muted" title={t('grounded.hardnessHint')}>
                    {t('grounded.hardness', { percent: Math.round(extraction.hardness.score * 100) })}
                    {extraction.hardness.escalated ? ' ↑' : ''}
                </p>
            )}
            {extraction.review?.summary && (
                <p className="mt-2 text-xs text-muted">
                    <span className="font-medium text-foreground">{t('grounded.reviewSummary')}: </span>
                    {extraction.review.summary}
                </p>
            )}
            {corrections > 0 && (
                <p className="mt-1 text-xs text-info">{t('grounded.reviewCorrections', { count: corrections })}</p>
            )}
            {breakdown.reviewFields.length > 0 && (
                <div className="mt-2">
                    <div className="mb-1 text-xs font-medium text-muted">{t('grounded.breakdownUnverifiedList')}</div>
                    <ul className="space-y-0.5">
                        {breakdown.reviewFields.map((field) => (
                            <li key={field.pointer}>
                                <Button
                                    variant="unstyled"
                                    size="none"
                                    className="flex w-full cursor-pointer items-center justify-between gap-2 rounded px-1 py-0.5 text-start text-xs hover:bg-muted"
                                    onClick={() => onSelect(field.pointer)}
                                >
                                    <span className="truncate text-muted">{field.path}</span>
                                    {field.confidence !== undefined && (
                                        <span className={confidenceColor(field.confidenceTier)}>
                                            {formatConfidencePercent(field.confidence)}
                                        </span>
                                    )}
                                </Button>
                            </li>
                        ))}
                    </ul>
                </div>
            )}
        </div>
    );
}

/** One way a value can be verified, when some values were. */
function BreakdownRow({ label, count, color }: { label: string; count: number; color: string }) {
    if (count === 0) return null;
    return (
        <>
            <span className="ps-2 text-muted">{label}</span>
            <span className={`text-end ${color}`}>{count}</span>
        </>
    );
}
