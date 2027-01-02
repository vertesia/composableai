import {
    ContentNature,
    type ContentObject,
    ContentObjectStatus,
    type ContentObjectTypeItem,
    type DocAnalyzerProgress,
    type DocumentMetadata,
    MarkdownRenditionFormat,
    PDF_RENDITION_NAME,
    Permission,
    type SearchMatchLocation,
    WorkflowExecutionStatus,
} from '@vertesia/common';
import {
    Badge,
    Button,
    Dropdown,
    MenuItem,
    Portal,
    ResizableHandle,
    ResizablePanel,
    ResizablePanelGroup,
    SegmentedControl,
    SegmentedOption,
    Spinner,
    useFetch,
    useToast,
    VTooltip,
} from '@vertesia/ui/core';
import { useUITranslation } from '@vertesia/ui/i18n';
import { NavLink, useNavigate } from '@vertesia/ui/router';
import { useUserSession } from '@vertesia/ui/session';
import { JSONDisplay, Progress } from '@vertesia/ui/widgets';
import { AlertTriangle, Copy, Download, FileSearch, ScanSearch, Sparkles, SquarePen } from 'lucide-react';
import { memo, type ReactNode, type RefObject, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { SendAgentMessageFn } from '../../../agent/chat/ModernAgentConversation.js';
import { getDocumentLanguage } from '../../../document-viewer/documentLanguage.js';
import {
    type UniversalDocumentConverter,
    type UniversalDocumentSource,
    UniversalDocumentViewer,
} from '../../../document-viewer/UniversalDocumentViewer.js';
import { MagicPdfView } from '../../../magic-pdf';
import {
    GroundedExtractionView,
    GroundedSummaryLabel,
    useGroundedExtractionAvailable,
} from '../../../magic-pdf/GroundedExtractionView.js';
import {
    DEFAULT_CONFIDENCE_THRESHOLD,
    formatConfidencePercent,
    groundedSummaryOf,
} from '../../../magic-pdf/grounded-extraction-model.js';
import { AudioPanel, ImagePanel, VideoPanel } from '../../../media-viewer';
import type { PdfAnnotations } from '../../../pdf-viewer/annotations/types.js';
import { SimplePdfViewer } from '../../../pdf-viewer/SimplePdfViewer.js';
import { SecureButton } from '../../../permissions/SecureButton.js';
import { getWorkflowStatusColor, getWorkflowStatusName, isPreviewableAsPdf } from '../../../utils/index.js';
import { resolveTypeCached } from '../../types/typeCatalogCache.js';
import { CrossProjectImagePanel } from './CrossProjectImagePanel.js';
import { DocumentEditingPanel } from './DocumentEditingPanel.js';
import {
    createDocumentEditingScopeKey,
    getDocumentTextActionAccess,
    isDocumentEditingContentType,
    isDocumentEditingScopeOpen,
    isMarkdownContentType,
    setDocumentEditingScopeOpen,
} from './documentEditingRun.js';
import { PropertiesEditorModal } from './PropertiesEditorModal';
import { SVG_CONTENT_TYPE, SvgEditAction, type SvgEditorComponent } from './SvgEditAction.js';
import { SvgSaveAsPngAction } from './SvgSaveAsPngAction.js';
import { TextEditorPanel } from './TextEditorPanel.js';
import { getTextPanelSource } from './textPanelSource.js';
import { useObjectText, useOfficePdfConversion, usePdfProcessingStatus } from './useContentPanelHooks.js';
import { useDownloadFile } from './useDownloadFile.js';

// ----- Type Definitions -----

interface TextActionsProps {
    object: ContentObject;
    text: string | undefined;
    fullText: string | undefined;
    handleCopyContent: (content: string, type: 'text' | 'properties') => Promise<void>;
    textContainerRef: RefObject<HTMLDivElement | null>;
    isEditing?: boolean;
    onToggleEdit?: () => void;
    canEdit?: boolean;
    isCollaborating?: boolean;
    onToggleCollaborate?: () => void;
    canCollaborate?: boolean;
    /** Whether the text can be exported as a file that the server makes. Not for cross-project (external) content, as
     *  the workflow would write in the owner project, nor for a reader who may not have the file. The browser saves
     *  the text itself in any case. */
    canExport: boolean;
}

interface TextPanelProps {
    object: ContentObject;
    text: string | undefined;
    isTextCropped: boolean;
    textContainerRef: RefObject<HTMLDivElement | null>;
    /** Cross-project file resolver, forwarded to the document viewer for embedded assets. */
    resolveUrl?: (source: UniversalDocumentSource, disposition: 'inline' | 'attachment') => Promise<string>;
    /** The processing workflow never appeared, so the text is not being extracted. */
    processingNotStarted?: boolean;
}

interface OfficePdfPreviewPanelProps {
    object: ContentObject;
    pdfRendition?: { content?: { source?: string; etag?: string } };
    officePdfUrl?: string;
    converters: UniversalDocumentConverter[];
    officePdfConverting: boolean;
    officePdfError?: string;
    /** Shows this page. */
    goTo?: { page: number };
    headerContainer: HTMLElement | null;
    /** Those of `pdfRendition`. */
    annotations?: PdfAnnotations;
}

interface OfficePdfActionsProps {
    object: ContentObject;
    pdfRendition?: { name: string; content: { source?: string } };
    officePdfUrl?: string;
}

// ----- Markdown Components Configuration -----

/** Common props for markdown component overrides */
interface MarkdownComponentProps {
    node?: unknown;
    children?: React.ReactNode;
}

/**
 * Custom markdown components for the content overview.
 * Handles internal links to store objects and provides consistent styling.
 */
const createMarkdownComponents = () => ({
    a: ({ node, ...props }: MarkdownComponentProps & { href?: string }) => {
        const href = props.href || '';
        if (href.includes('/store/objects/')) {
            return (
                <NavLink topLevelNav href={href} className="text-info">
                    {props.children}
                </NavLink>
            );
        }
        return <a {...props} target="_blank" rel="noopener noreferrer" />;
    },
    p: ({ node, ...props }: MarkdownComponentProps) => <p {...props} className="my-0" />,
    pre: ({ node, ...props }: MarkdownComponentProps) => <pre {...props} className="my-2 p-2 rounded" />,
    code: ({ node, className, children, ...props }: MarkdownComponentProps & { className?: string }) => {
        const match = /language-(\w+)/.exec(className || '');
        const isInline = !match;
        return (
            <code {...props} className={isInline ? 'px-1.5 py-0.5 rounded' : 'text-muted'}>
                {children}
            </code>
        );
    },
    h1: ({ node, ...props }: MarkdownComponentProps) => <h1 {...props} className="font-bold text-2xl my-2" />,
    h2: ({ node, ...props }: MarkdownComponentProps) => <h2 {...props} className="font-bold text-xl my-2" />,
    h3: ({ node, ...props }: MarkdownComponentProps) => <h3 {...props} className="font-bold text-lg my-2" />,
    li: ({ node, ...props }: MarkdownComponentProps) => <li {...props} />,
});

/**
 * Check if an object is in created or processing status.
 */
function isCreatedOrProcessingStatus(status?: ContentObjectStatus): boolean {
    return status === ContentObjectStatus.created || status === ContentObjectStatus.processing;
}

/**
 * Get the content processor type from object metadata.
 */
function getContentProcessorType(object: ContentObject): string | undefined {
    return (object.metadata as DocumentMetadata)?.content_processor?.type;
}

/**
 * Helper function to get panel visibility className.
 * Returns empty string if visible, 'hidden' if not visible.
 */
function getPanelVisibility(isVisible: boolean): string {
    return isVisible ? 'h-full overflow-auto' : 'hidden';
}

enum PanelView {
    Text = 'text',
    Image = 'image',
    Video = 'video',
    Audio = 'audio',
    Pdf = 'pdf',
    Transcript = 'transcript',
}

/**
 * File access for the document/image viewers. When `crossProject` is true the content lives in
 * another project, so previews resolve their signed URLs through `resolveUrl` (the read-only shared
 * endpoints) instead of the current-project client.
 */
export interface CrossProjectAccess {
    crossProject: boolean;
    resolveUrl?: (source: UniversalDocumentSource, disposition: 'inline' | 'attachment') => Promise<string>;
}

interface ContentOverviewProps {
    object: ContentObject;
    loadText?: boolean;
    /**
     * The caller is loading `object.text` itself and passes it in when it arrives: the text panel shows its
     * loading state meanwhile instead of fetching the same text a second time.
     */
    isTextLoading?: boolean;
    refetch?: () => Promise<unknown>;
    canEditProperties?: boolean;
    canCollaborate?: boolean;
    /**
     * The project the content lives in. When set and different from the current session project, the
     * view is cross-project (external): every write/generate action is force-disabled and file access
     * is routed through `resolveUrl` instead of the current-project client.
     */
    contentProjectId?: string;
    /**
     * Cross-project file resolver for the document/image viewers. Required to preview files when
     * `contentProjectId` points at another project (the current-project client can't reach them).
     */
    resolveUrl?: (source: UniversalDocumentSource, disposition: 'inline' | 'attachment') => Promise<string>;
    /**
     * Called when the user starts or stops editing the document here (the properties editor, the
     * text editor or the collaborative editor), so the page can hold back a reload that would discard
     * their changes.
     */
    onEditingChange?: (editing: boolean) => void;
    /**
     * Shows the properties next to the content (true by default). A page that shows them elsewhere (its own
     * section) turns them off: the content then takes the full width.
     */
    showProperties?: boolean;
    /**
     * An SVG editor from the host application. When set, an SVG object the user can write gets an edit
     * action that saves the result as a new version or in place.
     */
    svgEditor?: SvgEditorComponent;
    /**
     * The annotations of the file of `object`, from the host application, drawn on it. Those of a Word or PowerPoint
     * document are on the PDF made from it, their `madePdf`.
     */
    pdfAnnotations?: PdfAnnotations;
    /** Called once a PDF is made from a Word or PowerPoint document, before it is shown: the annotations can need it. */
    onPdfMade?: () => Promise<unknown>;
    /**
     * What the host application shows in place of the file, for a reader who may see the document but not have its
     * file. It gets the page to show first, when there is one. The views that read the file, and the actions that
     * give it or a copy of it, are then left out; the text stays.
     */
    renderFile?: (page?: number) => ReactNode;
    /** Optional matched search location to jump to (e.g. clicking a `p. 3` badge in search results). */
    focusedLocation?: SearchMatchLocation;
}
export function ContentOverview({
    object,
    loadText,
    isTextLoading = false,
    refetch,
    canEditProperties = true,
    canCollaborate = false,
    contentProjectId,
    resolveUrl,
    onEditingChange,
    showProperties = true,
    svgEditor,
    pdfAnnotations,
    onPdfMade,
    renderFile,
    focusedLocation,
}: ContentOverviewProps) {
    const toast = useToast();
    const { t } = useUITranslation();
    const { project, store } = useUserSession();
    const navigate = useNavigate();
    // Cross-project (external) content: force read-only and route file access through the shared
    // endpoints. Deriving by comparison (not trusting a raw boolean) means that passing the current
    // project's own id correctly resolves to a normal, non-cross-project view.
    const crossProject = !!contentProjectId && contentProjectId !== project?.id;
    const access: CrossProjectAccess = { crossProject, resolveUrl };
    const effectiveCanEditProperties = canEditProperties && !crossProject;
    const effectiveCanCollaborate = canCollaborate && !crossProject;
    const documentRootId = object.revision?.root || object.id;
    const editingScopeKey = project?.id ? createDocumentEditingScopeKey(project.id, documentRootId) : undefined;
    const [activeObject, setActiveObject] = useState(object);
    const [isCollaborating, setIsCollaborating] = useState(() =>
        !crossProject && editingScopeKey ? isDocumentEditingScopeOpen(editingScopeKey) : false,
    );
    const sendMessageRef = useRef<SendAgentMessageFn | null>(null);
    const latestDocumentIdRef = useRef(object.id);
    const sourceObjectIdRef = useRef(object.id);
    const editingScopeKeyRef = useRef(editingScopeKey);
    const [isEditingProperties, setIsEditingProperties] = useState(false);
    const [isEditingContent, setIsEditingContent] = useState(false);
    const isEditingDocument = isEditingProperties || isEditingContent || isCollaborating;
    const onEditingChangeRef = useRef(onEditingChange);
    onEditingChangeRef.current = onEditingChange;

    useEffect(() => {
        onEditingChangeRef.current?.(isEditingDocument);
    }, [isEditingDocument]);

    useEffect(() => {
        if (editingScopeKeyRef.current === editingScopeKey) return;
        editingScopeKeyRef.current = editingScopeKey;
        setIsCollaborating(editingScopeKey ? isDocumentEditingScopeOpen(editingScopeKey) : false);
    }, [editingScopeKey]);

    const toggleCollaboration = useCallback(() => {
        setIsCollaborating((current) => {
            const next = !current;
            if (editingScopeKey) setDocumentEditingScopeOpen(editingScopeKey, next);
            return next;
        });
    }, [editingScopeKey]);

    const closeCollaboration = useCallback(() => {
        if (editingScopeKey) setDocumentEditingScopeOpen(editingScopeKey, false);
        setIsCollaborating(false);
    }, [editingScopeKey]);

    useEffect(() => {
        const sourceObjectChanged = sourceObjectIdRef.current !== object.id;
        sourceObjectIdRef.current = object.id;
        setActiveObject((current) => {
            if (!sourceObjectChanged && current.id !== object.id) return current;
            latestDocumentIdRef.current = object.id;
            return current.id === object.id && current.text && !object.text
                ? { ...object, text: current.text }
                : object;
        });
    }, [object]);

    const handleDocumentUpdated = useCallback(
        async (updatedDocumentId: string, createdVersion: boolean) => {
            latestDocumentIdRef.current = updatedDocumentId;

            try {
                const [updatedObject, updatedText] = await Promise.all([
                    store.objects.retrieve(updatedDocumentId),
                    store.objects.getObjectText(updatedDocumentId),
                ]);
                if (latestDocumentIdRef.current === updatedDocumentId) {
                    setActiveObject({ ...updatedObject, text: updatedText.text });
                }
            } catch (err: unknown) {
                console.error('Failed to load the updated document revision', err);
                toast({
                    status: 'error',
                    title: t('agent.failedToLoadDocument'),
                    description: err instanceof Error ? err.message : undefined,
                    duration: 5000,
                });
            } finally {
                if (createdVersion) navigate(`/objects/${updatedDocumentId}`);
            }
        },
        [navigate, store.objects, t, toast],
    );

    const handleCopyContent = async (content: string, type: 'text' | 'properties') => {
        try {
            await navigator.clipboard.writeText(content);
            toast({
                status: 'success',
                title: t('misc.copied'),
                description:
                    type === 'text' ? t('store.textCopiedToClipboard') : t('store.propertiesCopiedToClipboard'),
                duration: 2000,
            });
        } catch (err) {
            console.error(`Failed to copy ${type}:`, err);
            toast({
                status: 'error',
                title: t('store.copyFailed'),
                description: type === 'text' ? t('store.failedToCopyText') : t('store.failedToCopyProperties'),
                duration: 5000,
            });
        }
    };

    const dataPanel = (
        <DataPanel
            object={activeObject}
            loadText={loadText ?? false}
            // activeObject takes the caller's text one render later: still loading until then. A newer revision
            // opened in place has its own text and never takes the caller's.
            isTextLoading={
                isTextLoading ||
                (activeObject.id === object.id && object.text !== undefined && activeObject.text === undefined)
            }
            handleCopyContent={handleCopyContent}
            refetch={refetch}
            canCollaborate={effectiveCanCollaborate}
            canEditProperties={effectiveCanEditProperties}
            isCollaborating={isCollaborating}
            onToggleCollaborate={toggleCollaboration}
            access={access}
            onContentEditingChange={setIsEditingContent}
            svgEditor={svgEditor}
            // Collaborative editing can move to another version of the document, with annotations of its own.
            pdfAnnotations={activeObject.id === object.id ? pdfAnnotations : undefined}
            onPdfMade={activeObject.id === object.id ? onPdfMade : undefined}
            renderFile={renderFile}
            focusedLocation={focusedLocation}
        />
    );

    return (
        <>
            {showProperties ? (
                <ResizablePanelGroup direction="horizontal" className="h-full">
                    <ResizablePanel defaultSize={67} className="min-w-[100px]">
                        {dataPanel}
                    </ResizablePanel>
                    <ResizableHandle withHandle />
                    <ResizablePanel defaultSize={33} className="min-w-[100px]">
                        <PropertiesPanel
                            object={activeObject}
                            refetch={refetch ?? (() => Promise.resolve())}
                            handleCopyContent={handleCopyContent}
                            canEditProperties={effectiveCanEditProperties}
                            onEditingChange={setIsEditingProperties}
                            crossProject={crossProject}
                        />
                    </ResizablePanel>
                </ResizablePanelGroup>
            ) : (
                dataPanel
            )}
            {isCollaborating ? (
                <DocumentEditingPanel
                    object={activeObject}
                    initialContent={activeObject.text ?? ''}
                    onClose={closeCollaboration}
                    onDocumentUpdated={(updatedDocumentId, createdVersion) =>
                        void handleDocumentUpdated(updatedDocumentId, createdVersion)
                    }
                    sendMessageRef={sendMessageRef}
                />
            ) : null}
        </>
    );
}

function PropertiesPanel({
    object,
    refetch,
    handleCopyContent,
    canEditProperties,
    onEditingChange,
    crossProject = false,
}: {
    object: ContentObject;
    refetch: () => Promise<unknown>;
    handleCopyContent: (content: string, type: 'text' | 'properties') => Promise<void>;
    canEditProperties: boolean;
    onEditingChange: (editing: boolean) => void;
    crossProject?: boolean;
}) {
    const { t } = useUITranslation();
    const [viewCode, setViewCode] = useState(false);
    const [isPropertiesModalOpen, setPropertiesModalOpen] = useState(false);
    const [isGroundedOpen, setGroundedOpen] = useState(false);
    // Extractions are read by id from the current project, so external content shows none.
    const groundedSummary = crossProject ? undefined : groundedSummaryOf(object.metadata);

    const handleOpenPropertiesModal = () => {
        setPropertiesModalOpen(true);
        onEditingChange(true);
    };

    const handleClosePropertiesModal = () => {
        setPropertiesModalOpen(false);
        onEditingChange(false);
    };

    return (
        <>
            <div className="flex flex-col h-full">
                <div className="flex justify-between items-center px-2">
                    <div className="flex items-center gap-1 bg-muted mb-2 p-1 rounded">
                        <Button
                            variant={`${viewCode ? 'ghost' : 'primary'}`}
                            size="sm"
                            title={t('store.previewProperties')}
                            onClick={() => setViewCode(!viewCode)}
                        >
                            {t('store.properties')}
                        </Button>
                        <Button
                            variant={`${viewCode ? 'primary' : 'ghost'}`}
                            size="sm"
                            title={t('store.viewInJsonFormat')}
                            onClick={() => setViewCode(!viewCode)}
                        >
                            {t('intakePolicy.tab.json')}
                        </Button>
                    </div>
                    <div className="flex items-center gap-2">
                        {groundedSummary && (
                            <VTooltip
                                description={
                                    groundedSummary.confidence !== undefined &&
                                    groundedSummary.minConfidence !== undefined
                                        ? t('grounded.confidenceBadgeDetails', {
                                              mean: formatConfidencePercent(groundedSummary.confidence),
                                              min: formatConfidencePercent(groundedSummary.minConfidence),
                                          })
                                        : t('grounded.detailsHint')
                                }
                                placement="bottom"
                                size="xs"
                                asChild
                            >
                                <button
                                    type="button"
                                    className="inline-flex cursor-pointer rounded-full focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                                    onClick={() => setGroundedOpen(true)}
                                >
                                    <Badge
                                        variant={
                                            (groundedSummary.disputedCount ?? 0) > 0 ||
                                            (groundedSummary.minConfidence !== undefined &&
                                                groundedSummary.minConfidence < DEFAULT_CONFIDENCE_THRESHOLD)
                                                ? 'attention'
                                                : 'success'
                                        }
                                        className="gap-1 text-nowrap"
                                    >
                                        <GroundedSummaryLabel summary={groundedSummary} />
                                    </Badge>
                                </button>
                            </VTooltip>
                        )}
                        {object.properties && (
                            <Button
                                variant="ghost"
                                size="sm"
                                title={t('store.copyProperties')}
                                onClick={() =>
                                    handleCopyContent(JSON.stringify(object.properties, null, 2), 'properties')
                                }
                            >
                                <Copy className="size-4" />
                            </Button>
                        )}
                        {canEditProperties && (
                            <SecureButton
                                permission={Permission.content_write}
                                variant="ghost"
                                size="sm"
                                onClick={handleOpenPropertiesModal}
                                title={t('store.editObjectProperties')}
                                className="flex items-center gap-2"
                            >
                                <SquarePen className="size-4" />
                            </SecureButton>
                        )}
                    </div>
                </div>

                {object.properties ? (
                    <div className="flex-1 min-h-0 px-2">
                        <JSONDisplay value={object.properties} viewCode={viewCode} />
                    </div>
                ) : (
                    <div className="flex-1 min-h-0 px-2">
                        <div>{t('store.noPropertiesDefined')}</div>
                    </div>
                )}
            </div>
            <PropertiesEditorModal
                isOpen={isPropertiesModalOpen}
                onClose={handleClosePropertiesModal}
                object={object}
                refetch={refetch}
            />
            {isGroundedOpen && (
                <GroundedReview
                    objectId={object.id}
                    canEdit={canEditProperties}
                    refetch={refetch}
                    onClose={() => setGroundedOpen(false)}
                />
            )}
        </>
    );
}

type IntakeDefaultView = NonNullable<NonNullable<ContentObjectTypeItem['intake']>['default_view']>;

interface DataPanelProps {
    object: ContentObject;
    loadText: boolean;
    isTextLoading: boolean;
    handleCopyContent: (content: string, type: 'text' | 'properties') => Promise<void>;
    refetch?: () => Promise<unknown>;
    canCollaborate: boolean;
    canEditProperties: boolean;
    isCollaborating: boolean;
    onToggleCollaborate: () => void;
    access: CrossProjectAccess;
    /** Called when the user starts or stops editing the content: its text, or an SVG image. */
    onContentEditingChange: (editing: boolean) => void;
    svgEditor?: SvgEditorComponent;
    pdfAnnotations?: PdfAnnotations;
    onPdfMade?: () => Promise<unknown>;
    renderFile?: (page?: number) => ReactNode;
    focusedLocation?: SearchMatchLocation;
}

/**
 * Resolves the object's content-type intake policy BEFORE the initial panel is chosen so
 * `default_view` can drive it. Renders a spinner until the type is resolved — never the
 * MIME-guessed panel first (no guess-then-flip). Objects without a type render immediately.
 */
function DataPanel(props: DataPanelProps) {
    const { client } = useUserSession();
    const typeRef = props.object.type;
    const typeId = typeRef?.id;
    // Fast path: single-object reads carry the display hint on the API-enriched type ref.
    const refView = typeRef?.default_view;
    // Fallback (list-fed contexts, older servers): session-cached catalog lookup.
    // null = resolved with no default view; undefined = not resolved yet.
    const { data: fetchedView } = useFetch<IntakeDefaultView | null>(async () => {
        if (!typeId || refView) return null;
        const type = await resolveTypeCached(client, typeId);
        return type?.intake?.default_view ?? null;
    }, [typeId, refView]);
    const defaultView = refView ?? fetchedView;
    if (typeId && !refView && fetchedView === undefined) {
        return (
            <div className="flex h-full items-center justify-center">
                <Spinner size="lg" />
            </div>
        );
    }
    return <DataPanelContent {...props} defaultView={defaultView ?? undefined} />;
}

function DataPanelContent({
    object,
    loadText,
    isTextLoading,
    handleCopyContent,
    refetch,
    defaultView,
    canCollaborate,
    isCollaborating,
    onToggleCollaborate,
    access,
    onContentEditingChange,
    canEditProperties,
    svgEditor,
    pdfAnnotations,
    onPdfMade,
    renderFile,
    focusedLocation,
}: DataPanelProps & { defaultView?: IntakeDefaultView }) {
    const { client } = useUserSession();
    const { t } = useUITranslation();
    const { crossProject, resolveUrl } = access;
    const isImage = object?.metadata?.type === ContentNature.Image;
    // A video or a sound is nothing without its file.
    const isVideo = object?.metadata?.type === ContentNature.Video && !renderFile;
    // The proportions of an image or a video, known before it loads: its view has its final height at once, so
    // what follows does not move when it arrives. 16:9 when the dimensions are not known.
    const dimensions = (object?.metadata as { dimensions?: { width?: number; height?: number } } | undefined)
        ?.dimensions;
    const mediaAspectRatio =
        dimensions?.width && dimensions.height ? `${dimensions.width} / ${dimensions.height}` : '16 / 9';
    const isAudio = object?.metadata?.type === ContentNature.Audio && !renderFile;
    const isPdf = object?.content?.type === 'application/pdf';
    const isPreviewableAsPdfDoc = object?.content?.type ? isPreviewableAsPdf(object.content.type) : false;
    /** An Office document is shown as a PDF made from its file, which the host may keep from the reader. */
    const isShownAsOfficePdf = isPreviewableAsPdfDoc && !renderFile;
    const isCreatedOrProcessing = isCreatedOrProcessingStatus(object?.status);
    const isRecording = [ContentNature.Video, ContentNature.Audio].some((nature) => nature === object.metadata?.type);
    const hasTranscript = !!object.transcript && isRecording;

    // Check if PDF rendition exists for Office documents
    const metadata = object.metadata as DocumentMetadata;
    const firstPdfRendition = metadata?.renditions?.find((r) => r.name === PDF_RENDITION_NAME);
    const madePdf = pdfAnnotations?.madePdf;
    // The annotations are on one PDF, and there can be others, of earlier files.
    const pdfRendition =
        madePdf && madePdf.source !== firstPdfRendition?.content?.source
            ? { name: PDF_RENDITION_NAME, content: madePdf }
            : firstPdfRendition;
    const hasPdfRendition = !!pdfRendition && !renderFile;

    // Determine initial panel view: the type's default_view wins when it applies to this
    // object; otherwise fall back to the nature/MIME heuristics.
    const getInitialView = (): PanelView => {
        switch (defaultView) {
            case 'text':
                return PanelView.Text;
            case 'pdf':
                if (isPdf || isShownAsOfficePdf || hasPdfRendition) return PanelView.Pdf;
                break;
            case 'image':
                if (isImage) return PanelView.Image;
                break;
            case 'properties':
                // Properties live in the right-hand panel which is always visible; the text
                // panel shows the rendered property card for extraction-only types.
                return PanelView.Text;
            default:
                break;
        }
        if (isVideo) return PanelView.Video;
        if (isAudio) return PanelView.Audio;
        if (isImage) return PanelView.Image;
        return hasTranscript && renderFile ? PanelView.Transcript : PanelView.Text;
    };

    const groundedAvailable = useGroundedExtractionAvailable(object.id, !crossProject);
    const [chosenPanel, setCurrentPanel] = useState<PanelView>(getInitialView());
    const isGone = (chosenPanel === PanelView.Video && !isVideo) || (chosenPanel === PanelView.Audio && !isAudio);
    const currentPanel = isGone ? (hasTranscript ? PanelView.Transcript : PanelView.Text) : chosenPanel;
    const isAudioShown = isAudio && currentPanel === PanelView.Audio;
    const [hasVisitedPdfPanel, setHasVisitedPdfPanel] = useState(currentPanel === PanelView.Pdf);
    // The media views shown so far: they stay mounted (hidden) when another view is chosen.
    const [visitedViews, setVisitedViews] = useState<ReadonlySet<PanelView>>(() => new Set([currentPanel]));
    const hasVisitedFileView = [...visitedViews].some(
        (view) => view !== PanelView.Text && view !== PanelView.Transcript,
    );
    const videoViewRef = useRef<HTMLDivElement>(null);
    const audioViewRef = useRef<HTMLDivElement>(null);
    useEffect(() => {
        setVisitedViews((views) => (views.has(currentPanel) ? views : new Set([...views, currentPanel])));
        // A player hidden by another view stops playing.
        if (currentPanel !== PanelView.Video) videoViewRef.current?.querySelector('video')?.pause();
        if (currentPanel !== PanelView.Audio) audioViewRef.current?.querySelector('audio')?.pause();
    }, [currentPanel]);

    useEffect(() => {
        if (currentPanel === PanelView.Pdf) {
            setHasVisitedPdfPanel(true);
        }
    }, [currentPanel]);

    // Jump to the right panel & page when a search `_locations` badge is clicked.
    const focusedPdfPage = useMemo(
        () =>
            focusedLocation?.type === 'page' && focusedLocation.number >= 1
                ? { page: focusedLocation.number }
                : undefined,
        [focusedLocation],
    );
    useEffect(() => {
        if (!focusedLocation) return;
        if (focusedLocation.type === 'page' && (isPdf || isShownAsOfficePdf || hasPdfRendition)) {
            setCurrentPanel(PanelView.Pdf);
            setHasVisitedPdfPanel(true);
        } else if (focusedLocation.type === 'timecode' && hasTranscript) {
            setCurrentPanel(PanelView.Transcript);
        } else {
            setCurrentPanel(PanelView.Text);
        }
    }, [focusedLocation, hasTranscript, isPdf, isShownAsOfficePdf, hasPdfRendition]);

    // An annotation is on the file, also when the page opens on the text.
    const openedAnnotation = pdfAnnotations?.opened;
    useEffect(() => {
        if (openedAnnotation && (isPdf || isShownAsOfficePdf)) setCurrentPanel(PanelView.Pdf);
        else if (openedAnnotation && isImage) setCurrentPanel(PanelView.Image);
        else if (openedAnnotation && isVideo) setCurrentPanel(PanelView.Video);
        else if (openedAnnotation && isAudio) setCurrentPanel(PanelView.Audio);
    }, [openedAnnotation, isPdf, isShownAsOfficePdf, isImage, isVideo, isAudio]);

    // Text editing state
    const [isEditing, setIsEditing] = useState(false);
    const [isEditingSvg, setIsEditingSvg] = useState(false);
    const [isAnnotating, setIsAnnotating] = useState(false);
    const onAnnotatingChange = pdfAnnotations?.onEditingChange;
    const handleAnnotatingChange = useCallback(
        (isStarted: boolean) => {
            setIsAnnotating(isStarted);
            onAnnotatingChange?.(isStarted);
        },
        [onAnnotatingChange],
    );
    useEffect(() => {
        onContentEditingChange(isEditing || isEditingSvg || isAnnotating);
    }, [isEditing, isEditingSvg, isAnnotating, onContentEditingChange]);
    const canWriteContent = !!(
        !crossProject &&
        object.content?.type &&
        !object.is_locked &&
        object.user_permissions?.can_write !== false
    );
    const contentType = object.content?.type ?? '';
    const canEdit =
        canWriteContent &&
        (contentType.startsWith('text/') || contentType === 'application/json' || contentType === 'application/xml');
    const isStoredSvg =
        !!object.content?.source && contentType.split(';', 1)[0].trim().toLowerCase() === SVG_CONTENT_TYPE;
    const canEditSvg = canWriteContent && isStoredSvg;
    const textActionAccess = getDocumentTextActionAccess(canEdit, canCollaborate);

    // Use custom hooks for text loading, PDF processing, and Office conversion
    const {
        fullText,
        displayText,
        isLoading: isFetchingText,
        isCropped: isTextCropped,
        loadText: reloadText,
    } = useObjectText(object.id, object.text, loadText && !isTextLoading, object.revision?.root || object.id);
    const isLoadingText = isFetchingText || isTextLoading;

    // Only poll while the active panel can actually surface processing progress.
    const shouldPollProgress =
        (isPdf || isPreviewableAsPdfDoc) &&
        isCreatedOrProcessing &&
        (currentPanel === PanelView.Text || currentPanel === PanelView.Pdf);
    const {
        progress: pdfProgress,
        status: pdfStatus,
        isComplete: processingComplete,
        notStarted: processingNotStarted,
    } = usePdfProcessingStatus(object.id, shouldPollProgress);

    // Office document PDF conversion
    const {
        pdfUrl: officePdfUrl,
        isConverting: officePdfConverting,
        error: officePdfError,
        triggerConversion: triggerOfficePdfConversion,
    } = useOfficePdfConversion(object.id, isShownAsOfficePdf, onPdfMade);

    const latestOnPdfMade = useRef(onPdfMade);
    latestOnPdfMade.current = onPdfMade;
    const officePdfConverters = useMemo<UniversalDocumentConverter[]>(
        () => [
            {
                id: 'office-pdf-rendition',
                target: 'pdf',
                canConvert: ({ contentType, extension }) =>
                    isPreviewableAsPdfDoc ||
                    (contentType ? isPreviewableAsPdf(contentType) : false) ||
                    ['doc', 'docx', 'ppt', 'pptx'].includes(extension),
                convert: async () => {
                    const response = await client.objects.getRendition(object.id, {
                        format: MarkdownRenditionFormat.pdf,
                        generate_if_missing: true,
                        sign_url: true,
                        block_on_generation: true,
                    });

                    if (response.status === 'found' && response.renditions?.length) {
                        // Its annotations are on that PDF.
                        void latestOnPdfMade.current?.();
                        return {
                            url: response.renditions[0],
                            contentType: 'application/pdf',
                            fileName: `${object.name || 'document'}.pdf`,
                        };
                    }

                    return null;
                },
            },
        ],
        [client, isPreviewableAsPdfDoc, object.id, object.name],
    );

    // Load text once processing completes without triggering a full object refetch
    // (which would flash the page-level loading spinner).
    useEffect(() => {
        if (processingComplete && pdfStatus === WorkflowExecutionStatus.COMPLETED) {
            reloadText();
        }
    }, [processingComplete, pdfStatus, reloadText]);

    // Show processing panel when workflow is running (for both PDFs and Office documents)
    const showProcessingPanel =
        (isPdf || isPreviewableAsPdfDoc) &&
        isCreatedOrProcessing &&
        !processingComplete &&
        pdfStatus === WorkflowExecutionStatus.RUNNING;
    const showPdfPreviewPanel = currentPanel === PanelView.Pdf && !showProcessingPanel;
    const showPdfProcessingPanel =
        showProcessingPanel && (currentPanel === PanelView.Text || currentPanel === PanelView.Pdf);
    const keepPdfPreviewMounted = hasVisitedPdfPanel && !showProcessingPanel;
    const isFileView = currentPanel !== PanelView.Text && currentPanel !== PanelView.Transcript;
    const showFilePlace = isFileView && !showProcessingPanel;

    const textContainerRef = useRef<HTMLDivElement | null>(null);
    // The controls of a viewer are in the row of the views: its pages get the room of a second one.
    const [viewerHeader, setViewerHeader] = useState<HTMLDivElement | null>(null);
    /** The document opens as it is: the user asks for the annotations, or follows a link to one. */
    const [showsAnnotations, setShowsAnnotations] = useState(false);
    const viewerAnnotations = pdfAnnotations && {
        ...pdfAnnotations,
        onEditingChange: handleAnnotatingChange,
        visibility: { isShown: showsAnnotations, onChange: setShowsAnnotations },
    };
    const canAnnotate = pdfAnnotations !== undefined && !crossProject && !renderFile;
    const showsImageViewer = canAnnotate && currentPanel === PanelView.Image;
    const isPlayerShown = (isVideo && currentPanel === PanelView.Video) || isAudioShown;
    const showsComments = canAnnotate && isPlayerShown && showsAnnotations;
    // With its tools and its list, an image, a video or a sound takes the room that a PDF does.
    const isMediaSized = (isImage || isVideo) && !showsImageViewer && !showsComments;

    return (
        // A light grey surface around the views; the text itself sits on white.
        <div className="flex h-full flex-col bg-muted">
            <div className="flex shrink-0 flex-wrap items-center justify-between gap-x-2 px-3 py-1">
                <div className="flex items-center gap-2">
                    {/* Which view of the object: one choice among a few, so a segmented radio group (as in the
                        Date filter). Its bar a shade darker than the viewer's surface, the chosen view white. */}
                    <SegmentedControl label={t('store.viewLabel')}>
                        {isImage && (
                            <SegmentedOption
                                checked={currentPanel === PanelView.Image}
                                title={t('store.viewImage')}
                                onClick={() => setCurrentPanel(PanelView.Image)}
                            >
                                {t('intakePolicy.option.image')}
                            </SegmentedOption>
                        )}
                        {isVideo && (
                            <SegmentedOption
                                checked={currentPanel === PanelView.Video}
                                title={t('store.viewVideo')}
                                onClick={() => setCurrentPanel(PanelView.Video)}
                            >
                                {t('store.video')}
                            </SegmentedOption>
                        )}
                        {isAudio && (
                            <SegmentedOption
                                checked={currentPanel === PanelView.Audio}
                                title={t('store.viewAudio')}
                                onClick={() => setCurrentPanel(PanelView.Audio)}
                            >
                                {t('store.audio')}
                            </SegmentedOption>
                        )}
                        {hasTranscript && (
                            <SegmentedOption
                                checked={currentPanel === PanelView.Transcript}
                                title={t('store.viewTranscript')}
                                onClick={() => setCurrentPanel(PanelView.Transcript)}
                            >
                                {t('store.transcript')}
                            </SegmentedOption>
                        )}
                        <SegmentedOption
                            checked={currentPanel === PanelView.Text}
                            title={t('store.viewText')}
                            onClick={() => setCurrentPanel(PanelView.Text)}
                        >
                            {t('intakePolicy.option.text')}
                        </SegmentedOption>
                        {isPdf && (
                            <SegmentedOption
                                checked={currentPanel === PanelView.Pdf}
                                title={t('store.viewPdf')}
                                onClick={() => setCurrentPanel(PanelView.Pdf)}
                            >
                                {t('intakePolicy.option.pdf')}
                            </SegmentedOption>
                        )}
                        {isShownAsOfficePdf && !crossProject && (
                            <SegmentedOption
                                checked={currentPanel === PanelView.Pdf}
                                title={t('store.viewAsPdf')}
                                onClick={() => {
                                    setCurrentPanel(PanelView.Pdf);
                                    if (!pdfRendition && !officePdfUrl && !officePdfConverting) {
                                        void triggerOfficePdfConversion();
                                    }
                                }}
                                disabled={officePdfConverting}
                            >
                                {officePdfConverting ? <Spinner size="sm" /> : t('intakePolicy.option.pdf')}
                            </SegmentedOption>
                        )}
                    </SegmentedControl>
                    {/* Grounded extraction and the side-by-side MagicPDF read by id from the CURRENT
                        project, so they're hidden for cross-project (external) content in v1. Both show the file. */}
                    {!crossProject && !renderFile && (
                        <div className="flex items-center gap-1">
                            <PdfActions object={object} />
                            <GroundedActions
                                objectId={object.id}
                                available={groundedAvailable}
                                canEdit={canEditProperties}
                                refetch={refetch}
                            />
                        </div>
                    )}
                </div>
                <div
                    ref={setViewerHeader}
                    className={
                        showPdfPreviewPanel || showsImageViewer || (canAnnotate && isPlayerShown)
                            ? 'flex flex-auto'
                            : 'hidden'
                    }
                />
                {currentPanel === PanelView.Text && !showProcessingPanel && !isEditing && (
                    <TextActions
                        object={object}
                        text={displayText}
                        fullText={fullText}
                        handleCopyContent={handleCopyContent}
                        textContainerRef={textContainerRef}
                        isEditing={isEditing}
                        onToggleEdit={() => setIsEditing(true)}
                        canEdit={textActionAccess.canEdit}
                        isCollaborating={isCollaborating}
                        onToggleCollaborate={onToggleCollaborate}
                        canCollaborate={textActionAccess.canCollaborate}
                        canExport={!crossProject && !renderFile}
                    />
                )}
                {currentPanel === PanelView.Image && isStoredSvg && !crossProject && !renderFile && (
                    <div className="flex items-center gap-1">
                        <SvgSaveAsPngAction object={object} />
                        {canEditSvg && svgEditor && (
                            <SvgEditAction
                                object={object}
                                Editor={svgEditor}
                                onEditingChange={setIsEditingSvg}
                                onSaved={() => void refetch?.()}
                            />
                        )}
                    </div>
                )}
                {currentPanel === PanelView.Pdf && isShownAsOfficePdf && (pdfRendition || officePdfUrl) && (
                    <OfficePdfActions object={object} pdfRendition={pdfRendition} officePdfUrl={officePdfUrl} />
                )}
            </div>
            {/* The views, in one box whose height does not depend on the view shown: for an image or a video, the
                media's proportions (the text then scrolls within them); otherwise the room the viewer is given.
                An audio player is one line high: while it is shown, the box takes its height, not a screen of room;
                its text view takes the room again. */}
            <div
                // A page that gives the viewer a frame of its own sizes it by these (a sound: one line high).
                data-slot={isMediaSized ? 'media-view' : isAudioShown && !showsComments ? 'audio-view' : undefined}
                className={
                    isMediaSized
                        ? 'flex max-h-full w-full flex-col overflow-hidden'
                        : isAudioShown && !showsComments
                          ? 'flex w-full flex-col'
                          : 'flex min-h-0 flex-1 flex-col'
                }
                style={isMediaSized ? { aspectRatio: mediaAspectRatio } : undefined}
            >
                {/* The media views stay mounted once shown, hidden while another view is: coming back to them does
                    not load the image, the video or the sound again. A hidden player is paused. */}
                {isImage && !renderFile && visitedViews.has(PanelView.Image) && (
                    // Fills the media's box (`media-view`), like the video.
                    <div className={currentPanel === PanelView.Image ? 'size-full overflow-hidden' : 'hidden'}>
                        {crossProject ? (
                            <CrossProjectImagePanel key={object.id} object={object} resolveUrl={resolveUrl} />
                        ) : (
                            <ImagePanel
                                object={object}
                                className="size-full object-contain"
                                annotations={viewerAnnotations}
                                headerContainer={viewerHeader}
                            />
                        )}
                    </div>
                )}
                {isVideo && visitedViews.has(PanelView.Video) && (
                    // Its loader fills the same box as the video.
                    <div
                        ref={videoViewRef}
                        // Black around the picture, as a player shows it, in both themes: no theme token is black in
                        // both, so the one fixed colour of the viewer. Not with the comments: the controls are then below.
                        className={
                            currentPanel === PanelView.Video
                                ? `size-full overflow-hidden ${showsComments ? '' : 'bg-black'}`
                                : 'hidden'
                        }
                    >
                        <VideoPanel
                            object={object}
                            className="size-full"
                            annotations={crossProject ? undefined : viewerAnnotations}
                            headerContainer={viewerHeader}
                        />
                    </div>
                )}
                {isAudio && visitedViews.has(PanelView.Audio) && (
                    <div ref={audioViewRef} className={getPanelVisibility(currentPanel === PanelView.Audio)}>
                        <AudioPanel
                            object={object}
                            annotations={crossProject ? undefined : viewerAnnotations}
                            headerContainer={viewerHeader}
                        />
                    </div>
                )}
                {renderFile && (hasVisitedFileView || showFilePlace) && (
                    <div className={getPanelVisibility(showFilePlace)}>{renderFile(focusedPdfPage?.page)}</div>
                )}
                {hasTranscript && currentPanel === PanelView.Transcript && (
                    <div className={getPanelVisibility(true)}>
                        <TranscriptPanel object={object} handleCopyContent={handleCopyContent} />
                    </div>
                )}
                {isPdf && !renderFile && keepPdfPreviewMounted && (
                    <div className={getPanelVisibility(showPdfPreviewPanel)}>
                        <PdfPreviewPanel
                            object={object}
                            resolveUrl={resolveUrl}
                            goTo={focusedPdfPage}
                            headerContainer={viewerHeader}
                            annotations={viewerAnnotations}
                        />
                    </div>
                )}
                {isShownAsOfficePdf && !crossProject && keepPdfPreviewMounted && (
                    <div className={getPanelVisibility(showPdfPreviewPanel)}>
                        <OfficePdfPreviewPanel
                            object={object}
                            pdfRendition={pdfRendition}
                            officePdfUrl={officePdfUrl}
                            converters={officePdfConverters}
                            officePdfConverting={officePdfConverting}
                            officePdfError={officePdfError}
                            goTo={focusedPdfPage}
                            headerContainer={viewerHeader}
                            annotations={madePdf && viewerAnnotations}
                        />
                    </div>
                )}
                {showPdfProcessingPanel && (
                    <div className={getPanelVisibility(true)}>
                        <PdfProcessingPanel progress={pdfProgress} status={pdfStatus} />
                    </div>
                )}
                {currentPanel === PanelView.Text &&
                    !showProcessingPanel &&
                    !isEditing &&
                    isLoadingText &&
                    !displayText && (
                        <div className={getPanelVisibility(true)}>
                            <div className="flex justify-center items-center flex-1">
                                <Spinner size="lg" />
                            </div>
                        </div>
                    )}
                {currentPanel === PanelView.Text &&
                    !showProcessingPanel &&
                    !isEditing &&
                    (!isLoadingText || displayText) && (
                        <div className={getPanelVisibility(true)}>
                            <TextPanel
                                object={object}
                                text={displayText}
                                isTextCropped={isTextCropped}
                                textContainerRef={textContainerRef}
                                resolveUrl={resolveUrl}
                                processingNotStarted={processingNotStarted}
                            />
                        </div>
                    )}
                {isEditing && currentPanel === PanelView.Text && fullText != null && (
                    <TextEditorPanel
                        object={object}
                        text={fullText}
                        onClose={() => setIsEditing(false)}
                        onSaved={() => {
                            setIsEditing(false);
                            reloadText();
                            void refetch?.();
                        }}
                    />
                )}
            </div>
        </div>
    );
}

function TextActions({
    object,
    text,
    fullText,
    handleCopyContent,
    onToggleEdit,
    canEdit,
    isCollaborating,
    onToggleCollaborate,
    canCollaborate,
    canExport,
}: TextActionsProps) {
    const { client, project } = useUserSession();
    const toast = useToast();
    const { t } = useUITranslation();
    const content = object.content;
    const { renderDocument, isDownloading } = useDownloadFile({ client, toast });
    const { data: fullProject } = useFetch(
        () => (project ? client.projects.retrieve(project.id) : Promise.resolve(undefined)),
        [project?.id],
    );
    // `null` is how the setting is cleared, and it means the same thing here as an absent value: no
    // custom template, so the export falls back to the built-in one. Collapsing the two spellings at
    // the read keeps `templateObjectId` below a plain optional string.
    const pdfTemplateObjectId = fullProject?.configuration?.pdf_template_object_id ?? undefined;

    const isMarkdown = isMarkdownContentType(content?.type);
    const isDocumentEditingContent = isDocumentEditingContentType(content?.type);

    const handleExportDocument = async (format: MarkdownRenditionFormat, useDefaultTemplate?: boolean) => {
        // Prevent multiple concurrent exports
        if (isDownloading) return;

        // Show immediate feedback
        toast({
            status: 'info',
            title: t('store.preparingFormat', { format: format.toUpperCase() }),
            description: t('store.renderingDocument'),
            duration: 2000,
        });

        // For branded exports, use the project-configured template if available
        const templateObjectId = useDefaultTemplate !== false ? pdfTemplateObjectId : undefined;

        await renderDocument(object.id, {
            format,
            // i18n-ok: the name of the exported file
            title: object.name || 'document',
            useDefaultTemplate,
            templateObjectId,
        });
    };

    const handleExportDocx = () => handleExportDocument(MarkdownRenditionFormat.docx);
    const handleExportPdf = () => handleExportDocument(MarkdownRenditionFormat.pdf, false);
    const handleExportBrandedPdf = () => handleExportDocument(MarkdownRenditionFormat.pdf);

    const handleDownloadText = (e: React.MouseEvent) => {
        e.preventDefault();
        e.stopPropagation();
        if (!fullText) return;
        // Determine file extension based on content processor type
        let ext = 'txt';
        let mimeType = 'text/plain';
        if (content?.type === 'application/xml' || content?.type === 'text/xml') {
            ext = 'xml';
            mimeType = 'text/xml';
        } else if (isMarkdown) {
            ext = 'md';
            mimeType = 'text/markdown';
        }
        const blob = new Blob([fullText], { type: mimeType });
        const url = URL.createObjectURL(blob);
        const filename = `${object.name || 'document'}.${ext}`;

        // Use the download attribute with an anchor, but avoid triggering navigation
        const link = document.createElement('a');
        link.href = url;
        link.download = filename;
        link.style.display = 'none';
        // Temporarily remove from DOM event flow
        setTimeout(() => {
            link.click();
            URL.revokeObjectURL(url);
        }, 0);
    };

    return (
        <div className="flex items-center">
            <div className="flex items-center gap-2">
                {fullText && (
                    <Button
                        variant="outline"
                        size="sm"
                        title={t('store.copyText')}
                        className="aspect-square px-0"
                        onClick={() => handleCopyContent(fullText, 'text')}
                    >
                        <Copy className="size-4" />
                    </Button>
                )}
                {isDownloading ? (
                    <Button
                        variant="outline"
                        size="sm"
                        disabled
                        className="aspect-square px-0"
                        title={t('agent.download')}
                        aria-label={t('agent.download')}
                    >
                        <Spinner size="sm" />
                    </Button>
                ) : (
                    <Dropdown
                        trigger={
                            <Button
                                variant="outline"
                                size="sm"
                                disabled={!text}
                                className="aspect-square px-0"
                                title={t('agent.download')}
                                aria-label={t('agent.download')}
                            >
                                <Download className="size-4" />
                            </Button>
                        }
                    >
                        {fullText && (
                            <MenuItem onClick={handleDownloadText}>
                                <div className="flex items-center gap-2">
                                    <Download className="size-4" />
                                    {t('store.downloadText')}
                                </div>
                            </MenuItem>
                        )}
                        {isMarkdown && text && canExport && (
                            <>
                                <MenuItem onClick={handleExportDocx}>
                                    <div className="flex items-center gap-2">
                                        <Download className="size-4" />
                                        {t('store.exportAs', { format: 'DOCX' })}
                                    </div>
                                </MenuItem>
                                <MenuItem onClick={handleExportPdf}>
                                    <div className="flex items-center gap-2">
                                        <Download className="size-4" />
                                        {t('store.exportAs', { format: 'PDF' })}
                                    </div>
                                </MenuItem>
                                <MenuItem onClick={handleExportBrandedPdf}>
                                    <div className="flex items-center gap-2">
                                        <Download className="size-4" />
                                        {t('store.exportAsBrandedPdf')}
                                    </div>
                                </MenuItem>
                            </>
                        )}
                    </Dropdown>
                )}
                {fullText && (
                    <>
                        {canEdit && onToggleEdit && (
                            <SecureButton
                                permission={Permission.content_write}
                                variant="outline"
                                size="sm"
                                onClick={onToggleEdit}
                                title={t('store.editText')}
                                aria-label={t('store.editText')}
                                className="aspect-square px-0"
                            >
                                <SquarePen className="size-4" />
                            </SecureButton>
                        )}
                        {canCollaborate && onToggleCollaborate && isDocumentEditingContent && (
                            <Button
                                variant={isCollaborating ? 'primary' : 'outline'}
                                size="sm"
                                onClick={onToggleCollaborate}
                                title={t('agent.editWithAI')}
                                aria-label={t('agent.editWithAI')}
                                className="aspect-square px-0"
                            >
                                <Sparkles className="size-4" />
                            </Button>
                        )}
                    </>
                )}
            </div>
        </div>
    );
}

const TextPanel = memo((props: TextPanelProps) => {
    const { object, text, isTextCropped, textContainerRef, resolveUrl, processingNotStarted } = props;
    const { t } = useUITranslation();
    const isCreatedOrProcessing = isCreatedOrProcessingStatus(object?.status);
    const source = getTextPanelSource(object, text);

    return text ? (
        <>
            {isTextCropped && (
                <div className="px-2 py-2 bg-attention/10 border-s-4 border-attention mx-2 mb-2 rounded">
                    <div className="flex items-center gap-2 text-attention">
                        <AlertTriangle className="size-4" />
                        <span className="text-sm font-semibold">{t('store.showingFirst128K')}</span>
                    </div>
                </div>
            )}
            {/* The text on white, under the viewer's grey header. */}
            <div className="h-full overflow-auto border-t border-border bg-background" ref={textContainerRef}>
                <UniversalDocumentViewer
                    source={source}
                    className="h-full"
                    bodyClassName="overflow-auto"
                    markdownComponents={createMarkdownComponents()}
                    resolveUrl={resolveUrl}
                />
            </div>
        </>
    ) : (
        <div className="px-2">
            <div>
                {isCreatedOrProcessing
                    ? processingNotStarted
                        ? t('store.contentNotProcessed')
                        : t('store.extractingContent')
                    : t('store.noContent')}
            </div>
        </div>
    );
});

function TranscriptPanel({
    object,
    handleCopyContent,
}: {
    object: ContentObject;
    handleCopyContent: (content: string, type: 'text' | 'properties') => Promise<void>;
}) {
    const { t } = useUITranslation();
    const transcript = object.transcript;
    const transcriptText = transcript?.text;
    const segments = transcript?.segments;

    // Build full text from segments if text is not available
    const fullText = transcriptText || (segments ? segments.map((s) => s.text).join(' ') : '');

    const formatTimestamp = (seconds: number): string => {
        const hours = Math.floor(seconds / 3600);
        const minutes = Math.floor((seconds % 3600) / 60);
        const secs = Math.floor(seconds % 60);

        if (hours > 0) {
            return `${hours}:${minutes.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
        }
        return `${minutes}:${secs.toString().padStart(2, '0')}`;
    };

    return (
        <div className="flex flex-col h-full">
            <div className="flex justify-end items-center px-2 mb-2">
                {fullText && (
                    <Button
                        variant="outline"
                        size="sm"
                        className="aspect-square px-0"
                        title={t('store.copyTranscript')}
                        onClick={() => handleCopyContent(fullText, 'text')}
                    >
                        <Copy className="size-4" />
                    </Button>
                )}
            </div>
            <div className={`h-full} overflow-auto px-2`}>
                {segments && segments.length > 0 ? (
                    <div className="space-y-2" lang={getDocumentLanguage(object)}>
                        {segments.map((segment, idx) => (
                            <div key={`segment-${idx}`} className="flex gap-3 text-sm">
                                <span className="text-muted font-mono text-xs shrink-0 pt-0.5">
                                    {formatTimestamp(segment.start)}
                                    {segment.end && ` - ${formatTimestamp(segment.end)}`}
                                </span>
                                <span className="flex-1">{segment.text}</span>
                            </div>
                        ))}
                    </div>
                ) : transcriptText ? (
                    <pre
                        className="text-wrap bg-muted text-muted p-2 whitespace-pre-wrap"
                        lang={getDocumentLanguage(object)}
                    >
                        {transcriptText}
                    </pre>
                ) : (
                    <div className="text-muted">{t('store.noTranscriptAvailable')}</div>
                )}
            </div>
        </div>
    );
}

function PdfActions({ object }: { object: ContentObject }) {
    const { t } = useUITranslation();
    const [isPdfPreviewOpen, setPdfPreviewOpen] = useState(false);

    const contentProcessorType = getContentProcessorType(object);
    const hasPdfAnalysis = contentProcessorType === 'markdown';

    if (!hasPdfAnalysis) return null;

    return (
        <>
            <Button
                variant="outline"
                size="sm"
                className="aspect-square px-0"
                onClick={() => setPdfPreviewOpen(true)}
                title={t('store.sideBySideView')}
            >
                <FileSearch className="size-4" />
            </Button>
            {isPdfPreviewOpen && (
                <Portal>
                    <MagicPdfView objectId={object.id} onClose={() => setPdfPreviewOpen(false)} />
                </Portal>
            )}
        </>
    );
}

interface GroundedReviewProps {
    objectId: string;
    canEdit: boolean;
    initialOnlyNeedsReview?: boolean;
    refetch?: () => Promise<unknown>;
    onClose: () => void;
}

/**
 * The review of the document's grounded extraction, over the page. The document is read again when the review closes and
 * not at each saved field: the page shows a spinner while it reads the document, which would close the review.
 */
function GroundedReview({ objectId, canEdit, initialOnlyNeedsReview, refetch, onClose }: GroundedReviewProps) {
    const hasSaved = useRef(false);
    const isClosed = useRef(false);
    return (
        <Portal>
            <GroundedExtractionView
                objectId={objectId}
                canEdit={canEdit}
                initialOnlyNeedsReview={initialOnlyNeedsReview}
                onPropertiesUpdated={() => {
                    hasSaved.current = true;
                    // The review was closed during the save.
                    if (isClosed.current) void refetch?.();
                }}
                onClose={() => {
                    isClosed.current = true;
                    onClose();
                    if (hasSaved.current) void refetch?.();
                }}
            />
        </Portal>
    );
}

function GroundedActions({ available, ...review }: Omit<GroundedReviewProps, 'onClose'> & { available: boolean }) {
    const { t } = useUITranslation();
    const [isGroundedOpen, setGroundedOpen] = useState(false);

    if (!available) return null;

    return (
        <>
            <Button
                variant="outline"
                size="sm"
                className="aspect-square px-0"
                onClick={() => setGroundedOpen(true)}
                title={t('grounded.title')}
                aria-label={t('grounded.title')}
            >
                <ScanSearch className="size-4" />
            </Button>
            {isGroundedOpen && <GroundedReview {...review} onClose={() => setGroundedOpen(false)} />}
        </>
    );
}

function OfficePdfActions({ object, pdfRendition, officePdfUrl }: OfficePdfActionsProps) {
    const { t } = useUITranslation();
    const { client } = useUserSession();
    const toast = useToast();
    const { isDownloading, downloadFromContentSource, downloadFromUrl } = useDownloadFile({ client, toast });

    const handleDownloadPdf = () => {
        const name = `${object.name || 'document'}.pdf`;
        if (pdfRendition?.content?.source) {
            void downloadFromContentSource(pdfRendition.content.source, name);
        } else if (officePdfUrl) {
            downloadFromUrl(officePdfUrl, name);
        }
    };

    return (
        <div className="flex items-center gap-2">
            <Button
                variant="outline"
                size="sm"
                className="aspect-square px-0"
                onClick={handleDownloadPdf}
                disabled={isDownloading}
                title={t('store.downloadPdf')}
            >
                {isDownloading ? <Spinner size="sm" /> : <Download className="size-4" />}
            </Button>
        </div>
    );
}

function PdfPreviewPanel({
    object,
    resolveUrl,
    goTo,
    annotations,
    headerContainer,
}: {
    object: ContentObject;
    resolveUrl?: (source: UniversalDocumentSource, disposition: 'inline' | 'attachment') => Promise<string>;
    goTo?: { page: number };
    annotations?: PdfAnnotations;
    headerContainer: HTMLElement | null;
}) {
    if (goTo && !resolveUrl) {
        return (
            <div className="h-full">
                <SimplePdfViewer
                    object={object}
                    className="h-full"
                    goTo={goTo}
                    annotations={annotations}
                    headerContainer={headerContainer}
                />
            </div>
        );
    }

    const source: UniversalDocumentSource = {
        id: object.id,
        language: getDocumentLanguage(object),
        title: object.name,
        fileName: object.content?.name || object.name,
        contentType: object.content?.type,
        sourcePath: object.content?.source,
        version: object.content?.etag,
    };

    return (
        <div className="h-full">
            <UniversalDocumentViewer
                source={source}
                className="h-full"
                showHeader={false}
                resolveUrl={resolveUrl}
                annotations={annotations}
                pdfHeaderContainer={headerContainer}
            />
        </div>
    );
}

/**
 * Panel for displaying Office documents converted to PDF.
 * Handles the various states: converting, error, showing PDF.
 */
function OfficePdfPreviewPanel({
    object,
    pdfRendition,
    officePdfUrl,
    converters,
    officePdfConverting,
    officePdfError,
    goTo,
    headerContainer,
    annotations,
}: OfficePdfPreviewPanelProps) {
    const { t } = useUITranslation();
    if (officePdfConverting) {
        return (
            <div className="flex flex-col justify-center items-center flex-1 gap-2">
                <Spinner size="lg" />
                <span className="text-muted">{t('store.convertingToPdf')}</span>
            </div>
        );
    }

    if (officePdfError) {
        return (
            <div className="flex flex-col justify-center items-center flex-1 gap-2 text-destructive">
                <AlertTriangle className="size-8" />
                <span>{officePdfError}</span>
            </div>
        );
    }

    if (goTo && (pdfRendition?.content?.source || officePdfUrl)) {
        return (
            <div className="h-full">
                <SimplePdfViewer
                    source={pdfRendition?.content?.source}
                    url={pdfRendition?.content?.source ? undefined : officePdfUrl}
                    className="h-full"
                    language={getDocumentLanguage(object)}
                    goTo={goTo}
                    headerContainer={headerContainer}
                    annotations={annotations}
                />
            </div>
        );
    }

    if (pdfRendition?.content?.source) {
        const source: UniversalDocumentSource = {
            id: object.id,
            language: getDocumentLanguage(object),
            title: object.name,
            fileName: `${object.name || 'document'}.pdf`,
            contentType: 'application/pdf',
            sourcePath: pdfRendition.content.source,
            version: pdfRendition.content.etag,
        };

        return (
            <div className="h-full">
                <UniversalDocumentViewer
                    source={source}
                    className="h-full"
                    showHeader={false}
                    pdfHeaderContainer={headerContainer}
                    annotations={annotations}
                />
            </div>
        );
    }

    if (officePdfUrl) {
        const source: UniversalDocumentSource = {
            id: object.id,
            language: getDocumentLanguage(object),
            title: object.name,
            fileName: `${object.name || 'document'}.pdf`,
            contentType: 'application/pdf',
            url: officePdfUrl,
        };

        return (
            <div className="h-full">
                <UniversalDocumentViewer
                    source={source}
                    className="h-full"
                    showHeader={false}
                    pdfHeaderContainer={headerContainer}
                />
            </div>
        );
    }

    const source: UniversalDocumentSource = {
        id: object.id,
        language: getDocumentLanguage(object),
        title: object.name,
        fileName: object.content?.name || object.name,
        contentType: object.content?.type,
        sourcePath: object.content?.source,
        version: object.content?.etag,
    };

    return (
        <div className="h-full">
            <UniversalDocumentViewer
                source={source}
                converters={converters}
                className="h-full"
                showHeader={false}
                pdfHeaderContainer={headerContainer}
            />
        </div>
    );
}

function PdfProcessingPanel({
    progress,
    status,
}: {
    progress?: DocAnalyzerProgress;
    status?: WorkflowExecutionStatus;
}) {
    const { t } = useUITranslation();
    const statusColor = getWorkflowStatusColor(status);
    const statusName = getWorkflowStatusName(status);
    const isGroundedExtraction = progress?.phase === 'grounded_extraction';

    // Ensure percent is a valid number (handle undefined and NaN from division by zero)
    const percent = progress?.percent != null && !Number.isNaN(progress.percent) ? progress.percent : 0;

    return (
        <div className="px-4 py-4">
            {progress && (
                <div className="space-y-2">
                    <ProgressLine
                        name={isGroundedExtraction ? t('store.pagesExtracted') : t('store.pagesTranscribed')}
                        progress={progress.pages}
                    />
                    <div className="pt-2 text-sm text-muted">
                        {t('store.progressPercent', { percent })}
                        <span className="px-2">&bull;</span>
                        <span className={statusColor}>{statusName}</span>
                        {progress.started_at && (
                            <>
                                <span className="px-2">&bull;</span>
                                <span>
                                    {t('store.secondsElapsed', {
                                        seconds: ((Date.now() - progress.started_at) / 1000).toFixed(0),
                                    })}
                                </span>
                            </>
                        )}
                    </div>
                    <Progress percent={percent} />
                </div>
            )}
            {!progress && (
                <div className="flex items-center gap-2 text-muted">
                    <Spinner size="sm" />
                    <span>{t('store.loadingProcessingStatus')}</span>
                </div>
            )}
        </div>
    );
}

function ProgressLine({ name, progress }: { name: string; progress: { total: number; processed: number } }) {
    const { t } = useUITranslation();
    return (
        <div className="flex gap-2 text-sm">
            <span className="text-muted min-w-36">{name}</span>
            <span>{t('store.progressCount', { processed: progress.processed, total: progress.total })}</span>
        </div>
    );
}
