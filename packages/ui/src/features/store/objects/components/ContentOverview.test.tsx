import { act, screen } from '@testing-library/react';
import { type ContentObject, ContentObjectStatus } from '@vertesia/common';
import { ToastProvider } from '@vertesia/ui/core';
import { expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../../../__tests__/test-utils.js';
import type { PdfAnnotations } from '../../../pdf-viewer/annotations/types.js';
import type { SimplePdfViewer } from '../../../pdf-viewer/SimplePdfViewer.js';

const session = vi.hoisted(() => {
    const notFound = async () => {
        throw new Error('Not found');
    };
    const objects = {
        getContentSource: notFound,
        getDownloadUrl: notFound,
        getObjectText: notFound,
        getRendition: async () => ({ status: 'found', renditions: ['https://files.test/letter.pdf'] }),
    };
    const store = { objects };
    return { project: undefined, user: { id: 'u1' }, store, client: { store, objects, files: {} } };
});
vi.mock('@vertesia/ui/session', () => ({ useUserSession: () => session }));

const shown = vi.hoisted<Partial<PdfAnnotations> & { headerContainer?: HTMLElement | null; source?: string }>(
    () => ({}),
);
vi.mock('@vertesia/ui/router', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@vertesia/ui/router')>()),
    useNavigate: () => vi.fn(),
}));
vi.mock('../../../pdf-viewer/SimplePdfViewer.js', () => ({
    SimplePdfViewer: ({ annotations, headerContainer, source }: Parameters<typeof SimplePdfViewer>[0]) => {
        Object.assign(shown, { items: undefined }, annotations, { headerContainer, source });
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
    // In the row of the views, which is the only header.
    expect(shown.headerContainer?.parentElement?.contains(screen.getByRole('radio', { name: 'View PDF' }))).toBe(true);
    expect(shown.visibility?.isShown).toBe(false);
    act(() => shown.visibility?.onChange(true));
    expect(shown.visibility?.isShown).toBe(true);
    for (const isEditing of [true, false]) {
        act(() => shown.onEditingChange?.(isEditing));
        expect(onAnnotating).toHaveBeenLastCalledWith(isEditing);
        expect(onEditingChange).toHaveBeenLastCalledWith(isEditing);
    }
});

it('shows what the host has in place of the file, and nothing that gives the file', async () => {
    const object = {
        id: 'd1',
        name: 'Contract',
        status: ContentObjectStatus.completed,
        properties: {},
        metadata: { type: 'document', content_processor: { type: 'markdown' } },
        content: { type: 'application/pdf', source: 'gs://bucket/contract.pdf', name: 'contract.pdf' },
        text: '# Contract',
    } as unknown as ContentObject;
    const overview = (renderFile?: (page?: number) => string) => (
        <ToastProvider>
            <ContentOverview
                object={object}
                showProperties={false}
                focusedLocation={{ type: 'page', number: 3 }}
                renderFile={renderFile}
            />
        </ToastProvider>
    );
    const { rerender } = renderWithProviders(overview());
    await screen.findByText('The document');
    expect(screen.getByRole('button', { name: 'Side by side view' })).toBeTruthy();

    rerender(overview((page) => `Page ${page}, marked`));
    expect(screen.getByText('Page 3, marked')).toBeTruthy();
    expect(screen.queryByText('The document')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Side by side view' })).toBeNull();
});

it('shows the PDF of an Office document that the annotations are on, and no annotations on another one', async () => {
    const rendition = (source: string) => ({ name: 'PDF', content: { source } });
    const object = {
        id: 'd2',
        name: 'Letter',
        status: ContentObjectStatus.completed,
        properties: {},
        metadata: {
            type: 'document',
            renditions: [rendition('gs://bucket/old.pdf'), rendition('gs://bucket/new.pdf')],
        },
        content: {
            type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
            source: 'gs://bucket/letter.docx',
        },
        text: 'Dear reader',
    } as unknown as ContentObject;
    const annotations = (given: Partial<PdfAnnotations>): PdfAnnotations => ({
        items: [],
        canAdd: true,
        onCreate: vi.fn(),
        onChange: vi.fn(),
        onDelete: vi.fn(),
        ...given,
    });
    const overview = (pdfAnnotations?: PdfAnnotations) => (
        <ToastProvider>
            <ContentOverview
                object={object}
                showProperties={false}
                focusedLocation={{ type: 'page', number: 1 }}
                pdfAnnotations={pdfAnnotations}
            />
        </ToastProvider>
    );
    const { rerender } = renderWithProviders(overview(annotations({})));
    await screen.findByText('The document');
    expect(shown).toMatchObject({ source: 'gs://bucket/old.pdf', items: undefined });

    rerender(overview(annotations({ madePdf: { source: 'gs://bucket/new.pdf', etag: 'p1' } })));
    expect(shown).toMatchObject({ source: 'gs://bucket/new.pdf', items: [], canAdd: true });
});

it('tells the host that the PDF of an Office document was made, also when the document opens on it', async () => {
    const object = {
        id: 'd4',
        name: 'Letter',
        status: ContentObjectStatus.completed,
        properties: {},
        // One that was written by hand can be incomplete.
        metadata: { type: 'document', renditions: [{ name: 'PDF' }] },
        content: {
            type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
            source: 'gs://bucket/letter.docx',
        },
        text: 'Dear reader',
    } as unknown as ContentObject;
    const onPdfMade = vi.fn(async () => {});
    renderWithProviders(
        <ToastProvider>
            <ContentOverview
                object={object}
                showProperties={false}
                focusedLocation={{ type: 'page', number: 1 }}
                onPdfMade={onPdfMade}
            />
        </ToastProvider>,
    );
    await screen.findByText('The document');
    expect(onPdfMade).toHaveBeenCalled();
});

it('has no PDF of an Office document for a reader who may not have its file', async () => {
    const object = {
        id: 'd2',
        name: 'Letter',
        status: ContentObjectStatus.completed,
        properties: {},
        metadata: { type: 'document', renditions: [{ name: 'PDF', content: { source: 'gs://bucket/letter.pdf' } }] },
        content: {
            type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
            source: 'gs://bucket/letter.docx',
        },
        text: 'Dear reader',
    } as unknown as ContentObject;
    renderWithProviders(
        <ToastProvider>
            <ContentOverview
                object={object}
                showProperties={false}
                focusedLocation={{ type: 'page', number: 1 }}
                renderFile={() => 'In its place'}
            />
        </ToastProvider>,
    );
    expect(await screen.findByText('Dear reader')).toBeTruthy();
    expect(screen.getAllByRole('radio')).toHaveLength(1);
    expect(screen.queryByText('In its place')).toBeNull();
});

it.each([
    [{ text: 'Good morning' }, ['Transcript', 'Text']],
    [undefined, ['Text']],
])('opens a video on its words for a reader who may not have its file', async (transcript, views) => {
    const object = {
        id: 'd3',
        name: 'Meeting',
        status: ContentObjectStatus.completed,
        properties: {},
        metadata: { type: 'video' },
        content: { type: 'video/mp4', source: 'gs://bucket/meeting.mp4' },
        text: 'Good morning',
        transcript,
    } as unknown as ContentObject;
    renderWithProviders(
        <ToastProvider>
            <ContentOverview object={object} showProperties={false} renderFile={() => 'In its place'} />
        </ToastProvider>,
    );
    const options = await screen.findAllByRole('radio');
    expect(options.map(({ textContent }) => textContent)).toEqual(views);
    expect(options[0].getAttribute('aria-checked')).toBe('true');
    expect(screen.queryByText('In its place')).toBeNull();
});
