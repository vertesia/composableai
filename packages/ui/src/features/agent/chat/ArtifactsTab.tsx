import { Button, Center, cn, ErrorBox, Input, Modal, ModalBody, ModalTitle, Switch, VTooltip } from '@vertesia/ui/core';
import { useUITranslation } from '@vertesia/ui/i18n';
import { useUserSession } from '@vertesia/ui/session';
import { ArtifactEditingSurface, type ArtifactSaveStatus, type MarkdownEditingAction } from '@vertesia/ui/widgets';
import {
    ArrowLeftIcon,
    CheckIcon,
    ChevronDownIcon,
    ChevronRightIcon,
    DownloadIcon,
    FileIcon,
    FolderIcon,
    FolderOpenIcon,
    Loader2Icon,
    PackageIcon,
    PenLineIcon,
    RefreshCwIcon,
    Rows3Icon,
} from 'lucide-react';
import React, { useCallback, useId, useMemo, useState } from 'react';
import type { UniversalDocumentSource } from '../../document-viewer/UniversalDocumentViewer.js';
import { type ArtifactTreeNode, useArtifacts } from './hooks/useArtifacts.js';

const UniversalDocumentViewer = React.lazy(async () => {
    const module = await import('../../document-viewer/UniversalDocumentViewer.js');
    return { default: module.UniversalDocumentViewer };
});

/** Artifact file extensions that open in the Markdown editor rather than downloading. */
const EDITABLE_ARTIFACT_EXTENSIONS = new Set(['md', 'markdown', 'mdx', 'txt']);

function isEditableArtifact(path: string): boolean {
    const extension = path.split('.').pop()?.toLowerCase();
    return extension !== undefined && EDITABLE_ARTIFACT_EXTENSIONS.has(extension);
}

// ---------------------------------------------------------------------------
// Tree node component
// ---------------------------------------------------------------------------

interface TreeNodeProps {
    node: ArtifactTreeNode;
    depth: number;
    runId: string;
    onOpen: (relativePath: string) => void;
    onDownload: (relativePath: string) => void;
    downloadingPath: string | null;
    forceExpanded?: boolean;
}
//** Convert a raw directory segment (e.g. "out_files") into a readable label ("Out Files"). */
function formatDirectoryLabel(name: string): string {
    return name.replace(/[_-]/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

function TreeNode({ node, depth, runId, onOpen, onDownload, downloadingPath, forceExpanded = false }: TreeNodeProps) {
    const { t } = useUITranslation();
    const [expanded, setExpanded] = useState(false);
    const isExpanded = forceExpanded || expanded;

    if (node.isDirectory) {
        return (
            <div className="min-w-0">
                <Button
                    variant="unstyled"
                    className="flex w-full max-w-full items-center justify-start gap-1.5 rounded px-1 py-1 text-start text-sm hover:bg-muted/30"
                    style={{ paddingInlineStart: `${depth * 14 + 4}px` }}
                    onClick={() => setExpanded((prev) => !prev)}
                    aria-expanded={isExpanded}
                >
                    {isExpanded ? (
                        <ChevronDownIcon className="size-3.5 shrink-0 text-muted" />
                    ) : (
                        <ChevronRightIcon className="size-3.5 shrink-0 text-muted cn-rtl-flip" />
                    )}
                    {isExpanded ? (
                        <FolderOpenIcon className="size-4 shrink-0 text-info" />
                    ) : (
                        <FolderIcon className="size-4 shrink-0 text-info" />
                    )}
                    <span className="min-w-0 truncate font-medium" title={node.path}>
                        {formatDirectoryLabel(node.name)}
                    </span>
                </Button>
                {isExpanded &&
                    node.children.map((child) => (
                        <TreeNode
                            key={`${runId}:${child.path}`}
                            node={child}
                            depth={depth + 1}
                            runId={runId}
                            onOpen={onOpen}
                            onDownload={onDownload}
                            downloadingPath={downloadingPath}
                            forceExpanded={forceExpanded}
                        />
                    ))}
            </div>
        );
    }

    const isDownloading = downloadingPath === node.path;

    return (
        <div className="flex min-w-0 items-center gap-1">
            <Button
                variant="unstyled"
                className="flex min-w-0 flex-1 items-center justify-start gap-1.5 rounded px-1 py-1 text-start text-sm hover:bg-muted/30"
                style={{ paddingInlineStart: `${depth * 14 + 4}px` }}
                onClick={() => onOpen(node.path)}
                title={node.path}
            >
                <span className="size-3.5 shrink-0" />
                <FileIcon className="size-4 shrink-0 text-muted" />
                <span className="min-w-0 truncate">{node.name}</span>
            </Button>
            <Button
                variant="ghost"
                size="sm"
                className="h-7 w-7 shrink-0 p-0"
                onClick={() => onDownload(node.path)}
                disabled={isDownloading}
                aria-label={t('agent.download')}
                title={t('agent.download')}
            >
                {isDownloading ? (
                    <Loader2Icon className="size-3.5 animate-spin text-info" />
                ) : (
                    <DownloadIcon className="size-3.5" />
                )}
            </Button>
        </div>
    );
}

function countTreeFiles(nodes: ArtifactTreeNode[]): number {
    return nodes.reduce((count, node) => {
        if (!node.isDirectory) {
            return count + 1;
        }
        return count + countTreeFiles(node.children);
    }, 0);
}

function filterArtifactTree(nodes: ArtifactTreeNode[], filter: string): ArtifactTreeNode[] {
    const normalizedFilter = filter.trim().toLocaleLowerCase();
    if (!normalizedFilter) {
        return nodes;
    }

    return nodes.flatMap((node) => {
        const matchesSelf = `${node.name} ${node.path}`.toLocaleLowerCase().includes(normalizedFilter);
        if (!node.isDirectory) {
            return matchesSelf ? [node] : [];
        }

        const matchingChildren = filterArtifactTree(node.children, normalizedFilter);
        if (matchesSelf) {
            return [{ ...node }];
        }
        if (matchingChildren.length > 0) {
            return [{ ...node, children: matchingChildren }];
        }
        return [];
    });
}

function downloadUrl(url: string, filename: string) {
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = filename;
    anchor.rel = 'noopener noreferrer';
    anchor.style.display = 'none';
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
}

function getArtifactContentType(path: string): string | undefined {
    const extension = path.split('.').pop()?.toLowerCase();
    switch (extension) {
        case 'css':
            return 'text/css';
        case 'gif':
            return 'image/gif';
        case 'htm':
        case 'html':
            return 'text/html';
        case 'jpeg':
        case 'jpg':
            return 'image/jpeg';
        case 'json':
            return 'application/json';
        case 'md':
        case 'markdown':
            return 'text/markdown';
        case 'pdf':
            return 'application/pdf';
        case 'png':
            return 'image/png';
        case 'svg':
            return 'image/svg+xml';
        case 'ts':
        case 'tsx':
            return 'text/typescript';
        case 'txt':
            return 'text/plain';
        case 'webp':
            return 'image/webp';
        default:
            return undefined;
    }
}

/**
 * The version of what a preview shows, from the listing: it changes when the file is rewritten, so the preview
 * loads again then and only then. A TSX or JSX preview also shows the screenshot and render metadata written next to it.
 * Without versions from the server it stays the same, and a reopened preview loads the current file.
 */
function getPreviewVersion(path: string, versions: Record<string, string>): string {
    const sandboxed = /\.[jt]sx$/i.test(path);
    const base = path.slice(0, -'.tsx'.length);
    const paths = sandboxed ? [path, `${base}.render.json`, `${base}.png`] : [path];
    return paths.map((p) => versions[p] ?? '').join(':');
}

// ---------------------------------------------------------------------------
// Main tab component
// ---------------------------------------------------------------------------

interface ArtifactsTabProps {
    runId?: string;
    refreshKey?: number;
    refreshDetails?: Record<string, unknown>;
    selectedPath?: string | null;
    onSelectedPathChange?: (path: string | null) => void;
    onSendMessage?: (message: string, inputMetadata?: Record<string, unknown>) => void;
}

interface ArtifactMarkdownEditorProps {
    runId: string;
    path: string;
    onBack: () => void;
    onDownload: (path: string) => void;
    refreshKey?: number;
    refreshDetails?: Record<string, unknown>;
    onSendMessage?: (message: string, inputMetadata?: Record<string, unknown>) => void;
}

function ArtifactMarkdownEditor({
    runId,
    path,
    onBack,
    onDownload,
    refreshKey,
    refreshDetails,
    onSendMessage,
}: ArtifactMarkdownEditorProps) {
    const { t } = useUITranslation();
    const [viewMode, setViewMode] = useState<'components' | 'document'>('components');
    const [saveStatus, setSaveStatus] = useState<ArtifactSaveStatus>('idle');

    const handleAction = (action: MarkdownEditingAction) => {
        if (!onSendMessage) return;
        const blockType = action.anchor.block_type.replaceAll('_', ' ');
        const displayMessage = action.comment?.trim() || t('agent.editedSelectionMessage', { blockType });
        onSendMessage(displayMessage, { editing_action: action });
    };

    return (
        <div className="flex h-full min-h-0 flex-col">
            <div className="flex shrink-0 items-center gap-1 border-b border-border/60 px-2 py-1">
                <Button
                    variant="ghost"
                    size="sm"
                    className="size-8 shrink-0 rounded-md p-0"
                    onClick={onBack}
                    aria-label={t('agent.backToArtifacts')}
                    title={t('agent.backToArtifacts')}
                >
                    <ArrowLeftIcon className="size-4 cn-rtl-flip" />
                </Button>
                <div className="flex min-w-0 flex-1 items-center gap-1.5">
                    <span className="truncate text-sm font-medium" title={path}>
                        {path.split('/').pop()}
                    </span>
                    {saveStatus === 'saving' ? (
                        <VTooltip description={t('agent.savingWorkingCopy')} asChild>
                            <Loader2Icon
                                className="size-3.5 shrink-0 animate-spin text-muted"
                                aria-label={t('agent.savingWorkingCopy')}
                            />
                        </VTooltip>
                    ) : saveStatus === 'saved' ? (
                        <VTooltip description={t('agent.savedToWorkingCopy')} asChild>
                            <CheckIcon
                                className="size-3.5 shrink-0 text-success"
                                aria-label={t('agent.savedToWorkingCopy')}
                            />
                        </VTooltip>
                    ) : null}
                </div>
                <div className="flex items-center gap-0.5">
                    <Button
                        variant={viewMode === 'components' ? 'primary' : 'ghost'}
                        size="sm"
                        className="size-8 shrink-0 rounded-md p-0"
                        onClick={() => setViewMode('components')}
                        aria-label={t('agent.blockMode')}
                        aria-pressed={viewMode === 'components'}
                        title={t('agent.blockMode')}
                    >
                        <Rows3Icon className="size-4" />
                    </Button>
                    <Button
                        variant={viewMode === 'document' ? 'primary' : 'ghost'}
                        size="sm"
                        className="size-8 shrink-0 rounded-md p-0"
                        onClick={() => setViewMode('document')}
                        aria-label={t('agent.editMode')}
                        aria-pressed={viewMode === 'document'}
                        title={t('agent.editMode')}
                    >
                        <PenLineIcon className="size-4" />
                    </Button>
                </div>
                <Button
                    variant="ghost"
                    size="sm"
                    className="size-8 shrink-0 rounded-md p-0"
                    onClick={() => onDownload(path)}
                    aria-label={t('agent.download')}
                    title={t('agent.download')}
                >
                    <DownloadIcon className="size-4" />
                </Button>
            </div>
            <ArtifactEditingSurface
                runId={runId}
                path={path}
                viewMode={viewMode}
                refreshKey={refreshKey}
                refreshDetails={refreshDetails}
                readOnly={!onSendMessage}
                onAction={handleAction}
                onSaveStatusChange={setSaveStatus}
                onSendMessage={onSendMessage ? (message) => onSendMessage(message) : undefined}
                className={cn(
                    'relative min-h-0 flex-1',
                    // Edit mode self-scrolls; block mode needs the surface to scroll and pad its blocks.
                    viewMode === 'document' ? 'overflow-hidden' : 'overflow-y-auto px-6 py-5',
                )}
            />
        </div>
    );
}

function ArtifactEmptyState({
    icon,
    children,
    action,
}: {
    icon?: React.ReactNode;
    children: React.ReactNode;
    action?: React.ReactNode;
}) {
    return (
        <Center className="h-full min-h-[240px] flex-col text-center text-muted">
            {icon}
            <span className="text-sm">{children}</span>
            {action}
        </Center>
    );
}

function ArtifactsTabComponent({
    runId,
    refreshKey = 0,
    refreshDetails,
    selectedPath,
    onSelectedPathChange,
    onSendMessage,
}: ArtifactsTabProps) {
    const { t } = useUITranslation();
    const { client } = useUserSession();
    const [showSystem, setShowSystem] = useState(false);
    const { tree, flatFiles, totalCount, systemHiddenCount, versions, isLoading, error, refresh } = useArtifacts(
        client,
        runId,
        refreshKey,
        showSystem,
    );
    const [downloadingPath, setDownloadingPath] = useState<string | null>(null);
    const [previewPath, setPreviewPath] = useState<string | null>(null);
    const [filterValue, setFilterValue] = useState('');
    const [internalSelectedPath, setInternalSelectedPath] = useState<string | null>(null);
    const activeSelectedPath = selectedPath === undefined ? internalSelectedPath : selectedPath;
    const setSelectedPath = useCallback(
        (path: string | null) => {
            if (selectedPath === undefined) setInternalSelectedPath(path);
            onSelectedPathChange?.(path);
        },
        [onSelectedPathChange, selectedPath],
    );
    const normalizedFilterValue = filterValue.trim();
    const filteredTree = useMemo(() => filterArtifactTree(tree, normalizedFilterValue), [tree, normalizedFilterValue]);
    const visibleFileCount = useMemo(() => countTreeFiles(filteredTree), [filteredTree]);
    const filterInputId = useId();

    const handleDownload = useCallback(
        async (relativePath: string) => {
            if (!runId) return;
            setDownloadingPath(relativePath);
            try {
                const { url } = await client.files.getArtifactDownloadUrl(runId, relativePath, 'attachment');
                downloadUrl(url, relativePath.split('/').pop() || 'artifact');
            } catch (err) {
                console.error('Failed to get artifact download URL:', err);
            } finally {
                setDownloadingPath(null);
            }
        },
        [client, runId],
    );

    const handleOpen = useCallback(
        (relativePath: string) => {
            if (isEditableArtifact(relativePath)) {
                setSelectedPath(relativePath);
                return;
            }
            setPreviewPath(relativePath);
        },
        [setSelectedPath],
    );

    const previewSource: UniversalDocumentSource | null =
        runId && previewPath
            ? {
                  title: previewPath.split('/').pop() || previewPath,
                  fileName: previewPath.split('/').pop() || previewPath,
                  contentType: getArtifactContentType(previewPath),
                  version: getPreviewVersion(previewPath, versions),
                  artifact: {
                      runId,
                      path: previewPath,
                  },
              }
            : null;

    if (!runId) {
        return (
            <ArtifactEmptyState icon={<PackageIcon className="mb-2 size-8" />}>
                {t('agent.noRunSelected')}
            </ArtifactEmptyState>
        );
    }

    if (isLoading && totalCount === 0) {
        return (
            <ArtifactEmptyState icon={<Loader2Icon className="mb-2 size-6 animate-spin" />}>
                {t('agent.loadingArtifacts')}
            </ArtifactEmptyState>
        );
    }

    if (error) {
        return (
            <div className="flex flex-col items-center justify-center p-4 text-muted w-full">
                <ErrorBox
                    title={t('agent.loadArtifactsFailed')}
                    className="w-full"
                    action={refresh}
                    actionLabel={
                        <>
                            <RefreshCwIcon className="size-3.5 me-1.5" />
                            {t('agent.retry')}
                        </>
                    }
                >
                    <span className="break-all text-muted">{error}</span> <br />
                </ErrorBox>
            </div>
        );
    }

    if (totalCount === 0) {
        return (
            <ArtifactEmptyState
                icon={<PackageIcon className="mb-2 size-8" />}
                action={
                    <Button variant="ghost" size="sm" className="mt-2" onClick={refresh}>
                        <RefreshCwIcon className="size-3.5 me-1.5" />
                        {t('agent.refresh')}
                    </Button>
                }
            >
                {t('agent.noArtifactsYet')}
            </ArtifactEmptyState>
        );
    }

    if (activeSelectedPath) {
        return (
            <ArtifactMarkdownEditor
                runId={runId}
                path={activeSelectedPath}
                refreshKey={refreshKey}
                refreshDetails={refreshDetails}
                onBack={() => setSelectedPath(null)}
                onDownload={(path) => void handleDownload(path)}
                onSendMessage={onSendMessage}
            />
        );
    }

    return (
        <div className="flex flex-col h-full">
            {/* Top bar */}
            <div className="flex shrink-0 flex-col gap-2 border-b px-3 py-2">
                <div className="flex items-center justify-between gap-2 text-xs text-muted">
                    <span>
                        {normalizedFilterValue
                            ? t('agent.artifactFilteredCount', { visible: visibleFileCount, count: flatFiles.length })
                            : t('upload.fileCount', { count: flatFiles.length })}
                        {!showSystem && systemHiddenCount > 0
                            ? ` · ${t('agent.artifactHiddenCount', { count: systemHiddenCount })}`
                            : ''}
                    </span>
                    <div className="flex items-center gap-1">
                        <Switch size="sm" value={showSystem} onChange={setShowSystem}>
                            <span className="text-xs text-muted">{t('agent.showSystemArtifacts')}</span>
                        </Switch>
                        <Button
                            variant="ghost"
                            size="sm"
                            onClick={refresh}
                            disabled={isLoading}
                            className="h-6 w-6 p-0"
                        >
                            <RefreshCwIcon className={`size-3.5 ${isLoading ? 'animate-spin' : ''}`} />
                        </Button>
                    </div>
                </div>
                <label htmlFor={filterInputId} className="sr-only">
                    {t('form.filter')}
                </label>
                <Input
                    id={filterInputId}
                    type="text"
                    role="searchbox"
                    autoComplete="off"
                    placeholder={t('store.searchPlaceholder')}
                    value={filterValue}
                    onChange={setFilterValue}
                    clearable={true}
                />
            </div>

            {/* Tree */}
            <div className="flex-1 overflow-y-auto px-3 py-2">
                {filteredTree.length > 0 ? (
                    <div className="min-w-0">
                        {filteredTree.map((node) => (
                            <TreeNode
                                key={`${runId}:${node.path}`}
                                node={node}
                                depth={0}
                                runId={runId}
                                onOpen={handleOpen}
                                onDownload={handleDownload}
                                downloadingPath={downloadingPath}
                                forceExpanded={!!normalizedFilterValue}
                            />
                        ))}
                    </div>
                ) : (
                    <div className="px-1 py-6 text-sm text-muted">
                        {!showSystem && systemHiddenCount > 0
                            ? t('agent.onlySystemArtifacts')
                            : t('agent.noContentAvailable')}
                    </div>
                )}
            </div>
            {previewSource && (
                <Modal
                    isOpen={!!previewPath}
                    onClose={() => setPreviewPath(null)}
                    size="xl"
                    className="h-[90vh] p-0"
                    description={t('agent.artifactPreview')}
                >
                    <ModalTitle show={false}>{previewSource.fileName}</ModalTitle>
                    <ModalBody className="h-full max-h-none p-0">
                        <React.Suspense
                            fallback={
                                <Center className="h-full">
                                    <Loader2Icon className="size-6 animate-spin text-muted" />
                                </Center>
                            }
                        >
                            <UniversalDocumentViewer
                                source={previewSource}
                                className="h-full"
                                showHeader
                                onDownload={() => previewPath && void handleDownload(previewPath)}
                            />
                        </React.Suspense>
                    </ModalBody>
                </Modal>
            )}
        </div>
    );
}

export const ArtifactsTab = React.memo(ArtifactsTabComponent);
