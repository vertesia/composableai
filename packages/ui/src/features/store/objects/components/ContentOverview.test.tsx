import { act, screen } from '@testing-library/react';
import { type ContentObject, ContentObjectStatus } from '@vertesia/common';
import { ToastProvider } from '@vertesia/ui/core';
import { expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../../../__tests__/test-utils.js';

const session = vi.hoisted(() => {
    const notFound = async () => {
        throw new Error('Not found');
    };
    const objects = { getContentSource: notFound, getDownloadUrl: notFound, getObjectText: notFound };
    const store = { objects };
    return { project: undefined, user: { id: 'u1' }, store, client: { store, files: {} } };
});
vi.mock('@vertesia/ui/session', () => ({ useUserSession: () => session }));

const shown = vi.hoisted(() => ({ onEditingChange: undefined as ((isEditing: boolean) => void) | undefined }));
vi.mock('@vertesia/ui/router', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@vertesia/ui/router')>()),
    useNavigate: () => vi.fn(),
}));
vi.mock('../../../pdf-viewer/SimplePdfViewer.js', () => ({
    SimplePdfViewer: ({ annotations }: { annotations?: { onEditingChange?: typeof shown.onEditingChange } }) => {
        shown.onEditingChange = annotations?.onEditingChange;
        return <div>The document</div>;
    },
}));

import { ContentOverview } from './ContentOverview.js';

it('tells the host, and the page around it, that an annotation is being made', async () => {
    const object = {
        id: 'd1',
        name: 'Contract',
        status: ContentObjectStatus.completed,
        properties: {},
        content: { type: 'application/pdf', source: 'gs://bucket/contract.pdf', name: 'contract.pdf' },
    } as unknown as ContentObject;
    const onEditingChange = vi.fn();
    const onAnnotating = vi.fn();
    renderWithProviders(
        <ToastProvider>
            <ContentOverview
                object={object}
                refetch={async () => {}}
                showProperties={false}
                focusedLocation={{ type: 'page', number: 1 }}
                onEditingChange={onEditingChange}
                pdfAnnotations={{
                    items: [],
                    canAdd: true,
                    onCreate: vi.fn(),
                    onChange: vi.fn(),
                    onDelete: vi.fn(),
                    onEditingChange: onAnnotating,
                }}
            />
        </ToastProvider>,
    );
    await screen.findByText('The document');
    for (const isEditing of [true, false]) {
        act(() => shown.onEditingChange?.(isEditing));
        expect(onAnnotating).toHaveBeenLastCalledWith(isEditing);
        expect(onEditingChange).toHaveBeenLastCalledWith(isEditing);
    }
});
