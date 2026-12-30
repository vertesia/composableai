import { Blob as NodeBlob } from 'node:buffer';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import type { StreamSource } from '@vertesia/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../__tests__/test-utils.js';
import { GroundedExtractionPanel, GroundedExtractionView } from './GroundedExtractionView.js';
import type { GroundedExtractionFile, GroundedFieldRecordV2 } from './grounded-extraction-model.js';

const { client, toast } = vi.hoisted(() => ({
    toast: vi.fn(),
    client: {
        files: { getDownloadUrl: vi.fn(), uploadFile: vi.fn() },
        objects: { update: vi.fn(), retrieve: vi.fn() },
        types: { catalog: { resolve: vi.fn() } },
    },
}));

vi.mock('@vertesia/ui/session', () => ({ useUserSession: () => ({ client }) }));
vi.mock('@vertesia/ui/core', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@vertesia/ui/core')>()),
    useToast: () => toast,
}));

/** What the file store holds. An upload replaces it, like the real one. */
let stored: GroundedExtractionFile;
/** The document. An update merges into it, like the real one. */
let object: { id: string; content?: object; type?: object; properties: object; metadata: object };

function field(pointer: string, extra: Partial<GroundedFieldRecordV2> = {}): GroundedFieldRecordV2 {
    return { pointer, path: pointer.slice(1), confidence: 0.99, provenance: 'exact_text', evidence: [], ...extra };
}

function extraction(extra: Partial<GroundedExtractionFile> = {}): GroundedExtractionFile {
    const fields = [
        field('/vendor', {
            evidence: [
                { page: 1, bb_norm: [0.1, 0.2, 0.2, 0.03], excerpt: 'Acme Corp' },
                { page: 1, bb_norm: [0.1, 0.8, 0.2, 0.03], excerpt: 'ACME CORP' },
            ],
        }),
        field('/tags/0'),
        field('/tags/1'),
        field('/notes', { provenance: 'inferred' }),
        field('/total', {
            confidence: 0.62,
            provenance: 'ocr',
            evidence: [{ page: 1, bb_norm: [0.7, 0.4, 0.1, 0.02], excerpt: '$142.50' }],
        }),
        field('/lines/0/sku'),
        field('/lines/0/price', { confidence: 0.7, disputed: true }),
    ];
    return {
        version: 2,
        engine: 'opton',
        tier: 'standard',
        object_id: 'doc-1',
        run_id: 'run-1',
        generated_at: '2026-12-27T00:00:00Z',
        confidence: 0.89,
        min_confidence: 0.62,
        disputed_count: 1,
        pages: { '1': { width: 612, height: 792 } },
        data: {
            vendor: 'Acme Corp',
            tags: ['urgent', 'net30'],
            notes: null,
            total: 142.5,
            lines: [{ sku: 'A-1', price: null }],
        },
        fields: Object.fromEntries(fields.map((item) => [item.pointer, item])),
        citations: [],
        ...extra,
    };
}

const row = (pointer: string): HTMLElement => {
    const element = document.querySelector<HTMLElement>(`[data-grounded-field="${pointer}"]`);
    if (!element) throw new Error(`No row for ${pointer}`);
    return element;
};

async function renderReview(props: Partial<Parameters<typeof GroundedExtractionPanel>[0]> = {}) {
    renderWithProviders(<GroundedExtractionPanel objectId="doc-1" {...props} />);
    await screen.findByText('Acme Corp');
    // The document is read after the extraction, and its type after the document (cached between tests).
    await waitFor(() => expect(client.objects.retrieve).toHaveBeenCalled());
    await act(async () => {});
}

function edit(pointer: string, text: string) {
    fireEvent.click(within(row(pointer)).getByRole('button', { name: 'Edit field' }));
    const input = within(row(pointer)).getByRole('textbox');
    fireEvent.change(input, { target: { value: text } });
    return input;
}

describe('GroundedExtractionPanel', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        // jsdom has neither.
        Element.prototype.scrollIntoView = vi.fn();
        vi.stubGlobal('Blob', NodeBlob);
        stored = extraction();
        object = {
            id: 'doc-1',
            type: { id: 'invoice', name: 'Invoice' },
            content: { source: 'gs://bucket/receipt.png', type: 'image/png' },
            properties: { ...stored.data, owner: 'Ana' },
            metadata: {
                size: 12,
                grounded: { confidence: 0.89, min_confidence: 0.62, disputed_count: 1, model: 'opton-standard' },
            },
        };
        client.files.getDownloadUrl.mockImplementation((path: string) =>
            Promise.resolve({ url: `https://files.test/${path}` }),
        );
        client.files.uploadFile.mockImplementation(async (source: StreamSource) => {
            stored = await new Response(source.stream).json();
            return source.id;
        });
        client.objects.retrieve.mockImplementation(() => Promise.resolve(structuredClone(object)));
        client.objects.update.mockImplementation((_id: string, { properties, ...rest }: { properties?: object }) => {
            object = { ...object, ...rest, properties: { ...object.properties, ...properties } };
            return Promise.resolve(object);
        });
        client.types.catalog.resolve.mockResolvedValue({
            id: 'invoice',
            object_schema: {
                type: 'object',
                properties: { lines: { type: 'array', items: { properties: { price: { type: 'number' } } } } },
            },
        });
        vi.stubGlobal(
            'fetch',
            vi.fn(() => Promise.resolve(Response.json(stored))),
        );
    });

    it('draws the document with its boxes next to every extracted value', async () => {
        renderWithProviders(<GroundedExtractionPanel objectId="doc-1" />);
        const image = await screen.findByAltText('Page 1');
        expect(image.getAttribute('src')).toContain('gs://bucket/receipt.png');
        expect(document.querySelectorAll('[data-grounded-box]')).toHaveLength(3);
        for (const value of ['urgent', 'net30', '142.5', 'A-1']) expect(screen.getByText(value)).not.toBeNull();
    });

    it('saves an edit in the properties of the document and in the extraction file', async () => {
        const onPropertiesUpdated = vi.fn();
        await renderReview({ onPropertiesUpdated });
        // Changed elsewhere while the review was open.
        object.properties = { ...object.properties, vendor: 'Renamed' };

        fireEvent.keyDown(edit('/total', '150'), { key: 'Enter' });
        await waitFor(() => expect(client.files.uploadFile).toHaveBeenCalled());

        const [id, payload, options] = client.objects.update.mock.calls[0];
        expect(id).toBe('doc-1');
        expect(payload.properties).toEqual({ total: 150 });
        expect(payload.metadata).toEqual({
            size: 12,
            grounded: expect.objectContaining({
                model: 'opton-standard',
                min_confidence: 0.99,
                disputed_count: 1,
            }),
        });
        // A person's edit goes through the same steps as an edit of the properties.
        expect(options).toBeUndefined();
        expect(object.properties).toMatchObject({ vendor: 'Renamed', owner: 'Ana', total: 150 });

        expect(client.files.uploadFile.mock.calls[0][0]).toMatchObject({
            id: 'magic-pdf/doc-1/grounded-extraction.json',
            type: 'application/json',
        });
        expect(stored).toMatchObject({ data: { total: 150 }, disputed_count: 1 });
        expect(stored.fields?.['/total']).toMatchObject({ provenance: 'human_edited', confidence: 1 });

        expect(await screen.findByText('150')).not.toBeNull();
        expect(onPropertiesUpdated).toHaveBeenCalled();
        expect(toast).toHaveBeenCalledWith(expect.objectContaining({ status: 'success' }));
    });

    it('edits a cell of a table with the type its schema gives, and refuses another one', async () => {
        await renderReview();
        const input = edit('/lines/0/price', 'twelve');
        fireEvent.keyDown(input, { key: 'Enter' });
        expect(screen.getByRole('alert').textContent).toContain('Enter a number');
        expect(input.getAttribute('aria-invalid')).toBe('true');
        expect(client.objects.update).not.toHaveBeenCalled();

        fireEvent.change(input, { target: { value: '12.5' } });
        fireEvent.click(within(row('/lines/0/price')).getByRole('button', { name: 'Save' }));
        await waitFor(() => expect(stored.data.lines).toEqual([{ sku: 'A-1', price: 12.5 }]));
        expect(object.properties).toMatchObject({ lines: [{ sku: 'A-1', price: 12.5 }] });
    });

    it('cancels an edit with Escape', async () => {
        await renderReview();
        fireEvent.keyDown(edit('/total', '150'), { key: 'Escape' });
        expect(screen.queryByRole('textbox')).toBeNull();
        expect(screen.getByText('142.5')).not.toBeNull();
        expect(client.objects.update).not.toHaveBeenCalled();
        const editButton = within(row('/total')).getByRole('button', { name: 'Edit field' });
        expect(document.activeElement).toBe(editButton);
    });

    it('cancels an edit with Escape on its buttons too, and does not leave the page', async () => {
        const onClose = vi.fn();
        renderWithProviders(<GroundedExtractionView objectId="doc-1" onClose={onClose} />);
        await screen.findByText('Acme Corp');
        await act(async () => {});
        edit('/total', '150');
        fireEvent.keyDown(within(row('/total')).getByRole('button', { name: 'Save' }), { key: 'Escape' });
        expect(screen.queryByRole('textbox')).toBeNull();
        expect(onClose).not.toHaveBeenCalled();
    });

    it('keeps the edit and its focus when a save fails, and does not leave the page before', async () => {
        const onClose = vi.fn();
        let fail = () => {};
        client.objects.update.mockReturnValueOnce(
            new Promise((_, reject) => {
                fail = () => reject(new Error('offline'));
            }),
        );
        renderWithProviders(<GroundedExtractionView objectId="doc-1" onClose={onClose} />);
        await screen.findByText('Acme Corp');
        await act(async () => {});
        const input = edit('/total', '150');
        fireEvent.keyDown(input, { key: 'Enter' });
        const editor = within(row('/total')).getByRole('group');
        expect(document.activeElement).toBe(editor);
        fireEvent.keyDown(editor, { key: 'Escape' });

        await waitFor(() => expect(client.objects.update).toHaveBeenCalled());
        await act(async () => fail());
        expect(screen.getByRole<HTMLInputElement>('textbox').value).toBe('150');
        expect(document.activeElement).toBe(screen.getByRole('textbox'));
        expect(onClose).not.toHaveBeenCalled();
    });

    it('gives the focus to a field that is still shown when the changed one leaves the filter', async () => {
        await renderReview();
        fireEvent.click(screen.getByRole('button', { name: 'Below 80% (2)' }));
        fireEvent.keyDown(edit('/total', '150'), { key: 'Enter' });
        await waitFor(() => expect(document.querySelector('[data-grounded-field="/total"]')).toBeNull());
        await waitFor(() => expect(document.activeElement?.closest('[data-grounded-field]')).not.toBeNull());
    });

    it('leaves the focus where the user moved it during a save', async () => {
        await renderReview();
        fireEvent.keyDown(edit('/total', '150'), { key: 'Enter' });
        const other = within(row('/vendor')).getAllByRole('button')[0];
        act(() => other.focus());
        await screen.findByText('150');
        expect(document.activeElement).toBe(other);
    });

    it('filters fields below the active UI threshold, accepts them, and adjusts live when switching threshold', async () => {
        await renderReview();
        fireEvent.click(screen.getByRole('button', { name: 'Below 80% (2)', pressed: false }));
        expect(screen.queryByText('Acme Corp')).toBeNull();
        expect(screen.getByText('142.5')).not.toBeNull();

        fireEvent.click(within(row('/total')).getByRole('button', { name: 'Accept this value' }));
        await screen.findByRole('button', { name: 'Below 80% (1)', pressed: true });
        expect(client.objects.update.mock.calls[0][1]).not.toHaveProperty('properties');

        fireEvent.click(within(row('/lines/0/price')).getByRole('button', { name: 'Accept this value' }));
        expect(await screen.findByText('Acme Corp')).not.toBeNull();
        expect(screen.queryByRole('button', { name: /^Below 80%/ })).toBeNull();
        expect(screen.getByText('All ≥ 80%')).not.toBeNull();
        expect(stored).toMatchObject({ min_confidence: 0.99, disputed_count: 0 });
        expect(object.metadata).toMatchObject({ grounded: { min_confidence: 0.99, disputed_count: 0 } });
    });

    it('opens straight onto the flagged filter when initialOnlyNeedsReview is true', async () => {
        renderWithProviders(<GroundedExtractionPanel objectId="doc-1" initialOnlyNeedsReview />);
        await screen.findByText('142.5');
        expect(screen.queryByText('Acme Corp')).toBeNull();
        expect(screen.getByRole('button', { name: 'Below 80% (2)', pressed: true })).not.toBeNull();
    });

    it('keeps the value shown when the save fails', async () => {
        client.objects.update.mockRejectedValueOnce(new Error('Locked'));
        await renderReview();
        fireEvent.keyDown(edit('/total', '150'), { key: 'Enter' });
        await waitFor(() =>
            expect(toast).toHaveBeenCalledWith(expect.objectContaining({ status: 'error', description: 'Locked' })),
        );
        expect(client.files.uploadFile).not.toHaveBeenCalled();
        // The edit is still open, so nothing typed is lost.
        expect(within(row('/total')).getByRole('textbox')).toHaveProperty('value', '150');
    });

    it('does not write an edit over a newer extraction', async () => {
        await renderReview();
        stored = extraction({ run_id: 'run-2', data: { vendor: 'Globex', total: 9 } });
        fireEvent.keyDown(edit('/total', '150'), { key: 'Enter' });
        expect(await screen.findByText('Globex')).not.toBeNull();
        expect(client.objects.update).not.toHaveBeenCalled();
        expect(client.files.uploadFile).not.toHaveBeenCalled();
        expect(toast).toHaveBeenCalledWith(expect.objectContaining({ status: 'warning' }));
    });

    it('goes through the places of a value, and marks the one it is on', async () => {
        await renderReview();
        const active = () =>
            Array.from(document.querySelectorAll<HTMLElement>('[data-grounded-box][data-active="true"]')).map(
                (box) => box.style.top,
            );
        const vendor = within(row('/vendor')).getByText('Acme Corp');
        fireEvent.click(vendor);
        expect(active()).toEqual(['20%']);
        fireEvent.click(vendor);
        expect(active()).toEqual(['80%']);
        fireEvent.click(vendor);
        expect(active()).toEqual(['20%']);

        fireEvent.click(screen.getByRole('button', { name: 'Next flagged' }));
        expect(active()).toEqual(['40%']);

        // A click on a box selects that place of the field.
        const boxes = document.querySelectorAll<HTMLElement>('[data-grounded-box]');
        fireEvent.click(boxes[1]);
        expect(active()).toEqual(['80%']);
        expect(within(row('/vendor')).getByText('2/2')).not.toBeNull();
    });

    it('offers no edit to a reader', async () => {
        await renderReview({ canEdit: false });
        expect(screen.queryByRole('button', { name: 'Edit field' })).toBeNull();
        expect(screen.queryByRole('button', { name: 'Accept this value' })).toBeNull();
    });

    it('says when the document has no preview', async () => {
        object.content = { source: 'gs://bucket/notes.txt', type: 'text/plain' };
        await renderReview();
        expect(await screen.findByText('Page preview unavailable for this page')).not.toBeNull();
    });

    it('says when the document has no extraction', async () => {
        vi.stubGlobal(
            'fetch',
            vi.fn(() => Promise.resolve(new Response(null, { status: 404 }))),
        );
        renderWithProviders(<GroundedExtractionPanel objectId="doc-1" />);
        expect(await screen.findByText('No grounded extraction found for this document')).not.toBeNull();
    });
});
