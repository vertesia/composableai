import { Badge, Button, cn } from '@vertesia/ui/core';
import { type LocaleFormat, NUMERIC_DATE_TIME, useLocaleFormat, useUITranslation } from '@vertesia/ui/i18n';
import { useUserSession } from '@vertesia/ui/session';
import { MarkdownRenderer, type MarkdownRendererProps, XMLViewer } from '@vertesia/ui/widgets';
import type { TFunction } from 'i18next';
import { AlertCircleIcon, FileIcon, ImageIcon, Loader2Icon } from 'lucide-react';
import {
    type ComponentType,
    type ReactNode,
    useCallback,
    useEffect,
    useLayoutEffect,
    useMemo,
    useRef,
    useState,
} from 'react';
import { SvgFrame } from '../media-viewer/SvgFrame.js';
import type { PdfAnnotations } from '../pdf-viewer/annotations/types.js';
import { SimplePdfViewer } from '../pdf-viewer/SimplePdfViewer.js';
import { toHtmlPreview } from './documentLanguage.js';
import { BrowserFileScope, DownloadError, isInMemoryUrl } from './useBrowserFileUrl.js';

export type UniversalDocumentRenditionTarget = 'pdf' | 'markdown' | 'text' | 'image';

export interface UniversalDocumentSource {
    id?: string;
    title?: string;
    fileName?: string;
    contentType?: string;
    url?: string;
    sourcePath?: string;
    content?: string;
    /** The language of the document, as a BCP 47 tag, for screen readers. See `getDocumentLanguage`. */
    language?: string;
    /**
     * The version of the file, such as its etag. A new value loads the file again, even at the same `url` or
     * `sourcePath`.
     */
    version?: string;
    artifact?: {
        runId: string;
        path: string;
    };
}

export interface UniversalDocumentRendition {
    url?: string;
    sourcePath?: string;
    content?: string;
    contentType?: string;
    fileName?: string;
}

export interface UniversalDocumentViewerContext {
    source: UniversalDocumentSource;
    fileName: string;
    extension: string;
    contentType?: string;
    url?: string;
    content?: string;
    isLoading: boolean;
    error: string | null;
    reload: () => void;
}

export interface UniversalDocumentRenderer {
    id: string;
    canRender: (context: UniversalDocumentViewerContext) => boolean;
    render?: (context: UniversalDocumentViewerContext) => ReactNode;
    Component?: ComponentType<{ context: UniversalDocumentViewerContext }>;
}

export interface UniversalDocumentConverterContext {
    source: UniversalDocumentSource;
    fileName: string;
    extension: string;
    contentType?: string;
    target: UniversalDocumentRenditionTarget;
}

export interface UniversalDocumentConverter {
    id: string;
    target: UniversalDocumentRenditionTarget;
    canConvert: (context: UniversalDocumentConverterContext) => boolean;
    convert: (context: UniversalDocumentConverterContext) => Promise<UniversalDocumentRendition | null>;
}

export interface UniversalDocumentViewerProps {
    source: UniversalDocumentSource;
    className?: string;
    bodyClassName?: string;
    renderers?: UniversalDocumentRenderer[];
    converters?: UniversalDocumentConverter[];
    resolveUrl?: (source: UniversalDocumentSource, disposition: 'inline' | 'attachment') => Promise<string>;
    loadText?: (source: UniversalDocumentSource) => Promise<string>;
    /**
     * @deprecated Use converters instead.
     */
    createRendition?: (
        source: UniversalDocumentSource,
        target: UniversalDocumentRenditionTarget,
    ) => Promise<UniversalDocumentRendition | null>;
    markdownComponents?: MarkdownRendererProps['components'];
    showHeader?: boolean;
    onDownload?: (source: UniversalDocumentSource) => void;
    /** The annotations of `source`, drawn when it is a PDF, and not on a PDF that was made from it. */
    annotations?: PdfAnnotations;
    /** A flex row of the host that gets the controls of the PDF viewer. `null` until it is there. */
    pdfHeaderContainer?: HTMLElement | null;
}

/** The name of the file, or an empty string when the source has none. */
function getFileName(source: UniversalDocumentSource): string {
    return (
        source.fileName ||
        source.title ||
        source.artifact?.path.split('/').pop() ||
        source.sourcePath?.split('/').pop() ||
        ''
    );
}

function getExtension(fileName: string): string {
    const cleanName = fileName.split('?')[0] || fileName;
    return cleanName.includes('.') ? cleanName.split('.').pop()?.toLowerCase() || '' : '';
}

function isPdf(context: UniversalDocumentViewerContext): boolean {
    return context.contentType === 'application/pdf' || context.extension === 'pdf';
}

function isMarkdown(context: UniversalDocumentViewerContext): boolean {
    return (
        ['md', 'markdown'].includes(context.extension) ||
        ['text/markdown', 'text/x-markdown'].includes(context.contentType || '')
    );
}

function isImage(context: UniversalDocumentViewerContext): boolean {
    return (
        context.contentType?.startsWith('image/') ||
        ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg'].includes(context.extension)
    );
}

/**
 * An SVG is read as text and shown as a document: as an image, a browser loads none of the fonts it names.
 * A given content type decides, so that an SVG's source shown as text is not drawn.
 */
function isSvg(context: UniversalDocumentViewerContext): boolean {
    const type = context.contentType?.split(';', 1)[0].trim().toLowerCase();
    return type ? type === 'image/svg+xml' : context.extension === 'svg';
}

function isHtml(context: UniversalDocumentViewerContext): boolean {
    return context.contentType === 'text/html' || ['html', 'htm'].includes(context.extension);
}

function isXml(context: UniversalDocumentViewerContext): boolean {
    return ['application/xml', 'text/xml'].includes(context.contentType || '') || context.extension === 'xml';
}

function isCodeOrText(context: UniversalDocumentViewerContext): boolean {
    return (
        context.contentType?.startsWith('text/') ||
        ['css', 'csv', 'json', 'txt', 'tsx', 'ts', 'jsx', 'js', 'xml', 'yaml', 'yml'].includes(context.extension)
    );
}

function isTsxMockupSource(context: UniversalDocumentViewerContext): boolean {
    return ['tsx', 'jsx'].includes(context.extension);
}

function canUsePdfRendition(context: UniversalDocumentViewerContext): boolean {
    return (
        ['doc', 'docx', 'ppt', 'pptx'].includes(context.extension) ||
        [
            'application/msword',
            'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
            'application/vnd.ms-powerpoint',
            'application/vnd.openxmlformats-officedocument.presentationml.presentation',
        ].includes(context.contentType || '')
    );
}

function CodeViewer({ content, extension }: { content?: string; extension: string }) {
    return (
        <pre className="h-full overflow-auto rounded-md bg-muted/10 p-3 text-xs leading-5">
            <code className={extension ? `language-${extension}` : undefined}>{content || ''}</code>
        </pre>
    );
}

function EmptyState({ message }: { message: string }) {
    return (
        <div className="flex h-full min-h-64 flex-col items-center justify-center gap-2 text-muted">
            <FileIcon className="size-8" />
            <span className="text-sm">{message}</span>
        </div>
    );
}

function renderWithCustomRenderer(
    renderer: UniversalDocumentRenderer,
    context: UniversalDocumentViewerContext,
): ReactNode {
    if (renderer.Component) {
        const RendererComponent = renderer.Component;
        return <RendererComponent context={context} />;
    }
    return renderer.render?.(context) ?? null;
}

interface TsxRenderMetadata {
    ok?: boolean;
    source_artifact?: string;
    screenshot_artifact?: string;
    rendered_at?: string;
    viewport?: {
        width?: number;
        height?: number;
    };
    dependencies_reused?: boolean;
    status?: number;
    title?: string;
    console_errors?: unknown[];
    page_errors?: unknown[];
    failed_requests?: unknown[];
    bad_responses?: unknown[];
    timings_ms?: Record<string, unknown>;
    error?: unknown;
}

/** What a load failed with. Its text is made where it is shown, in the language of the page. */
interface LoadFailure {
    cause: unknown;
}

class FileResponseError extends Error {
    constructor(
        readonly fileName: string,
        readonly statusText: string,
    ) {
        super(`Failed to load ${fileName}: ${statusText}`);
    }
}

function failureText(t: TFunction, { cause }: LoadFailure, fallback: string): string {
    if (cause instanceof FileResponseError) {
        return t('documentViewer.failedToLoad', { fileName: cause.fileName, reason: cause.statusText });
    }
    if (cause instanceof DownloadError) return t('documentViewer.downloadFailed', { status: cause.status });
    return cause instanceof Error ? cause.message : fallback;
}

interface TsxSandboxPreviewState {
    isLoading: boolean;
    imageUrl?: string;
    metadata?: TsxRenderMetadata;
    previewFailure?: LoadFailure;
    metadataFailure?: LoadFailure;
}

function replaceExtension(path: string, nextExtension: string): string {
    return path.includes('.') ? path.replace(/\.[^/.]+$/, nextExtension) : `${path}${nextExtension}`;
}

function fileNameFromPath(path: string): string {
    return path.split('/').pop() || path;
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : undefined;
}

function asNumber(value: unknown): number | undefined {
    return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function formatDuration(ms: number | undefined, { formatNumber }: LocaleFormat): string | undefined {
    if (ms === undefined) return undefined;
    if (ms < 1000) return `${formatNumber(Math.round(ms))} ms`;
    const digits = ms < 10000 ? 1 : 0;
    return `${formatNumber(ms / 1000, { minimumFractionDigits: digits, maximumFractionDigits: digits })} s`;
}

function countItems(value: unknown): number {
    return Array.isArray(value) ? value.length : 0;
}

function parseTsxRenderMetadata(text: string): TsxRenderMetadata | undefined {
    try {
        const parsed = JSON.parse(text) as unknown;
        const record = asRecord(parsed);
        if (!record) return undefined;
        const viewport = asRecord(record.viewport);
        return {
            ok: typeof record.ok === 'boolean' ? record.ok : undefined,
            source_artifact: typeof record.source_artifact === 'string' ? record.source_artifact : undefined,
            screenshot_artifact:
                typeof record.screenshot_artifact === 'string' ? record.screenshot_artifact : undefined,
            rendered_at: typeof record.rendered_at === 'string' ? record.rendered_at : undefined,
            viewport: viewport
                ? {
                      width: asNumber(viewport.width),
                      height: asNumber(viewport.height),
                  }
                : undefined,
            dependencies_reused:
                typeof record.dependencies_reused === 'boolean' ? record.dependencies_reused : undefined,
            status: asNumber(record.status),
            title: typeof record.title === 'string' ? record.title : undefined,
            console_errors: Array.isArray(record.console_errors) ? record.console_errors : undefined,
            page_errors: Array.isArray(record.page_errors) ? record.page_errors : undefined,
            failed_requests: Array.isArray(record.failed_requests) ? record.failed_requests : undefined,
            bad_responses: Array.isArray(record.bad_responses) ? record.bad_responses : undefined,
            timings_ms: asRecord(record.timings_ms),
            error: record.error,
        };
    } catch {
        return undefined;
    }
}

async function fetchText(url: string, fileName: string): Promise<string> {
    const response = await fetch(url);
    if (!response.ok) {
        throw new FileResponseError(fileName, response.statusText);
    }
    return response.text();
}

function resolveScreenshotPath({
    metadata,
    sourcePath,
    fallbackPath,
    artifactMode,
}: {
    metadata?: TsxRenderMetadata;
    sourcePath: string;
    fallbackPath: string;
    artifactMode: boolean;
}): string {
    const screenshotArtifact = metadata?.screenshot_artifact?.replace(/^\/+/, '');
    if (!screenshotArtifact) return fallbackPath;
    if (artifactMode) return screenshotArtifact;

    const sourceArtifact = metadata?.source_artifact?.replace(/^\/+/, '');
    const normalizedSourcePath = sourcePath.replace(/^\/+/, '');
    if (sourceArtifact && normalizedSourcePath.endsWith(sourceArtifact)) {
        const storageRoot = normalizedSourcePath.slice(0, -sourceArtifact.length).replace(/\/+$/, '');
        return storageRoot ? `${storageRoot}/${screenshotArtifact}` : screenshotArtifact;
    }

    const sourceDir = normalizedSourcePath.includes('/')
        ? normalizedSourcePath.slice(0, normalizedSourcePath.lastIndexOf('/') + 1)
        : '';
    return sourceDir ? `${sourceDir}${fileNameFromPath(screenshotArtifact)}` : fallbackPath;
}

function TsxRenderDetails({ metadata }: { metadata?: TsxRenderMetadata }) {
    const { t } = useUITranslation();
    const format = useLocaleFormat();
    if (!metadata) return null;

    const totalMs = asNumber(metadata.timings_ms?.total_before_cleanup);
    const issueCount =
        countItems(metadata.console_errors) +
        countItems(metadata.page_errors) +
        countItems(metadata.failed_requests) +
        countItems(metadata.bad_responses);

    return (
        <div className="grid gap-2 border-b p-3 text-xs">
            <div className="flex flex-wrap items-center gap-2">
                {metadata.ok !== undefined && (
                    <Badge variant={metadata.ok ? 'success' : 'destructive'}>
                        {metadata.ok ? t('documentViewer.renderOk') : t('documentViewer.renderFailed')}
                    </Badge>
                )}
                {metadata.dependencies_reused !== undefined && (
                    <Badge variant={metadata.dependencies_reused ? 'info' : 'secondary'}>
                        {metadata.dependencies_reused
                            ? t('documentViewer.depsReused')
                            : t('documentViewer.depsInstalled')}
                    </Badge>
                )}
                {metadata.status && (
                    <Badge variant="secondary" translate="no">
                        HTTP {metadata.status}
                    </Badge>
                )}
                {issueCount > 0 && (
                    <Badge variant="attention">{t('documentViewer.browserIssues', { count: issueCount })}</Badge>
                )}
            </div>
            <div className="grid gap-1 text-muted sm:grid-cols-2">
                {metadata.viewport?.width && metadata.viewport.height && (
                    <div>
                        {t('documentViewer.viewport', {
                            width: metadata.viewport.width,
                            height: metadata.viewport.height,
                        })}
                    </div>
                )}
                {totalMs !== undefined && (
                    <div>{t('documentViewer.renderDuration', { duration: formatDuration(totalMs, format) })}</div>
                )}
                {metadata.rendered_at && (
                    <div>
                        {t('documentViewer.renderedAt', {
                            date: format.formatDateTime(metadata.rendered_at, NUMERIC_DATE_TIME),
                        })}
                    </div>
                )}
                {metadata.title && (
                    <div className="truncate">{t('documentViewer.pageTitle', { title: metadata.title })}</div>
                )}
            </div>
            {typeof metadata.error === 'string' && <div className="text-destructive">{metadata.error}</div>}
        </div>
    );
}

function TsxSandboxRenderPreview({ context }: { context: UniversalDocumentViewerContext }) {
    const { t } = useUITranslation();
    const { formatDateTime } = useLocaleFormat();
    const { client } = useUserSession();
    const runId = context.source.artifact?.runId;
    const sourcePath = context.source.artifact?.path || context.source.sourcePath;
    const code = context.content || '';
    const [state, setState] = useState<TsxSandboxPreviewState>({ isLoading: false });

    // Keyed on the run and path, not on the source object: a rerender of the viewer must not download them again.
    useEffect(() => {
        if (!sourcePath) {
            setState({ isLoading: false });
            return;
        }
        const currentSourcePath: string = sourcePath;

        let cancelled = false;
        const files = new BrowserFileScope(client.files);
        const pngPath = replaceExtension(currentSourcePath, '.png');
        const metadataPath = replaceExtension(currentSourcePath, '.render.json');

        async function getRelatedUrl(path: string) {
            const result = runId
                ? await client.files.getArtifactDownloadUrl(runId, path, 'inline')
                : await client.files.getDownloadUrl(path, fileNameFromPath(path), 'inline');
            return files.resolve(result);
        }

        async function loadPreview() {
            setState({ isLoading: true });

            let metadata: TsxRenderMetadata | undefined;
            let metadataFailure: LoadFailure | undefined;
            let imagePath = pngPath;

            try {
                const metadataUrl = await getRelatedUrl(metadataPath);
                metadata = parseTsxRenderMetadata(await fetchText(metadataUrl, fileNameFromPath(metadataPath)));
                imagePath = resolveScreenshotPath({
                    metadata,
                    sourcePath: currentSourcePath,
                    fallbackPath: pngPath,
                    artifactMode: !!runId,
                });
            } catch (err: unknown) {
                metadataFailure = { cause: err };
            }

            let imageUrl: string | undefined;
            let previewFailure: LoadFailure | undefined;
            try {
                imageUrl = await getRelatedUrl(imagePath);
            } catch (err: unknown) {
                previewFailure = { cause: err };
            }

            if (!cancelled) {
                setState({
                    isLoading: false,
                    imageUrl,
                    metadata,
                    metadataFailure,
                    previewFailure,
                });
            }
        }

        void loadPreview();
        return () => {
            cancelled = true;
            files.dispose();
        };
    }, [client, runId, sourcePath]);

    let lookupError: string | undefined;
    if (!sourcePath) {
        lookupError = t('documentViewer.previewLookup', { reason: t('documentViewer.noSourcePath') });
    } else if (state.previewFailure) {
        const reason = failureText(t, state.previewFailure, t('documentViewer.renderImageUnavailable'));
        lookupError = t('documentViewer.previewLookup', { reason });
    } else if (state.metadataFailure) {
        const reason = failureText(t, state.metadataFailure, t('documentViewer.renderMetadataUnavailable'));
        lookupError = t('documentViewer.metadataLookup', { reason });
    }

    return (
        <div className="flex h-full min-h-0 flex-col">
            <div className="flex min-h-10 flex-wrap items-center gap-2 border-b px-3 py-2 text-sm">
                <ImageIcon className="size-4 text-info" />
                <span className="font-medium">{t('documentViewer.sandboxRender')}</span>
                {state.isLoading ? (
                    <Badge variant="secondary">{t('documentViewer.renderLoading')}</Badge>
                ) : state.imageUrl ? (
                    <Badge variant="success">{t('documentViewer.pngPreview')}</Badge>
                ) : (
                    <Badge variant="attention">{t('documentViewer.sourceOnly')}</Badge>
                )}
                {state.metadata?.rendered_at && (
                    <span className="text-xs text-muted">
                        {formatDateTime(state.metadata.rendered_at, NUMERIC_DATE_TIME)}
                    </span>
                )}
            </div>

            {state.isLoading ? (
                <div className="flex h-full min-h-64 items-center justify-center gap-2 text-muted">
                    <Loader2Icon className="size-5 animate-spin" />
                    <span className="text-sm">{t('documentViewer.loadingSandboxRender')}</span>
                </div>
            ) : state.imageUrl ? (
                <div className="grid min-h-0 flex-1 xl:grid-cols-[minmax(0,1fr)_minmax(24rem,0.7fr)]">
                    <div className="flex min-h-0 items-center justify-center overflow-auto bg-muted/10 p-3">
                        <img
                            src={state.imageUrl}
                            alt={t('documentViewer.sandboxRenderAlt', { fileName: context.fileName })}
                            className="max-h-full max-w-full rounded-md object-contain"
                        />
                    </div>
                    <div className="min-h-0 overflow-auto border-t xl:border-s xl:border-t-0">
                        <TsxRenderDetails metadata={state.metadata} />
                        <div className="p-3">
                            <CodeViewer content={code} extension={context.extension} />
                        </div>
                    </div>
                </div>
            ) : (
                <div className="grid min-h-0 flex-1 grid-rows-[auto_minmax(0,1fr)]">
                    <div className="border-b px-3 py-2 text-xs text-muted">
                        {t('documentViewer.noSandboxRender')}
                        {lookupError && <span className="ms-1">{lookupError}</span>}
                    </div>
                    <div className="min-h-0 overflow-auto p-3">
                        <TsxRenderDetails metadata={state.metadata} />
                        <CodeViewer content={code} extension={context.extension} />
                    </div>
                </div>
            )}
        </div>
    );
}

/**
 * A signed URL that a renderer fails to open this soon after it was resolved has not expired: a new one would fail
 * the same way.
 */
const MIN_URL_AGE_FOR_REFRESH_MS = 60_000;

type LoadPlan =
    | { kind: 'rendition'; converter?: UniversalDocumentConverter }
    | { kind: 'text' }
    | { kind: 'url' }
    | { kind: 'none' };

/** What the viewer loads for a source, decided from the source alone and not from what an earlier load returned. */
function getLoadPlan(
    context: UniversalDocumentViewerContext,
    renderers: UniversalDocumentRenderer[],
    converters: UniversalDocumentConverter[],
    hasCreateRendition: boolean,
): LoadPlan {
    if (renderers.some((renderer) => renderer.canRender(context))) return { kind: 'none' };
    if (!context.url) {
        const converterContext: UniversalDocumentConverterContext = {
            source: context.source,
            fileName: context.fileName,
            extension: context.extension,
            contentType: context.source.contentType,
            target: 'pdf',
        };
        const converter = converters.find((item) => item.target === 'pdf' && item.canConvert(converterContext));
        if (converter || (hasCreateRendition && canUsePdfRendition(context))) return { kind: 'rendition', converter };
    }
    if (isSvg(context) || isMarkdown(context) || isHtml(context) || isXml(context) || isCodeOrText(context)) {
        return { kind: 'text' };
    }
    if (isPdf(context) || isImage(context)) return { kind: 'url' };
    return { kind: 'none' };
}

/**
 * The values that decide what the viewer loads. Callers build a new source object and resolver on every render, so
 * only a change of one of these loads the document again. JSON keeps empty text (`""`) apart from no text (`null`),
 * which means "fetch the file".
 */
function getLoadKey(source: UniversalDocumentSource, fileName: string, plan: LoadPlan): string {
    return JSON.stringify([
        plan.kind,
        plan.kind === 'rendition' ? (plan.converter?.id ?? null) : null,
        source.id ?? null,
        fileName,
        source.fileName ?? null,
        source.contentType ?? null,
        source.url ?? null,
        source.sourcePath ?? null,
        source.artifact?.runId ?? null,
        source.artifact?.path ?? null,
        source.version ?? null,
        source.content ?? null,
    ]);
}

interface ResolvedUrl {
    url: string;
    at: number;
    /** Whether resolving again can return a new URL: not for a URL the caller gave as it is. */
    refreshable: boolean;
}

export function UniversalDocumentViewer({
    source,
    className,
    bodyClassName,
    renderers = [],
    converters = [],
    resolveUrl,
    loadText,
    createRendition,
    markdownComponents,
    showHeader = false,
    onDownload,
    annotations,
    pdfHeaderContainer,
}: UniversalDocumentViewerProps) {
    const { client } = useUserSession();
    const { t } = useUITranslation();
    const sourceName = getFileName(source);
    const fileName = sourceName || t('agent.document');
    const extension = getExtension(fileName);
    const [refreshKey, setRefreshKey] = useState(0);
    const reload = useCallback(() => setRefreshKey((key) => key + 1), []);
    const resolved = useRef<ResolvedUrl | undefined>(undefined);

    const plan = getLoadPlan(
        {
            source,
            fileName,
            extension,
            contentType: source.contentType,
            url: source.url,
            content: source.content,
            isLoading: false,
            error: null,
            reload,
        },
        renderers,
        converters,
        !!createRendition,
    );
    // Not with the translated name of a file without one: a change of language does not load it again.
    const loadKey = getLoadKey(source, sourceName, plan);
    // A URL to load is not shown before its load: it may be a download ticket, which an element would request
    // without the user's credential.
    const [url, setUrl] = useState(plan.kind === 'url' ? undefined : source.url);
    const [content, setContent] = useState(source.content);
    const [rendition, setRendition] = useState<UniversalDocumentRendition | null>(null);
    const [isLoading, setIsLoading] = useState(plan.kind !== 'none');
    const [failure, setFailure] = useState<LoadFailure | 'open' | null>(null);
    // Counts completed loads. A renderer starts again for each one, even when the new version has the same URL.
    const [loadCount, setLoadCount] = useState(0);

    // A load reads the props of the render that started it, but does not start again when only their identity changes.
    const latest = useRef({ source, fileName, extension, plan, resolveUrl, loadText, createRendition });
    useLayoutEffect(() => {
        latest.current = { source, fileName, extension, plan, resolveUrl, loadText, createRendition };
    });

    useEffect(() => {
        // A reload, or a renderer finding that its signed URL expired, loads the same key again.
        void refreshKey;
        void loadKey;
        const {
            source: currentSource,
            fileName: currentFileName,
            extension: currentExtension,
            plan: currentPlan,
            resolveUrl: customResolveUrl,
            loadText: customLoadText,
            createRendition: legacyCreateRendition,
        } = latest.current;
        let cancelled = false;
        // Every file this load downloads is released when the next load replaces it, or when the viewer closes.
        const files = new BrowserFileScope(client.files);
        resolved.current = undefined;
        setFailure(null);
        setUrl(currentPlan.kind === 'url' ? undefined : currentSource.url);
        setContent(currentSource.content);
        setRendition(null);

        async function resolveDocumentUrl(): Promise<string> {
            // A custom resolver returns a bare URL, which may be a download ticket that only the client can fetch.
            if (customResolveUrl) {
                const resolvedUrl = (await customResolveUrl(currentSource, 'inline')) ?? '';
                return files.resolve({ url: resolvedUrl, mime_type: currentSource.contentType });
            }
            if (currentSource.url) return files.resolve({ url: currentSource.url });
            if (currentSource.artifact) {
                const result = await client.files.getArtifactDownloadUrl(
                    currentSource.artifact.runId,
                    currentSource.artifact.path,
                    'inline',
                );
                return files.resolve(result);
            }
            if (currentSource.sourcePath) {
                const result = await client.files.getDownloadUrl(
                    currentSource.sourcePath,
                    currentSource.fileName,
                    'inline',
                );
                return files.resolve(result);
            }
            return '';
        }

        async function loadDocumentText(): Promise<string> {
            if (customLoadText) return customLoadText(currentSource);
            if (currentSource.content !== undefined) return currentSource.content;
            const resolvedUrl = await resolveDocumentUrl();
            if (!resolvedUrl) return '';
            return fetchText(resolvedUrl, currentFileName);
        }

        function keepResolved(resolvedUrl: string, refreshable: boolean) {
            resolved.current = { url: resolvedUrl, at: Date.now(), refreshable };
        }

        async function load() {
            if (currentPlan.kind === 'none') {
                // A load this one replaced may have left the viewer loading.
                setIsLoading(false);
                return;
            }
            setIsLoading(true);
            try {
                if (currentPlan.kind === 'rendition') {
                    const result = currentPlan.converter
                        ? await currentPlan.converter.convert({
                              source: currentSource,
                              fileName: currentFileName,
                              extension: currentExtension,
                              contentType: currentSource.contentType,
                              target: 'pdf',
                          })
                        : await legacyCreateRendition?.(currentSource, 'pdf');
                    const renditionUrl = result?.url ? await files.resolve({ url: result.url }) : undefined;
                    if (cancelled) return;
                    if (renditionUrl) keepResolved(renditionUrl, true);
                    setRendition(result ? { ...result, url: renditionUrl ?? result.url } : null);
                    return;
                }

                if (currentPlan.kind === 'text') {
                    const result = await loadDocumentText();
                    if (!cancelled) setContent(result);
                    return;
                }

                const result = await resolveDocumentUrl();
                if (cancelled) return;
                keepResolved(result, !!customResolveUrl || !currentSource.url);
                setUrl(result);
            } catch (err: unknown) {
                if (!cancelled) setFailure({ cause: err });
            } finally {
                if (!cancelled) {
                    setIsLoading(false);
                    setLoadCount((count) => count + 1);
                }
            }
        }

        void load();
        return () => {
            cancelled = true;
            files.dispose();
        };
    }, [client, loadKey, refreshKey]);

    /**
     * A renderer could not open the URL. A signed URL expires (after about 15 minutes on GCS), and a renderer that
     * mounts again later fetches it again: resolve a new one. Not for a file in memory, which does not expire, nor for
     * a URL resolved moments ago: show the error and let the user retry.
     */
    const onRenderError = useCallback(
        (failedUrl: string | undefined) => {
            const current = resolved.current;
            if (!current || current.url !== failedUrl) return;
            resolved.current = undefined;
            const expired =
                current.refreshable &&
                !isInMemoryUrl(failedUrl) &&
                Date.now() - current.at >= MIN_URL_AGE_FOR_REFRESH_MS;
            if (expired) reload();
            else setFailure('open');
        },
        [reload],
    );

    let error: string | null = null;
    if (failure === 'open') error = t('documentViewer.failedToOpen', { fileName });
    else if (failure) error = failureText(t, failure, t('store.failedToLoadDocument'));

    // With nothing to load, the source is what is shown, from the render where it changes: the state still holds the
    // previous source until the load effect runs, and a renderer mounting with it would open that one.
    const nothingToLoad = plan.kind === 'none';
    const context: UniversalDocumentViewerContext = {
        source,
        fileName,
        extension,
        url: nothingToLoad ? source.url : rendition?.url || url,
        content: nothingToLoad ? source.content : rendition?.content || content,
        contentType: rendition?.contentType || source.contentType,
        isLoading,
        error,
        reload,
    };
    const selectedCustomRenderer = renderers.find((renderer) => renderer.canRender(context));

    // A renderer starts again for each completed load. With nothing to load, it starts again for each new version of
    // the source and each reload instead.
    const bodyKey = nothingToLoad ? `${loadKey}:${refreshKey}` : `load:${loadCount}`;
    let body: ReactNode;
    // Set where `body` is the document itself: a message, or the controls of a viewer, are in the language of the page.
    let bodyLanguage: string | undefined;
    if (isLoading) {
        body = (
            <div className="flex h-full min-h-64 items-center justify-center gap-2 text-muted">
                <Loader2Icon className="size-5 animate-spin" />
                <span className="text-sm">{t('documentViewer.loadingPreview')}</span>
            </div>
        );
    } else if (error) {
        body = (
            <div className="flex h-full min-h-64 flex-col items-center justify-center gap-2 text-destructive">
                <AlertCircleIcon className="size-7" />
                <span className="max-w-xl text-center text-sm">{error}</span>
                <Button variant="outline" size="sm" onClick={context.reload}>
                    {t('agent.retry')}
                </Button>
            </div>
        );
    } else if (selectedCustomRenderer) {
        body = renderWithCustomRenderer(selectedCustomRenderer, context);
        bodyLanguage = source.language;
    } else if ((isPdf(context) || rendition?.contentType === 'application/pdf') && context.url) {
        body = (
            <SimplePdfViewer
                url={context.url}
                language={source.language}
                className="h-full"
                annotations={rendition ? undefined : annotations}
                headerContainer={pdfHeaderContainer}
                onLoadError={() => onRenderError(context.url)}
            />
        );
    } else if (isSvg(context) && context.content !== undefined) {
        body = <SvgDocumentPreview xml={context.content} fileName={fileName} />;
        bodyLanguage = source.language;
    } else if (isImage(context) && context.url) {
        body = (
            <div className="flex h-full min-h-0 items-center justify-center overflow-auto bg-muted/10 p-3">
                <img
                    src={context.url}
                    alt={fileName}
                    className="max-h-full max-w-full rounded-md object-contain"
                    onError={() => onRenderError(context.url)}
                />
            </div>
        );
    } else if (isMarkdown(context)) {
        bodyLanguage = source.language;
        body = (
            <div className="vprose prose prose-sm max-w-none px-5 py-4">
                <MarkdownRenderer artifactRunId={source.artifact?.runId} components={markdownComponents}>
                    {context.content || ''}
                </MarkdownRenderer>
            </div>
        );
    } else if (isHtml(context)) {
        body = (
            <iframe
                title={fileName}
                className="h-full min-h-96 w-full bg-white"
                sandbox=""
                srcDoc={toHtmlPreview(context.content || '', source.language)}
            />
        );
    } else if (isXml(context)) {
        bodyLanguage = source.language;
        body = (
            <div className="px-4 py-2">
                <XMLViewer xml={context.content || ''} collapsible />
            </div>
        );
    } else if (isTsxMockupSource(context)) {
        body = <TsxSandboxRenderPreview context={context} />;
    } else if (isCodeOrText(context)) {
        body = <CodeViewer content={context.content} extension={extension} />;
        bodyLanguage = source.language;
    } else if (canUsePdfRendition(context) && plan.kind !== 'rendition') {
        body = <EmptyState message={t('documentViewer.needsPdfRendition')} />;
    } else {
        body = <EmptyState message={t('documentViewer.previewUnavailable')} />;
    }

    return (
        <div className={cn('flex h-full min-h-0 flex-col overflow-hidden', className)}>
            {showHeader && (
                <div className="flex min-h-10 items-center justify-between gap-3 border-b py-2 ps-3 pe-16">
                    <div className="min-w-0">
                        <div className="truncate text-sm font-medium" title={fileName}>
                            {fileName}
                        </div>
                        {context.contentType && (
                            <div className="truncate text-xs text-muted">{context.contentType}</div>
                        )}
                    </div>
                    {onDownload && (
                        <Button variant="outline" size="sm" onClick={() => onDownload(source)}>
                            {t('pdf.download')}
                        </Button>
                    )}
                </div>
            )}
            <div key={bodyKey} lang={bodyLanguage} className={cn('min-h-0 flex-1 overflow-auto', bodyClassName)}>
                {body}
            </div>
        </div>
    );
}

/** An SVG drawn as a document, or as a plain image when it is not one `SvgFrame` can show. */
function SvgDocumentPreview({ xml, fileName }: { xml: string; fileName: string }) {
    const [unusable, setUnusable] = useState(false);
    const onError = useCallback(() => setUnusable(true), []);
    const imageUrl = useMemo(
        () => (unusable ? URL.createObjectURL(new Blob([xml], { type: 'image/svg+xml' })) : undefined),
        [unusable, xml],
    );
    useEffect(() => () => (imageUrl ? URL.revokeObjectURL(imageUrl) : undefined), [imageUrl]);
    return (
        <div className="flex h-full min-h-0 items-center justify-center overflow-auto bg-muted/10 p-3">
            {imageUrl ? (
                <img src={imageUrl} alt={fileName} className="max-h-full max-w-full rounded-md object-contain" />
            ) : (
                <SvgFrame xml={xml} title={fileName} className="max-h-full rounded-md" onError={onError} />
            )}
        </div>
    );
}
