import { type AgentMessage, AgentMessageType } from '@vertesia/common';
import { useUITranslation } from '@vertesia/ui/i18n';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { DocumentCitations, OpenDocument } from '../types/document.js';

export interface UseDocumentPanelResult {
    openDocuments: OpenDocument[];
    activeDocumentId: string | null;
    isDocPanelOpen: boolean;
    docRefreshKey: number;
    closeDocPanel: () => void;
    /** Select a document to display, or `null` to go back to the document list. */
    selectDocument: (docId: string | null) => void;
    /** Open a document in the panel: on the citations of an answer when given, else its text. */
    openDocInPanel: (docId: string, citations?: DocumentCitations) => void;
    updateDocumentTitle: (docId: string, title: string) => void;
}

function toNonEmptyString(value: unknown): string | undefined {
    if (typeof value === 'string' && value.trim().length > 0) {
        return value;
    }
    return undefined;
}

function getRevisionRootId(details: Record<string, unknown>, fallbackId: string): string {
    const directRootId =
        toNonEmptyString(details.revision_root_id) ||
        toNonEmptyString(details.revision_root) ||
        toNonEmptyString(details.root_document_id) ||
        toNonEmptyString(details.root_id);
    if (directRootId) return directRootId;

    const revisionInfo = details.revision_info;
    if (revisionInfo && typeof revisionInfo === 'object') {
        const rootFromRevisionInfo = toNonEmptyString((revisionInfo as Record<string, unknown>).root);
        if (rootFromRevisionInfo) return rootFromRevisionInfo;
    }

    return fallbackId;
}

function isSameRevisionChain(existing: OpenDocument, incoming: OpenDocument): boolean {
    if (existing.revisionRootId && incoming.revisionRootId) {
        return existing.revisionRootId === incoming.revisionRootId;
    }
    if (incoming.revisionRootId) {
        return existing.id === incoming.revisionRootId;
    }
    if (existing.revisionRootId) {
        return existing.revisionRootId === incoming.id;
    }
    return existing.id === incoming.id;
}

/**
 * Hook that manages the document side panel.
 *
 * Listens for UPDATE messages with `event_class: 'document_created' | 'document_updated'`
 * and manages panel open/close, tab selection, and refresh state.
 *
 * Uses incremental processing — only scans new messages.
 */
export function useDocumentPanel(messages: AgentMessage[]): UseDocumentPanelResult {
    const { t } = useUITranslation();
    // A document without a title has an empty one here: the name it shows follows the language.
    const [storedDocuments, setOpenDocuments] = useState<OpenDocument[]>([]);
    const [activeDocumentId, setActiveDocumentId] = useState<string | null>(null);
    const [isDocPanelOpen, setIsDocPanelOpen] = useState(false);
    const [docRefreshKey, setDocRefreshKey] = useState(0);

    // Incremental processing
    const lastProcessedIndex = useRef<number>(-1);

    // Reset when messages are cleared
    useEffect(() => {
        if (messages.length === 0) {
            setOpenDocuments([]);
            setActiveDocumentId(null);
            setIsDocPanelOpen(false);
            setDocRefreshKey(0);
            lastProcessedIndex.current = -1;
        }
    }, [messages.length]);

    // Process new messages incrementally for document events
    useEffect(() => {
        const startIdx = lastProcessedIndex.current + 1;
        if (startIdx >= messages.length) return;

        for (let i = startIdx; i < messages.length; i++) {
            const message = messages[i];

            if (message.type === AgentMessageType.UPDATE && message.details) {
                const details = message.details as Record<string, unknown>;
                if (details.event_class === 'document_created' || details.event_class === 'document_updated') {
                    const sourceDocId = toNonEmptyString(details.document_id);
                    const updatedDocId = toNonEmptyString(details.updated_document_id);
                    const docId = updatedDocId || sourceDocId;
                    const docTitle = details.title as string;
                    if (docId) {
                        const revisionRootId = getRevisionRootId(details, sourceDocId || docId);
                        const incomingDoc: OpenDocument = {
                            id: docId,
                            title: docTitle || '',
                            revisionRootId,
                        };
                        setOpenDocuments((prev) => {
                            const existingIndex = prev.findIndex((doc) => isSameRevisionChain(doc, incomingDoc));
                            if (existingIndex < 0) {
                                return [...prev, incomingDoc];
                            }

                            const existing = prev[existingIndex];
                            if (
                                existing.id === incomingDoc.id &&
                                existing.title === incomingDoc.title &&
                                existing.revisionRootId === incomingDoc.revisionRootId
                            ) {
                                return prev;
                            }

                            const next = [...prev];
                            next[existingIndex] = incomingDoc;
                            return next;
                        });
                        setActiveDocumentId(incomingDoc.id);
                        setIsDocPanelOpen(true);
                        if (details.event_class === 'document_updated') {
                            setDocRefreshKey((k) => k + 1);
                        }
                    }
                }
            }
        }

        lastProcessedIndex.current = messages.length - 1;
    }, [messages]);

    const closeDocPanel = useCallback(() => {
        setIsDocPanelOpen(false);
    }, []);

    const selectDocument = useCallback((docId: string | null) => {
        setActiveDocumentId(docId);
    }, []);

    const openDocInPanel = useCallback((docId: string, citations?: DocumentCitations) => {
        setOpenDocuments((prev) => {
            const existing = prev.find((d) => d.id === docId);
            // Opened from a citation, the document shows that answer's citations; opened from a link, its text.
            if (existing) return prev.map((d) => (d.id === docId ? { ...d, citations } : d));
            return [...prev, { id: docId, title: '', revisionRootId: docId, citations }];
        });
        setActiveDocumentId(docId);
        setIsDocPanelOpen(true);
    }, []);

    const updateDocumentTitle = useCallback((docId: string, title: string) => {
        setOpenDocuments((prev) => prev.map((d) => (d.id === docId ? { ...d, title } : d)));
    }, []);

    const openDocuments = useMemo(
        () => storedDocuments.map((doc) => (doc.title ? doc : { ...doc, title: t('agent.document') })),
        [storedDocuments, t],
    );

    return {
        openDocuments,
        activeDocumentId,
        isDocPanelOpen,
        docRefreshKey,
        closeDocPanel,
        selectDocument,
        openDocInPanel,
        updateDocumentTitle,
    };
}
