import { type AgentMessage, AgentMessageType, type AnswerCitation } from '@vertesia/common';
import { describe, expect, it } from 'vitest';
import { pdfSourceOf } from './CitationChip';
import { answerCitationsOf, citationOfHref, linkCitationMarkers, withoutCitationMarkers } from './citationMarkers';

const A = '6b1214b1bcc709370d620887';

function cite(marker: string, page: number, extra: Partial<AnswerCitation> = {}): AnswerCitation {
    return { marker, object_id: A, precision: 'block', page, regions: [[1, 2, 3, page]], block_ids: [], ...extra };
}

describe('linkCitationMarkers', () => {
    it('numbers located citations in order, reusing a number for the same passage, and drops unlocated ones', () => {
        const m1 = `[cite:${A}:p3-4]`;
        const m2 = `[cite:${A}:p5-1 "thirty days"]`;
        const m3 = `[cite:${A}:p9-9]`;
        const citations = [cite(m1, 3), cite(m2, 5), cite(m1, 3), { ...cite(m3, 9), precision: 'none' as const }];
        const text = `Due in 30 days ${m1}${m2}. Again ${m1}. Lost ${m3}.`;
        expect(linkCitationMarkers(text, citations)).toBe(
            'Due in 30 days [1](#cite-0)[2](#cite-1). Again [1](#cite-2). Lost.',
        );
    });

    it('links a page citation located to its page', () => {
        const m = `[cite:${A}:p7 "net 30"]`;
        const page = { ...cite(m, 7), precision: 'page' as const, regions: [] };
        expect(linkCitationMarkers(`Paid net 30 ${m}.`, [page])).toBe('Paid net 30 [1](#cite-0).');
    });

    it('leaves fenced code alone', () => {
        const m = `[cite:${A}:p3-4]`;
        const text = ['```', m, '```', m].join('\n');
        expect(linkCitationMarkers(text, [cite(m, 3), cite(m, 3)])).toBe(['```', m, '```', '[1](#cite-0)'].join('\n'));
    });
});

describe('citationOfHref', () => {
    it('finds the citation of a chip link and ignores other links', () => {
        const citations = [cite('x', 3)];
        expect(citationOfHref('#cite-0', citations)).toBe(citations[0]);
        expect(citationOfHref('#cite-7', citations)).toBeUndefined();
        expect(citationOfHref('https://example.com', citations)).toBeUndefined();
    });
});

describe('pdfSourceOf', () => {
    const renditions = [
        { name: 'PDF', content: { source: 'gs://old.pdf', etag: 'old' } },
        { name: 'PDF', content: { source: 'gs://pinned.pdf', etag: 'cur' } },
    ];

    it('takes the PDF rendition of the content the citation was resolved on', () => {
        const object = {
            content: { type: 'application/msword', source: 'gs://doc', etag: 'cur' },
            metadata: { renditions },
        };
        expect(pdfSourceOf(object as never, cite('x', 1, { rendition: 'PDF', content_etag: 'cur' }))).toBe(
            'gs://pinned.pdf',
        );
    });

    it('draws nothing on a revision other than the cited one', () => {
        const changed = { content: { type: 'application/pdf', source: 'gs://a.pdf', etag: 'new' } };
        expect(pdfSourceOf(changed as never, cite('x', 1, { content_etag: 'old' }))).toBe(undefined);
        const unpinned = {
            content: { type: 'application/msword', source: 'gs://doc', etag: 'cur' },
            metadata: { renditions: [{ name: 'PDF', content: { source: 'gs://other.pdf', etag: 'old' } }] },
        };
        expect(pdfSourceOf(unpinned as never, cite('x', 1, { rendition: 'PDF', content_etag: 'cur' }))).toBe(undefined);
    });

    it('takes a rendition that records no content ETag for a page citation of the cited content only', () => {
        const untagged = { name: 'PDF', content: { source: 'gs://untagged.pdf' } };
        const object = {
            content: { type: 'application/msword', source: 'gs://doc', etag: 'cur' },
            metadata: { renditions: [{ name: 'PDF', content: { source: 'gs://old.pdf', etag: 'old' } }, untagged] },
        };
        const page = cite('x', 1, { rendition: 'PDF', content_etag: 'cur', precision: 'page', regions: [] });
        expect(pdfSourceOf(object as never, page)).toBe('gs://untagged.pdf');
        // Its regions were read from a rendition of the cited content: one an older converter wrote since may differ.
        expect(pdfSourceOf(object as never, cite('x', 1, { rendition: 'PDF', content_etag: 'cur' }))).toBe(undefined);
        const changed = { ...object, content: { ...object.content, etag: 'new' } };
        expect(pdfSourceOf(changed as never, page)).toBe(undefined);
    });

    it('takes the PDF rendition for a page citation of a Word file that names no rendition', () => {
        const object = {
            content: { type: 'application/msword', source: 'gs://doc', etag: 'cur' },
            metadata: { renditions },
        };
        const page = cite('x', 4, { precision: 'page', regions: [], content_etag: 'cur' });
        expect(pdfSourceOf(object as never, page)).toBe('gs://pinned.pdf');
    });

    it('takes the content of a PDF, and nothing for other content', () => {
        expect(pdfSourceOf({ content: { type: 'application/pdf', source: 'gs://a.pdf' } } as never, cite('x', 1))).toBe(
            'gs://a.pdf',
        );
        expect(pdfSourceOf({ content: { type: 'text/plain', source: 'gs://a.txt' } } as never, cite('x', 1))).toBe(
            undefined,
        );
    });
});

describe('withoutCitationMarkers', () => {
    it('drops the markers and the spaces they leave before punctuation', () => {
        const id = '6b1215d9bcc709370d6209f5';
        expect(
            withoutCitationMarkers(
                `Fee is 5% [cite:${id}:p20-2] [cite:${id}:p20-3 "5%"]. Due [cite:${id}:p1-1], then.`,
            ),
        ).toBe('Fee is 5%. Due, then.');
    });

    it('drops page citations too', () => {
        const id = '6b1215d9bcc709370d6209f5';
        expect(withoutCitationMarkers(`Fee is 5% [cite:${id}:p20 "5%"]. Due [cite:${id}:p1].`)).toBe('Fee is 5%. Due.');
    });

    it('leaves text without markers as it is', () => {
        expect(withoutCitationMarkers('No  markers here .')).toBe('No  markers here .');
    });
});

describe('answerCitationsOf', () => {
    const citations = [cite(`[cite:${A}:p1-1]`, 1)];
    const message = (type: AgentMessageType) =>
        ({ type, message: 'x', details: { citations } }) as unknown as AgentMessage;

    it('reads the citations of an answer and of a completion', () => {
        expect(answerCitationsOf(message(AgentMessageType.ANSWER))).toBe(citations);
        expect(answerCitationsOf(message(AgentMessageType.COMPLETE))).toBe(citations);
    });

    it('reads an empty list from an answer the server attached none to, so its markers are taken out', () => {
        const bare = { type: AgentMessageType.ANSWER, message: 'x', details: {} } as unknown as AgentMessage;
        expect(answerCitationsOf(bare)).toEqual([]);
        expect(linkCitationMarkers(`Due in 30 days [cite:${A}:p1-1].`, answerCitationsOf(bare))).toBe(
            'Due in 30 days.',
        );
    });

    it('reads none from other messages', () => {
        expect(answerCitationsOf(message(AgentMessageType.THOUGHT))).toBeUndefined();
    });
});
