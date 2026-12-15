// @vitest-environment jsdom

import { cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import type { AnswerCitation } from '@vertesia/common';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../../../../i18n/index.js';
import { CitationChip, CitationPanelContext, CitationRegions, useCitationPdfUrl } from './CitationChip';

const { retrieve, getDownloadUrl, session } = vi.hoisted(() => {
    const retrieve = vi.fn((_id: string): Promise<unknown> => new Promise(() => undefined));
    const getDownloadUrl = vi.fn((_source: string): Promise<unknown> => new Promise(() => undefined));
    // One client for every render, as the session gives.
    return { retrieve, getDownloadUrl, session: { client: { objects: { retrieve }, files: { getDownloadUrl } } } };
});

vi.mock('@vertesia/ui/session', () => ({ useUserSession: () => session }));

afterEach(() => cleanup());

const OBJECT = '6b1215d9bcc709370d6209f5';

const citation = (page: number, regions: AnswerCitation['regions']) =>
    ({
        marker: `[cite:6b1215d9bcc709370d6209f5:p${page}-1]`,
        object_id: '6b1215d9bcc709370d6209f5',
        page,
        page_width: 600,
        precision: 'block',
        regions,
    }) as AnswerCitation;

describe('CitationChip', () => {
    it('opens the cited document in the panel, with the whole answer, when the conversation has one', () => {
        const openCitation = vi.fn();
        const first = citation(3, [[10, 10, 50, 20]]);
        const second = citation(5, [[10, 30, 50, 40]]);
        render(
            <I18nProvider>
                <CitationPanelContext.Provider value={{ openCitation }}>
                    <CitationChip citation={second} answer={[first, second]} label="2" />
                </CitationPanelContext.Provider>
            </I18nProvider>,
        );

        fireEvent.click(screen.getByRole('button'));

        expect(openCitation).toHaveBeenCalledWith(second, [first, second]);
        expect(screen.queryByRole('dialog')).toBeNull();
    });

    it('opens a modal when there is no panel', () => {
        render(
            <I18nProvider>
                <CitationChip citation={citation(3, [[10, 10, 50, 20]])} label="1" />
            </I18nProvider>,
        );

        fireEvent.click(screen.getByRole('button'));

        expect(screen.getByRole('dialog')).toBeTruthy();
    });
});

describe('CitationRegions', () => {
    it('scales regions to the drawn width and makes the focused citation stand out', () => {
        const focused = citation(3, [[60, 60, 120, 90]]);
        const other = citation(3, [[0, 0, 60, 30]]);
        render(
            <div>
                <CitationRegions citations={[other, focused]} width={300} focused={focused} />
            </div>,
        );

        const regions = screen.getAllByTestId('citation-region');
        expect(regions).toHaveLength(2);
        const strong = regions.find((r) => r.dataset.focused);
        expect(strong?.style.left).toBe('30px');
        expect(strong?.style.width).toBe('30px');
        expect(regions.filter((r) => r.dataset.focused)).toHaveLength(1);
    });
});

describe('useCitationPdfUrl', () => {
    it('reads the document again when a citation names another revision of the same object', () => {
        retrieve.mockClear();
        const first = { ...citation(1, []), content_etag: 'etag-a' } as AnswerCitation;
        const { rerender } = renderHook((c: AnswerCitation) => useCitationPdfUrl(c), { initialProps: first });
        rerender({ ...first, content_etag: 'etag-b' } as AnswerCitation);
        expect(retrieve).toHaveBeenCalledTimes(2);
        expect(retrieve).toHaveBeenLastCalledWith('6b1215d9bcc709370d6209f5');
    });

    it('does not show the PDF of the previous revision while the new one downloads', async () => {
        const pdf = (etag: string) => ({
            id: OBJECT,
            content: { type: 'application/pdf', source: 'gs://b/doc.pdf', etag },
        });
        retrieve.mockReset();
        getDownloadUrl.mockReset();
        retrieve.mockResolvedValueOnce(pdf('etag-a')).mockResolvedValueOnce(pdf('etag-b'));
        getDownloadUrl
            .mockResolvedValueOnce({ url: 'https://files/a.pdf' })
            .mockReturnValueOnce(new Promise(() => undefined));
        const first = { ...citation(1, []), content_etag: 'etag-a' } as AnswerCitation;
        const { result, rerender } = renderHook((c: AnswerCitation) => useCitationPdfUrl(c), { initialProps: first });
        await waitFor(() => expect(result.current).toBe('https://files/a.pdf'));

        rerender({ ...first, content_etag: 'etag-b' } as AnswerCitation);
        await waitFor(() => expect(retrieve).toHaveBeenCalledTimes(2));
        await waitFor(() => expect(getDownloadUrl).toHaveBeenCalledTimes(2));
        expect(result.current).toBeUndefined();
    });
});
