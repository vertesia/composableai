import type { VertesiaClient } from '@vertesia/client';
import { type ConversationFile, type ConversationFileRef, FileProcessingStatus } from '@vertesia/common';
import { i18nInstance, NAMESPACE } from '@vertesia/ui/i18n';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { conversationFileArtifactPath, conversationFileName } from '../conversationFileName';

export interface UseFileProcessingResult {
    processingFiles: Map<string, ConversationFile>;
    hasProcessingFiles: boolean;
    handleFileUpload: (files: File[]) => Promise<void>;
    removeProcessingFile: (fileId: string) => Promise<void>;
    clearProcessingFiles: () => void;
}

type ToastFn = (opts: {
    status: 'success' | 'error' | 'warning' | 'info';
    title: string;
    description?: string;
    duration?: number;
}) => void;

type LocalConversationFile = ConversationFile & { preview_url?: string };

const sendSignalDirectly = (sendSignal: () => Promise<unknown>): Promise<unknown> => sendSignal();

function isPreviewableImage(file: File): boolean {
    return file.type.startsWith('image/');
}

function createPreviewUrl(file: File): string | undefined {
    if (!isPreviewableImage(file) || typeof URL === 'undefined' || !URL.createObjectURL) return undefined;
    return URL.createObjectURL(file);
}

function revokePreviewUrlValue(previewUrl: string): void {
    if (typeof URL !== 'undefined' && URL.revokeObjectURL) {
        URL.revokeObjectURL(previewUrl);
    }
}

/**
 * Hook that manages file upload and processing state.
 *
 * Combines local optimistic upload state with server-side processing
 * status updates (from `useAgentStream.serverFileUpdates`).
 *
 * @param client - Vertesia client for artifact uploads and agent signals
 * @param agentRunId - Stable AgentRun ID
 * @param serverFileUpdates - Server-side file processing updates from useAgentStream
 * @param toast - Toast notification function for error display
 * @param signalUpload - Delivers the FileUploaded signal; the conversation view passes one that
 *   restarts an ended run first, so an upload continues the conversation the way a message does
 */
export function useFileProcessing(
    client: VertesiaClient,
    agentRunId: string,
    serverFileUpdates: Map<string, ConversationFile>,
    toast: ToastFn,
    /**
     * Artifact references (`artifact:...` and bare paths) that already appear in sent user
     * messages. Files matching these have been delivered to the agent, so they must not resurface
     * as pending composer attachments after a reload — the durable, server-agnostic counterpart to
     * the in-session `removedFileIds` suppression.
     */
    deliveredArtifactRefs?: Set<string>,
    signalUpload: (sendSignal: () => Promise<unknown>) => Promise<unknown> = sendSignalDirectly,
): UseFileProcessingResult {
    const t = i18nInstance.getFixedT(null, NAMESPACE);
    // Local optimistic file state (uploads initiated from the UI)
    const [localFiles, setLocalFiles] = useState<Map<string, ConversationFile>>(new Map());
    const [removedFileIds, setRemovedFileIds] = useState<Set<string>>(new Set());
    const removedFileIdsRef = useRef<Set<string>>(new Set());
    const previewUrlsRef = useRef<Map<string, string>>(new Map());
    const previousAgentRunId = useRef(agentRunId);
    // Kept current so clearProcessingFiles() can read the latest tracked ids
    // imperatively without being re-created on every render.
    const localFilesRef = useRef(localFiles);
    localFilesRef.current = localFiles;
    const serverFileUpdatesRef = useRef(serverFileUpdates);
    serverFileUpdatesRef.current = serverFileUpdates;

    const revokePreviewUrl = useCallback((fileId: string) => {
        const previewUrl = previewUrlsRef.current.get(fileId);
        if (previewUrl) {
            revokePreviewUrlValue(previewUrl);
            previewUrlsRef.current.delete(fileId);
        }
    }, []);

    // Reset when agentRunId changes
    useEffect(() => {
        if (previousAgentRunId.current !== agentRunId) {
            previousAgentRunId.current = agentRunId;
            previewUrlsRef.current.forEach(revokePreviewUrlValue);
            previewUrlsRef.current.clear();
            setLocalFiles(new Map());
            const nextRemovedFileIds = new Set<string>();
            removedFileIdsRef.current = nextRemovedFileIds;
            setRemovedFileIds(nextRemovedFileIds);
        }
    }, [agentRunId]);

    useEffect(() => {
        return () => {
            previewUrlsRef.current.forEach(revokePreviewUrlValue);
            previewUrlsRef.current.clear();
        };
    }, []);

    // Merge local + server state (server takes precedence for same IDs)
    const processingFiles = useMemo(() => {
        const merged = new Map<string, ConversationFile>();
        localFiles.forEach((file, id) => {
            if (!removedFileIds.has(id)) {
                merged.set(id, file);
            }
        });
        serverFileUpdates.forEach((file, id) => {
            // consumed_at is the workflow's authoritative delivered marker. Filter it here in
            // addition to message-history refs: older runs may lack the marker, while some
            // server-originated messages may not preserve the rendered attachment block.
            if (file.consumed_at) {
                // Drop any optimistic local entry as well. clearProcessingFiles() normally
                // retires it when this client sends the message, but a turn consumed
                // elsewhere (another tab, or an agent-initiated turn) leaves this session's
                // chip staged. Skipping the server update alone would keep it visible.
                merged.delete(id);
                return;
            }
            if (!removedFileIds.has(id)) {
                // Server updates are authoritative for status, but may omit fields the local
                // optimistic entry already knows: preview_url is never sent by the server, and
                // artifact_path/reference can be absent on some updates. Backfill them from local
                // so the sent-message embed and thumbnail resolution keep working.
                const local = localFiles.get(id) as LocalConversationFile | undefined;
                merged.set(id, {
                    ...file,
                    artifact_path: file.artifact_path ?? local?.artifact_path,
                    reference: file.reference ?? local?.reference,
                    ...(local?.preview_url ? { preview_url: local.preview_url } : {}),
                } as LocalConversationFile);
            }
        });
        // Drop files already delivered via a sent message. Unlike removedFileIds (session-only),
        // this is reconstructed from message history on every mount. It also covers runs created
        // before the workflow began stamping consumed_at.
        if (deliveredArtifactRefs && deliveredArtifactRefs.size > 0) {
            for (const [id, file] of merged) {
                if (
                    (file.reference && deliveredArtifactRefs.has(file.reference)) ||
                    (file.artifact_path && deliveredArtifactRefs.has(file.artifact_path))
                ) {
                    merged.delete(id);
                }
            }
        }
        return merged;
    }, [localFiles, removedFileIds, serverFileUpdates, deliveredArtifactRefs]);

    const hasProcessingFiles = useMemo(
        () =>
            Array.from(processingFiles.values()).some(
                (f) => f.status === FileProcessingStatus.UPLOADING || f.status === FileProcessingStatus.PROCESSING,
            ),
        [processingFiles],
    );

    const handleFileUpload = useCallback(
        async (files: File[]) => {
            for (const file of files) {
                const fileId = `file-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
                const artifactPath = conversationFileArtifactPath(file.name);
                const previewUrl = createPreviewUrl(file);
                if (previewUrl) previewUrlsRef.current.set(fileId, previewUrl);

                // Add to local state immediately (optimistic - uploading status)
                const fileState: LocalConversationFile = {
                    id: fileId,
                    name: file.name,
                    content_type: file.type || 'application/octet-stream',
                    size: file.size,
                    status: FileProcessingStatus.UPLOADING,
                    started_at: Date.now(),
                    preview_url: previewUrl,
                };

                setLocalFiles((prev) => new Map(prev).set(fileId, fileState));

                try {
                    // Upload to artifact storage
                    await client.agents.uploadArtifact(agentRunId, artifactPath, file);

                    // Update local state to processing
                    setLocalFiles((prev) => {
                        const newMap = new Map(prev);
                        const f = newMap.get(fileId);
                        if (f) {
                            f.status = FileProcessingStatus.PROCESSING;
                            f.artifact_path = artifactPath;
                            f.reference = `artifact:${artifactPath}`;
                        }
                        return newMap;
                    });

                    if (removedFileIdsRef.current.has(fileId)) {
                        continue;
                    }

                    // Signal agent that file was uploaded. signalUpload can first wait for an ended run
                    // to restart, and the user may remove the file meanwhile, so check again right
                    // before the signal goes out.
                    await signalUpload(async () => {
                        if (removedFileIdsRef.current.has(fileId)) return;
                        await client.agents.sendSignal(agentRunId, 'FileUploaded', {
                            id: fileId,
                            name: conversationFileName(file.name),
                            content_type: file.type || 'application/octet-stream',
                            reference: `artifact:${artifactPath}`,
                            artifact_path: artifactPath,
                        } as ConversationFileRef);
                    });
                } catch (error) {
                    if (removedFileIdsRef.current.has(fileId)) {
                        continue;
                    }

                    // Update local state to error
                    setLocalFiles((prev) => {
                        const newMap = new Map(prev);
                        const f = newMap.get(fileId);
                        if (f) {
                            f.status = FileProcessingStatus.ERROR;
                            // i18n-ok: not displayed, the toast below tells the user
                            f.error = error instanceof Error ? error.message : 'Upload failed';
                            f.completed_at = Date.now();
                        }
                        return newMap;
                    });

                    toast({
                        status: 'error',
                        title: t('agent.uploadFailed'),
                        description: error instanceof Error ? error.message : t('agent.uploadFileFailed'),
                        duration: 3000,
                    });
                }
            }
        },
        [client, agentRunId, toast, t, signalUpload],
    );

    const removeProcessingFile = useCallback(
        async (fileId: string) => {
            setRemovedFileIds((prev) => {
                if (prev.has(fileId)) return prev;
                const next = new Set(prev);
                next.add(fileId);
                removedFileIdsRef.current = next;
                return next;
            });
            setLocalFiles((prev) => {
                if (!prev.has(fileId)) return prev;
                const next = new Map(prev);
                next.delete(fileId);
                return next;
            });
            revokePreviewUrl(fileId);

            try {
                await client.agents.sendSignal(agentRunId, 'FileRemoved', { id: fileId });
            } catch (error) {
                toast({
                    status: 'error',
                    title: t('agent.removeFileFailed'),
                    description: error instanceof Error ? error.message : t('agent.removeFileFailed'),
                    duration: 3000,
                });
            }
        },
        [agentRunId, client, revokePreviewUrl, t, toast],
    );

    // Clears the composer's uploaded-file chips after a message is sent. Unlike
    // removeProcessingFile, this does NOT signal FileRemoved — the agent already
    // received these files via FileUploaded, so the message consumes them rather
    // than retracting them. The ids are added to removedFileIds so the server echo
    // in the merge above cannot re-add a chip once the message has been sent.
    const clearProcessingFiles = useCallback(() => {
        previewUrlsRef.current.forEach(revokePreviewUrlValue);
        previewUrlsRef.current.clear();
        setRemovedFileIds((prev) => {
            const next = new Set(prev);
            for (const id of serverFileUpdatesRef.current.keys()) next.add(id);
            for (const id of localFilesRef.current.keys()) next.add(id);
            removedFileIdsRef.current = next;
            return next;
        });
        setLocalFiles(new Map());
    }, []);

    return { processingFiles, hasProcessingFiles, handleFileUpload, removeProcessingFile, clearProcessingFiles };
}
