import { z } from 'zod';

/**
 * Evidence: the blocks of text of a document revision, located on the PDF the viewer shows, that an answer cites.
 * A block is named by its object and its block ID (`p<page>-<index>`); the server resolves a citation to a page and
 * regions on that page, so a client never computes coordinates.
 */

const ObjectIdSchema = z.string().min(1).max(64);
const BlockIdSchema = z
    .string()
    .regex(/^p[0-9]+-[0-9]+$/)
    .meta({ description: 'A block of the layout: `p<page>-<index>`, unique within one revision of one object.' });
const PageSchema = z.number().int().min(1).max(50_000);
const ContentEtagSchema = z.string().min(1).max(256);

/** `[x0, y0, x1, y1]` in PDF points, top-left origin, on the page as displayed. */
const RegionSchema = z
    .array(z.number())
    .length(4)
    .meta({
        description:
            'A rectangle `[x0, y0, x1, y1]` in PDF points with a top-left origin, on the page as displayed (its ' +
            'rotation and crop box applied).',
    });

export const EvidencePrecisionSchema = z.enum(['span', 'block', 'page', 'none']).meta({
    id: 'EvidencePrecision',
    description:
        'How precisely a citation is located: `span` (the regions cover the quoted lines), `block` (a whole block), ' +
        '`page` (the page only, no regions) or `none` (not located).',
});

export const SearchEvidencePayloadSchema = z
    .strictObject({
        query: z.string().min(1).max(4_000).meta({ description: 'What to find, in natural language or keywords.' }),
        object_ids: z
            .array(ObjectIdSchema)
            .min(1)
            .max(50)
            .meta({ description: 'The documents to search. Documents the caller cannot read are left out.' }),
        limit: z
            .number()
            .int()
            .min(1)
            .max(100)
            .optional()
            .meta({ description: 'Number of blocks to return, best first. Default 20.' }),
        pages: z.array(z.number().int().min(1)).min(1).max(50).optional().meta({
            description:
                'Optional 1-based page numbers to focus on (for example from search matched_locations). Omit to search all pages.',
        }),
    })
    .meta({ id: 'SearchEvidencePayload' });

export const EvidencePassageSchema = z
    .object({
        block_ids: z
            .array(BlockIdSchema)
            .min(1)
            .meta({
                description:
                    'The blocks of the passage, all on its page: a paragraph, a table row read across its cells, or a ' +
                    'heading with what follows it. Cite the passage with these IDs.',
            }),
        text: z.string(),
        matched: z.boolean().meta({
            description: 'Whether this passage matched the query; the others are its neighbours on the page.',
        }),
    })
    .meta({ id: 'EvidencePassage', description: 'One passage of a search result, in reading order.' });

export const EvidenceBlockSchema = z
    .object({
        object_id: ObjectIdSchema,
        block_ids: z.array(BlockIdSchema).min(1).meta({
            description: 'Every block of the result, in reading order: the blocks of all its passages.',
        }),
        content_etag: ContentEtagSchema.meta({ description: 'ETag of the content the passage was read from.' }),
        page: PageSchema,
        text: z.string().meta({ description: 'The text of all its passages, one after the other.' }),
        passages: z
            .array(EvidencePassageSchema)
            .min(1)
            .meta({
                description:
                    'The passage that matched the query and its neighbours on the page, in reading order. A neighbour ' +
                    'often holds the answer to a match that is only a heading, a label or the first row of a table.',
            }),
        score: z.number().meta({ description: 'Relevance to the query; only comparable within one response.' }),
    })
    .meta({
        id: 'EvidenceBlock',
        description: 'A search result: a passage of a document that matched the query, with its neighbours.',
    });

export const EvidenceUnavailableReasonSchema = z.enum(['not_found', 'no_layout', 'too_large']).meta({
    id: 'EvidenceUnavailableReason',
    description:
        '`not_found`: the object does not exist or the caller cannot read it. `no_layout`: the current content has ' +
        'no text layout yet (not a PDF, Word or PowerPoint file, or not processed since layouts were introduced). ' +
        '`too_large`: the documents of the search have more pages than one search reads; search it with fewer ' +
        'documents, or read it with its page citations.',
});

export const SearchEvidenceResponseSchema = z
    .object({
        blocks: z.array(EvidenceBlockSchema),
        unavailable: z
            .array(z.object({ object_id: ObjectIdSchema, reason: EvidenceUnavailableReasonSchema }))
            .meta({ description: 'The requested documents that could not be searched, and why.' }),
    })
    .meta({ id: 'SearchEvidenceResponse' });

export const EvidenceQuoteSchema = z
    .strictObject({
        exact: z.string().min(1).max(10_000).meta({ description: 'The quoted text, as it appears in the document.' }),
        prefix: z
            .string()
            .max(500)
            .optional()
            .meta({ description: 'Text just before the quote, to tell repeats apart.' }),
        suffix: z.string().max(500).optional().meta({ description: 'Text just after the quote.' }),
    })
    .meta({
        id: 'EvidenceQuote',
        description: 'A quote of the document, in the shape of the W3C Web Annotation `TextQuoteSelector`.',
    });

export const CitationRequestSchema = z
    .strictObject({
        block_ids: z
            .array(BlockIdSchema)
            .max(50)
            .optional()
            .meta({ description: 'Blocks cited, as returned by an evidence search of this object.' }),
        quote: EvidenceQuoteSchema.optional().meta({
            description:
                'A quote to locate, or to narrow the cited blocks to its lines. Matched after normalising case, ' +
                'whitespace, hyphenation and typographic punctuation.',
        }),
        page: PageSchema.optional().meta({ description: 'The page the quote is expected on, when known.' }),
    })
    .meta({ id: 'CitationRequest', description: 'One citation: blocks, a quote, or both.' });

export const ResolveCitationsPayloadSchema = z
    .strictObject({
        content_etag: ContentEtagSchema.optional().meta({
            description:
                'ETag of the content the citations were made on. When the content has changed since, block IDs no ' +
                'longer apply and those citations resolve to `none`.',
        }),
        citations: z.array(CitationRequestSchema).min(1).max(100),
    })
    .meta({ id: 'ResolveCitationsPayload' });

export const ResolvedCitationSchema = z
    .object({
        precision: EvidencePrecisionSchema,
        page: PageSchema.optional(),
        page_width: z.number().optional().meta({ description: 'Width of the page as displayed, in points.' }),
        page_height: z.number().optional().meta({ description: 'Height of the page as displayed, in points.' }),
        regions: z.array(RegionSchema),
        block_ids: z.array(BlockIdSchema).meta({ description: 'The blocks the regions belong to.' }),
        text: z.string().optional().meta({ description: 'The text of the located lines or blocks.' }),
        reason: z
            .enum(['unknown_block', 'stale_content', 'quote_not_found', 'no_layout', 'mixed_pages'])
            .optional()
            .meta({ description: 'Why the citation is less precise than requested.' }),
    })
    .meta({ id: 'ResolvedCitation' });

export const AnswerCitationSchema = ResolvedCitationSchema.extend({
    marker: z.string().meta({ description: 'The citation as the answer writes it, such as `[cite:<id>:p3-4]`.' }),
    object_id: ObjectIdSchema,
    content_etag: ContentEtagSchema.optional().meta({ description: 'ETag of the content the regions were read from.' }),
    rendition: z
        .string()
        .optional()
        .meta({ description: 'Name of the rendition the regions are drawn on, such as `PDF` for a Word file.' }),
    support: z
        .enum(['verified', 'supported', 'weak'])
        .optional()
        .meta({
            description:
                '`verified` when a model checked that the cited text states what its sentence says. Otherwise a ' +
                'lexical check: `supported`, or `weak` when the cited text shares few of the words or none of the ' +
                'numbers of the claim it follows, a citation to check before relying on it.',
        }),
}).meta({
    id: 'AnswerCitation',
    description: 'A citation of an agent answer, located on the page the viewer shows.',
});

export const ResolveCitationsResponseSchema = z
    .object({
        object_id: ObjectIdSchema,
        content_etag: ContentEtagSchema.optional().meta({ description: 'ETag of the current content.' }),
        pdf_sha256: z.string().optional().meta({ description: 'SHA-256 of the PDF the regions are drawn on.' }),
        rendition: z
            .string()
            .optional()
            .meta({
                description:
                    'Name of the rendition the regions are drawn on, such as `PDF` for a Word file; absent when they are ' +
                    "on the object's content.",
            }),
        citations: z.array(ResolvedCitationSchema).meta({ description: 'One per requested citation, in order.' }),
    })
    .meta({ id: 'ResolveCitationsResponse' });
