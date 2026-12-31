import { act, renderHook } from '@testing-library/react';
import { type AgentMessage, AgentMessageType } from '@vertesia/common';
import { describe, expect, it } from 'vitest';
import { i18nInstance } from '../../../../i18n/instance';
import type { DocumentCitations } from '../types/document';
import { useDocumentPanel } from './useDocumentPanel';

function documentCreated(documentId: string, title: string): AgentMessage {
    return {
        type: AgentMessageType.UPDATE,
        message: '',
        timestamp: Date.now(),
        details: { event_class: 'document_created', document_id: documentId, title },
    } as unknown as AgentMessage;
}

describe('useDocumentPanel', () => {
    it('opens the newest document reported by the agent', () => {
        const messages = [documentCreated('doc-1', 'Brief'), documentCreated('doc-2', 'Summary')];
        const { result } = renderHook(() => useDocumentPanel(messages));

        expect(result.current.openDocuments.map((doc) => doc.id)).toEqual(['doc-1', 'doc-2']);
        expect(result.current.activeDocumentId).toBe('doc-2');
        expect(result.current.isDocPanelOpen).toBe(true);
    });

    it('selects null to go back to the list while keeping the documents open', () => {
        const { result } = renderHook(() => useDocumentPanel([documentCreated('doc-1', 'Brief')]));

        act(() => result.current.selectDocument(null));

        expect(result.current.activeDocumentId).toBeNull();
        expect(result.current.openDocuments).toHaveLength(1);
    });

    it('opens a cited document on the citations of the answer, and on its text again from a link', () => {
        const focused = { marker: 'm1', object_id: 'doc-9', page: 3, precision: 'block', regions: [[1, 2, 3, 4]] };
        const citations = { citations: [focused], focused } as unknown as DocumentCitations;
        const { result } = renderHook(() => useDocumentPanel([]));

        act(() => result.current.openDocInPanel('doc-9', citations));
        expect(result.current.activeDocumentId).toBe('doc-9');
        expect(result.current.isDocPanelOpen).toBe(true);
        expect(result.current.openDocuments[0].citations).toBe(citations);

        act(() => result.current.openDocInPanel('doc-9'));
        expect(result.current.openDocuments).toHaveLength(1);
        expect(result.current.openDocuments[0].citations).toBeUndefined();
    });

    it('names a document without a title in the current language', async () => {
        const { result } = renderHook(() => useDocumentPanel([]));

        act(() => result.current.openDocInPanel('doc-9'));
        expect(result.current.openDocuments[0].title).toBe('Document');

        await act(() => i18nInstance.changeLanguage('de'));
        expect(result.current.openDocuments[0].title).toBe('Dokument');

        await act(() => i18nInstance.changeLanguage('en'));
    });
});
