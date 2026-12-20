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
    WorkflowExecutionStatus,
} from '@vertesia/common';
import {
    Button,
    Dropdown,
    MenuItem,
    Portal,
    ResizableHandle,
    ResizablePanel,
    ResizablePanelGroup,
    Spinner,
    useFetch,
    useToast,
} from '@vertesia/ui/core';
import { useUITranslation } from '@vertesia/ui/i18n';
import { NavLink, useNavigate } from '@vertesia/ui/router';
import { useUserSession } from '@vertesia/ui/session';
import { JSONDisplay, Progress } from '@vertesia/ui/widgets';
import { AlertTriangle, Copy, Download, FileSearch, ScanSearch, Sparkles, SquarePen } from 'lucide-react';
import { memo, type RefObject, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { SendAgentMessageFn } from '../../../agent/chat/ModernAgentConversation.js';
import {
    type UniversalDocumentConverter,
    type UniversalDocumentSource,
    UniversalDocumentViewer,
} from '../../../document-viewer/UniversalDocumentViewer.js';
import { MagicPdfView } from '../../../magic-pdf';
import { GroundedExtractionView, useGroundedExtractionAvailable } from '../../../magic-pdf/GroundedExtractionView.js';
import { AudioPanel, ImagePanel, VideoPanel } from '../../../media-viewer';
import { SecureButton } from '../../../permissions/SecureButton.js';
import { getWorkflowStatusColor, getWorkflowStatusName, isPreviewableAsPdf } from '../../../utils/index.js';
import { resolveTypeCached } from '../../types/typeCatalogCache.js';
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
    /** Cross-project (external) content: hide generate-export actions (they run a workflow that would
     *  write in the owner project). Client-side download of text stays available. */
    crossProject?: boolean;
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
    pdfRendition?: { content?: { source?: string } };
    officePdfUrl?: string;
    converters: UniversalDocumentConverter[];
    officePdfConverting: boolean;
    officePdfError?: string;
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
     * An SVG editor from the host application. When set, an SVG object the user can write gets an edit
     * action that saves the result as a new version or in place.
     */
    svgEditor?: SvgEditorComponent;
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
    svgEditor,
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
                title: t('store.contentCopied', {
                    type: type === 'text' ? t('store.contentType') : t('store.properties'),
                }),
                description: t('store.successfullyCopied', { type }),
                duration: 2000,
            });
        } catch (err) {
            console.error(`Failed to copy ${type}:`, err);
            toast({
                status: 'error',
                title: t('store.copyFailed'),
                description: t('store.failedToCopy', { type }),
                duration: 5000,
            });
        }
    };

    return (
        <>
            <ResizablePanelGroup direction="horizontal" className="h-full">
                <ResizablePanel defaultSize={67} className="min-w-[100px]">
                    <DataPanel
                        object={activeObject}
                        loadText={loadText ?? false}
                        // activeObject takes the caller's text one render later: still loading until then. A newer
                        // revision opened in place has its own text and never takes the caller's.
                        isTextLoading={
                            isTextLoading ||
                            (activeObject.id === object.id &&
                                object.text !== undefined &&
                                activeObject.text === undefined)
                        }
                        handleCopyContent={handleCopyContent}
                        refetch={refetch}
                        canCollaborate={effectiveCanCollaborate}
                        isCollaborating={isCollaborating}
                        onToggleCollaborate={toggleCollaboration}
                        access={access}
                        onContentEditingChange={setIsEditingContent}
                        svgEditor={svgEditor}
                    />
                </ResizablePanel>
                <ResizableHandle withHandle />
                <ResizablePanel defaultSize={33} className="min-w-[100px]">
                    <PropertiesPanel
                        object={activeObject}
                        refetch={refetch ?? (() => Promise.resolve())}
                        handleCopyContent={handleCopyContent}
                        canEditProperties={effectiveCanEditProperties}
                        onEditingChange={setIsEditingProperties}
                    />
                </ResizablePanel>
            </ResizablePanelGroup>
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
}: {
    object: ContentObject;
    refetch: () => Promise<unknown>;
    handleCopyContent: (content: string, type: 'text' | 'properties') => Promise<void>;
    canEditProperties: boolean;
    onEditingChange: (editing: boolean) => void;
}) {
    const { t } = useUITranslation();
    const [viewCode, setViewCode] = useState(false);
    const [isPropertiesModalOpen, setPropertiesModalOpen] = useState(false);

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
                            Properties
                        </Button>
                        <Button
                            variant={`${viewCode ? 'primary' : 'ghost'}`}
                            size="sm"
                            title={t('store.viewInJsonFormat')}
                            onClick={() => setViewCode(!viewCode)}
                        >
                            JSON
                        </Button>
                    </div>
                    <div className="flex items-center gap-2">
                        {object.properties && (
                            <Button
                                variant="ghost"
                                size="sm"
                                title="Copy properties"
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
                                title="Edit properties"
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
    isCollaborating: boolean;
    onToggleCollaborate: () => void;
    access: CrossProjectAccess;
    /** Called when the user starts or stops editing the content: its text, or an SVG image. */
    onContentEditingChange: (editing: boolean) => void;
    svgEditor?: SvgEditorComponent;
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
    svgEditor,
}: DataPanelProps & { defaultView?: IntakeDefaultView }) {
    const { client } = useUserSession();
    const { t } = useUITranslation();
    const { crossProject, resolveUrl } = access;
    const isImage = object?.metadata?.type === ContentNature.Image;
    const isVideo = object?.metadata?.type === ContentNature.Video;
    const isAudio = object?.metadata?.type === ContentNature.Audio;
    const isPdf = object?.content?.type === 'application/pdf';
    const isPreviewableAsPdfDoc = object?.content?.type ? isPreviewableAsPdf(object.content.type) : false;
    const isCreatedOrProcessing = isCreatedOrProcessingStatus(object?.status);
    const hasTranscript = !!(object.transcript && (isVideo || isAudio));

    // Check if PDF rendition exists for Office documents
    const metadata = object.metadata as DocumentMetadata;
    const pdfRendition = metadata?.renditions?.find((r) => r.name === PDF_RENDITION_NAME);

    // Determine initial panel view: the type's default_view wins when it applies to this
    // object; otherwise fall back to the nature/MIME heuristics.
    const getInitialView = (): PanelView => {
        switch (defaultView) {
            case 'text':
                return PanelView.Text;
            case 'pdf':
                if (isPdf || isPreviewableAsPdfDoc || pdfRendition) return PanelView.Pdf;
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
        return PanelView.Text;
    };

    const groundedAvailable = useGroundedExtractionAvailable(object.id);
    const [currentPanel, setCurrentPanel] = useState<PanelView>(getInitialView());
    const [hasVisitedPdfPanel, setHasVisitedPdfPanel] = useState(currentPanel === PanelView.Pdf);

    // Cross-project preview URL for the image panel (ImagePanel can't reach the owner project's client,
    // so pre-resolve through the shared resolver and hand it a direct URL). PDFs resolve lazily inside
    // the document viewer via `resolveUrl`, so they don't need this. The URL expires, so it is resolved
    // each time the panel opens.
    const needsCrossProjectImage = crossProject && currentPanel === PanelView.Image;
    const { data: crossProjectFileUrl } = useFetch(
        () =>
            needsCrossProjectImage && resolveUrl
                ? resolveUrl(
                      {
                          id: object.id,
                          title: object.name,
                          fileName: object.content?.name || object.name,
                          contentType: object.content?.type,
                          sourcePath: object.content?.source,
                      },
                      'inline',
                  ).catch(() => undefined)
                : Promise.resolve(undefined),
        [needsCrossProjectImage, object.id],
    );

    useEffect(() => {
        if (currentPanel === PanelView.Pdf) {
            setHasVisitedPdfPanel(true);
        }
    }, [currentPanel]);

    // Text editing state
    const [isEditing, setIsEditing] = useState(false);
    const [isEditingSvg, setIsEditingSvg] = useState(false);
    useEffect(() => {
        onContentEditingChange(isEditing || isEditingSvg);
    }, [isEditing, isEditingSvg, onContentEditingChange]);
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
    } = useOfficePdfConversion(object.id, isPreviewableAsPdfDoc);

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

    const textContainerRef = useRef<HTMLDivElement | null>(null);

    return (
        <div className="flex flex-col h-full">
            <div className="flex justify-between items-center px-2 shrink-0">
                <div className="flex items-center gap-2 mb-2">
                    <div className="flex items-center gap-1 bg-muted p-1 rounded">
                        {isImage && (
                            <Button
                                variant={currentPanel === PanelView.Image ? 'primary' : 'ghost'}
                                size="sm"
                                title={t('store.viewImage')}
                                onClick={() => setCurrentPanel(PanelView.Image)}
                            >
                                Image
                            </Button>
                        )}
                        {isVideo && (
                            <Button
                                variant={currentPanel === PanelView.Video ? 'primary' : 'ghost'}
                                size="sm"
                                title={t('store.viewVideo')}
                                onClick={() => setCurrentPanel(PanelView.Video)}
                            >
                                Video
                            </Button>
                        )}
                        {isAudio && (
                            <Button
                                variant={currentPanel === PanelView.Audio ? 'primary' : 'ghost'}
                                size="sm"
                                title={t('store.viewAudio')}
                                onClick={() => setCurrentPanel(PanelView.Audio)}
                            >
                                Audio
                            </Button>
                        )}
                        {hasTranscript && (
                            <Button
                                variant={currentPanel === PanelView.Transcript ? 'primary' : 'ghost'}
                                size="sm"
                                title={t('store.viewTranscript')}
                                onClick={() => setCurrentPanel(PanelView.Transcript)}
                            >
                                Transcript
                            </Button>
                        )}
                        <Button
                            variant={currentPanel === PanelView.Text ? 'primary' : 'ghost'}
                            size="sm"
                            title={t('store.viewText')}
                            onClick={() => setCurrentPanel(PanelView.Text)}
                        >
                            Text
                        </Button>
                        {isPdf && (
                            <Button
                                variant={currentPanel === PanelView.Pdf ? 'primary' : 'ghost'}
                                size="sm"
                                title={t('store.viewPdf')}
                                onClick={() => setCurrentPanel(PanelView.Pdf)}
                            >
                                PDF
                            </Button>
                        )}
                        {isPreviewableAsPdfDoc && !crossProject && (
                            <Button
                                variant={currentPanel === PanelView.Pdf ? 'primary' : 'ghost'}
                                size="sm"
                                title={t('store.viewAsPdf')}
                                onClick={() => {
                                    setCurrentPanel(PanelView.Pdf);
                                    if (!pdfRendition && !officePdfUrl && !officePdfConverting) {
                                        void triggerOfficePdfConversion();
                                    }
                                }}
                                disabled={officePdfConverting}
                            >
                                {officePdfConverting ? <Spinner size="sm" /> : 'PDF'}
                            </Button>
                        )}
                    </div>
                    {/* Grounded extraction and the side-by-side MagicPDF read by id from the CURRENT
                        project, so they're hidden for cross-project (external) content in v1. */}
                    {!crossProject && (
                        <div className="flex items-center gap-1">
                            <PdfActions object={object} />
                            <GroundedActions objectId={object.id} available={groundedAvailable} />
                        </div>
                    )}
                </div>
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
                        crossProject={crossProject}
                    />
                )}
                {currentPanel === PanelView.Image && isStoredSvg && !crossProject && (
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
                {currentPanel === PanelView.Pdf && isPreviewableAsPdfDoc && (pdfRendition || officePdfUrl) && (
                    <OfficePdfActions object={object} pdfRendition={pdfRendition} officePdfUrl={officePdfUrl} />
                )}
            </div>
            {currentPanel === PanelView.Image && (
                <div className={getPanelVisibility(true)}>
                    <ImagePanel
                        object={crossProject ? undefined : object}
                        url={crossProject ? crossProjectFileUrl : undefined}
                    />
                </div>
            )}
            {currentPanel === PanelView.Video && (
                <div className={getPanelVisibility(true)}>
                    <VideoPanel object={object} />
                </div>
            )}
            {currentPanel === PanelView.Audio && (
                <div className={getPanelVisibility(true)}>
                    <AudioPanel object={object} />
                </div>
            )}
            {hasTranscript && currentPanel === PanelView.Transcript && (
                <div className={getPanelVisibility(true)}>
                    <TranscriptPanel object={object} handleCopyContent={handleCopyContent} />
                </div>
            )}
            {isPdf && keepPdfPreviewMounted && (
                <div className={getPanelVisibility(showPdfPreviewPanel)}>
                    <PdfPreviewPanel object={object} resolveUrl={resolveUrl} />
                </div>
            )}
            {isPreviewableAsPdfDoc && !crossProject && keepPdfPreviewMounted && (
                <div className={getPanelVisibility(showPdfPreviewPanel)}>
                    <OfficePdfPreviewPanel
                        object={object}
                        pdfRendition={pdfRendition}
                        officePdfUrl={officePdfUrl}
                        converters={officePdfConverters}
                        officePdfConverting={officePdfConverting}
                        officePdfError={officePdfError}
                    />
                </div>
            )}
            {showPdfProcessingPanel && (
                <div className={getPanelVisibility(true)}>
                    <PdfProcessingPanel progress={pdfProgress} status={pdfStatus} />
                </div>
            )}
            {currentPanel === PanelView.Text && !showProcessingPanel && !isEditing && isLoadingText && !displayText && (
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
    crossProject,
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
            title: `Preparing ${format.toUpperCase()}`,
            description: t('store.renderingDocument'),
            duration: 2000,
        });

        // For branded exports, use the project-configured template if available
        const templateObjectId = useDefaultTemplate !== false ? pdfTemplateObjectId : undefined;

        await renderDocument(object.id, {
            format,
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
        <div className="h-[41px] text-lg font-semibold flex justify-between items-center px-2">
            <div className="flex items-center gap-2">
                {fullText && (
                    <Button
                        variant="ghost"
                        size="sm"
                        title="Copy text"
                        onClick={() => handleCopyContent(fullText, 'text')}
                    >
                        <Copy className="size-4" />
                    </Button>
                )}
                {isDownloading ? (
                    <Button
                        variant="ghost"
                        size="sm"
                        disabled
                        className="h-8 w-8 p-0"
                        title={t('agent.download')}
                        aria-label={t('agent.download')}
                    >
                        <Spinner size="sm" />
                    </Button>
                ) : (
                    <Dropdown
                        trigger={
                            <Button
                                variant="ghost"
                                size="sm"
                                disabled={!text}
                                className="h-8 w-8 p-0"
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
                                    Download Text
                                </div>
                            </MenuItem>
                        )}
                        {isMarkdown && text && !crossProject && (
                            <>
                                <MenuItem onClick={handleExportDocx}>
                                    <div className="flex items-center gap-2">
                                        <Download className="size-4" />
                                        Export as DOCX
                                    </div>
                                </MenuItem>
                                <MenuItem onClick={handleExportPdf}>
                                    <div className="flex items-center gap-2">
                                        <Download className="size-4" />
                                        Export as PDF
                                    </div>
                                </MenuItem>
                                <MenuItem onClick={handleExportBrandedPdf}>
                                    <div className="flex items-center gap-2">
                                        <Download className="size-4" />
                                        Export as Branded PDF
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
                                variant="ghost"
                                size="sm"
                                onClick={onToggleEdit}
                                title={t('store.editText')}
                                aria-label={t('store.editText')}
                                className="h-8 w-8 p-0"
                            >
                                <SquarePen className="size-4" />
                            </SecureButton>
                        )}
                        {canCollaborate && onToggleCollaborate && isDocumentEditingContent && (
                            <Button
                                variant={isCollaborating ? 'primary' : 'ghost'}
                                size="sm"
                                onClick={onToggleCollaborate}
                                title={t('agent.editWithAI')}
                                aria-label={t('agent.editWithAI')}
                                className="h-8 w-8 p-0"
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
            <div className={`max-w-7xl px-2 h-full overflow-auto`} ref={textContainerRef}>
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
                        variant="ghost"
                        size="sm"
                        title="Copy transcript"
                        onClick={() => handleCopyContent(fullText, 'text')}
                    >
                        <Copy className="size-4" />
                    </Button>
                )}
            </div>
            <div className={`h-full} overflow-auto px-2`}>
                {segments && segments.length > 0 ? (
                    <div className="space-y-2">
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
                    <pre className="text-wrap bg-muted text-muted p-2 whitespace-pre-wrap">{transcriptText}</pre>
                ) : (
                    <div className="text-muted">{t('store.noTranscriptAvailable')}</div>
                )}
            </div>
        </div>
    );
}

function PdfActions({ object }: { object: ContentObject }) {
    const [isPdfPreviewOpen, setPdfPreviewOpen] = useState(false);

    const contentProcessorType = getContentProcessorType(object);
    const hasPdfAnalysis = contentProcessorType === 'markdown';

    if (!hasPdfAnalysis) return null;

    return (
        <>
            <Button variant="ghost" size="sm" onClick={() => setPdfPreviewOpen(true)} title="Side by side view">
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

function GroundedActions({ objectId, available }: { objectId: string; available: boolean }) {
    const { t } = useUITranslation();
    const [isGroundedOpen, setGroundedOpen] = useState(false);

    if (!available) return null;

    return (
        <>
            <Button
                variant="ghost"
                size="sm"
                onClick={() => setGroundedOpen(true)}
                title={t('grounded.title')}
                aria-label={t('grounded.title')}
            >
                <ScanSearch className="size-4" />
            </Button>
            {isGroundedOpen && (
                <Portal>
                    <GroundedExtractionView objectId={objectId} onClose={() => setGroundedOpen(false)} />
                </Portal>
            )}
        </>
    );
}

function OfficePdfActions({ object, pdfRendition, officePdfUrl }: OfficePdfActionsProps) {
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
            <Button variant="ghost" size="sm" onClick={handleDownloadPdf} disabled={isDownloading} title="Download PDF">
                {isDownloading ? <Spinner size="sm" /> : <Download className="size-4" />}
            </Button>
        </div>
    );
}

function PdfPreviewPanel({
    object,
    resolveUrl,
}: {
    object: ContentObject;
    resolveUrl?: (source: UniversalDocumentSource, disposition: 'inline' | 'attachment') => Promise<string>;
}) {
    const source: UniversalDocumentSource = {
        id: object.id,
        title: object.name,
        fileName: object.content?.name || object.name,
        contentType: object.content?.type,
        sourcePath: object.content?.source,
    };

    return (
        <div className="h-full">
            <UniversalDocumentViewer source={source} className="h-full" showHeader={false} resolveUrl={resolveUrl} />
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

    if (pdfRendition?.content?.source) {
        const source: UniversalDocumentSource = {
            id: object.id,
            title: object.name,
            fileName: `${object.name || 'document'}.pdf`,
            contentType: 'application/pdf',
            sourcePath: pdfRendition.content.source,
        };

        return (
            <div className="h-full">
                <UniversalDocumentViewer source={source} className="h-full" />
            </div>
        );
    }

    if (officePdfUrl) {
        const source: UniversalDocumentSource = {
            id: object.id,
            title: object.name,
            fileName: `${object.name || 'document'}.pdf`,
            contentType: 'application/pdf',
            url: officePdfUrl,
        };

        return (
            <div className="h-full">
                <UniversalDocumentViewer source={source} className="h-full" />
            </div>
        );
    }

    const source: UniversalDocumentSource = {
        id: object.id,
        title: object.name,
        fileName: object.content?.name || object.name,
        contentType: object.content?.type,
        sourcePath: object.content?.source,
    };

    return (
        <div className="h-full">
            <UniversalDocumentViewer source={source} converters={converters} className="h-full" />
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
                    <div className="flex flex-col gap-1">
                        <ProgressLine
                            name={isGroundedExtraction ? 'Prepare Evidence' : 'Analyze Page'}
                            progress={progress.pages}
                        />
                        {isGroundedExtraction && (
                            <>
                                <ProgressLine name="Run OCR" progress={progress.images} />
                                <ProgressLine name="Extract Grounded Data" progress={progress.tables} />
                                <ProgressLine name="Review and Annotate" progress={progress.visuals} />
                            </>
                        )}
                    </div>
                    <div className="pt-2 text-sm text-muted">
                        Progress: {percent}%<span className="px-2">&bull;</span>
                        <span className={statusColor}>{statusName}</span>
                        {progress.started_at && (
                            <>
                                <span className="px-2">&bull;</span>
                                <span>{((Date.now() - progress.started_at) / 1000).toFixed(0)} sec. elapsed</span>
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
    return (
        <div className="flex gap-2 text-sm">
            <span className="text-muted min-w-36">{name}:</span>
            <span>
                {progress.processed} of {progress.total}
            </span>
        </div>
    );
}
