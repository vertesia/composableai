import { describe, expect, it } from 'vitest';
import {
    applyFieldDecision,
    buildGroundedViewModel,
    citationPathToPointer,
    formatConfidencePercent,
    type GroundedExtractionFile,
    type GroundedFieldRecordV2,
    getConfidenceTier,
    getValueAtPointer,
    groundedSummaryOf,
    parseEditedValue,
    pointerToDisplayPath,
    propertyPatchForEdit,
    resolveFieldValueType,
    setValueAtPointer,
} from './grounded-extraction-model.js';

function record(pointer: string, extra: Partial<GroundedFieldRecordV2> = {}): GroundedFieldRecordV2 {
    return { pointer, path: '', confidence: 0.95, provenance: 'exact_text', evidence: [], ...extra };
}

function v2File(
    data: Record<string, unknown>,
    fields: GroundedFieldRecordV2[],
    extra: Partial<GroundedExtractionFile> = {},
): GroundedExtractionFile {
    return {
        version: 2,
        engine: 'opton',
        tier: 'standard',
        object_id: 'obj-1',
        run_id: 'run-1',
        generated_at: '2026-12-27T00:00:00Z',
        confidence_threshold: 0.8,
        verdict: 'good_to_go',
        review_fields: [],
        pages: { '1': { width: 612, height: 792 } },
        data,
        fields: Object.fromEntries(fields.map((field) => [field.pointer, field])),
        citations: [],
        ...extra,
    };
}

function v1File(extra: Partial<GroundedExtractionFile> = {}): GroundedExtractionFile {
    return {
        version: 1,
        object_id: 'obj-1',
        run_id: 'run-1',
        generated_at: '2026-01-01T00:00:00Z',
        verdict: 'needs_review',
        verdict_reason: 'The reviewer found missing rows.',
        pages: { '1': { width: 600, height: 800 } },
        data: { total: 100, lines: [{ price: 5 }] },
        citations: [
            {
                path: '$.data.total',
                page: 1,
                block_ids: [1],
                verified: false,
                source_text: '100',
                boxes: [{ x: 60, y: 80, w: 120, h: 40 }],
            },
            { path: 'lines[0].price', page: 2, block_ids: [], verified: true, confidence: 1, boxes: [] },
        ],
        ...extra,
    };
}

describe('pointers', () => {
    it('reads and writes keys that a dotted path cannot tell apart', () => {
        const data = { 'a.b': 1, by_year: { '2024': 5 }, 'x/y~z': true, rows: [{ price: 1 }, { price: 2 }] };
        expect(getValueAtPointer(data, '/a.b')).toBe(1);
        expect(getValueAtPointer(data, '/by_year/2024')).toBe(5);
        expect(getValueAtPointer(data, '/x~1y~0z')).toBe(true);
        expect(setValueAtPointer(data, '/by_year/2024', 6)).toMatchObject({ by_year: { '2024': 6 } });
        expect(setValueAtPointer(data, '/rows/1/price', 3)?.rows).toEqual([{ price: 1 }, { price: 3 }]);
        // The original is untouched.
        expect(data.rows[1].price).toBe(2);
    });

    it('creates the containers on the way to a missing value', () => {
        expect(setValueAtPointer({}, '/address/city', 'Paris')).toEqual({ address: { city: 'Paris' } });
        expect(setValueAtPointer({ address: null }, '/address/lines/0', 'x')).toEqual({ address: { lines: ['x'] } });
    });

    it('refuses a value that has no place in the data', () => {
        expect(setValueAtPointer({ address: 'Paris' }, '/address/city', 'Paris')).toBeUndefined();
        expect(setValueAtPointer({ rows: [] }, '/rows/3/price', 1)).toBeUndefined();
        expect(setValueAtPointer({}, '', 1)).toBeUndefined();
    });

    it('keeps a key named __proto__ as data', () => {
        const next = setValueAtPointer({}, '/__proto__/polluted', true);
        expect(Object.keys(next ?? {})).toEqual(['__proto__']);
        expect('polluted' in {}).toBe(false);
    });

    it('displays a number as an index only inside a list', () => {
        const data = { by_year: { '2024': 5 }, rows: [{ price: 1 }] };
        expect(pointerToDisplayPath('/by_year/2024', data)).toBe('by_year.2024');
        expect(pointerToDisplayPath('/rows/0/price', data)).toBe('rows[0].price');
    });

    it('converts the citation paths of v1 files', () => {
        expect(citationPathToPointer('$.data.line_items[2].unit_price')).toBe('/line_items/2/unit_price');
        expect(citationPathToPointer('tags[0]')).toBe('/tags/0');
        expect(citationPathToPointer('/already/a/pointer')).toBe('/already/a/pointer');
    });
});

describe('confidence', () => {
    it('sorts confidence into tiers around the threshold of the file', () => {
        expect(getConfidenceTier(0.95, 0.8)).toBe('high');
        expect(getConfidenceTier(0.898, 0.8)).toBe('high');
        expect(getConfidenceTier(0.894, 0.8)).toBe('check');
        expect(getConfidenceTier(0.84, 0.8)).toBe('check');
        expect(getConfidenceTier(0.72, 0.8)).toBe('low');
        expect(getConfidenceTier(0.92, 0.95)).toBe('low');
        expect(getConfidenceTier(undefined, 0.8)).toBe('unknown');
        expect(formatConfidencePercent(0.9873)).toBe('99%');
    });
});

describe('buildGroundedViewModel', () => {
    it('reads v2 fields, and counts only the fields that hold a value', () => {
        const model = buildGroundedViewModel(
            v2File(
                { vendor: 'Acme', approved: true, notes: null, total: 142.5 },
                [
                    record('/vendor', {
                        confidence: 0.999,
                        evidence: [
                            { page: 1, bb_norm: [0.1, 0.2, 0.25, 0.03], excerpt: 'Acme' },
                            { page: 3, bb_norm: [0.1, 0.5, 0.25, 0.03], excerpt: 'ACME' },
                        ],
                    }),
                    record('/approved', { provenance: 'image_read', reviewed: true }),
                    record('/notes', { provenance: 'inferred' }),
                    record('/total', {
                        confidence: 0.64,
                        provenance: 'ocr',
                        disputed: true,
                        needs_review: true,
                        evidence: [{ page: 1, bb_norm: [0.7, 0.4, 0.1, 0.02] }],
                    }),
                ],
                { review_fields: ['/total'] },
            ),
        );

        expect(model.fields.get('/vendor')).toMatchObject({ provenance: 'exact_text', confidenceTier: 'high' });
        expect(model.fields.get('/vendor')?.evidence.map((ev) => [ev.page, ev.index])).toEqual([
            [1, 0],
            [3, 1],
        ]);
        expect(model.fields.get('/total')).toMatchObject({ needsReview: true, disputed: true, confidenceTier: 'low' });
        expect(model.evidenceByPage.get(1)?.map((ev) => ev.pointer)).toEqual(['/vendor', '/total']);
        expect(model.breakdown.groups).toMatchObject({ exactText: 1, ocr: 1, verifierConfirmed: 1, inferred: 0 });
        expect(model.breakdown).toMatchObject({ totalTracked: 3, totalVerified: 3, modelVerified: 1 });
        expect(model.breakdown.reviewFields.map((field) => field.pointer)).toEqual(['/total']);
    });

    it('shows a required field the document did not give as an empty field to review', () => {
        const model = buildGroundedViewModel(
            v2File({ vendor: 'Acme' }, [record('/vendor')], {
                verdict: 'needs_review',
                review_fields: ['/address/city'],
            }),
        );
        expect(model.displayData).toEqual({ vendor: 'Acme', address: { city: null } });
        expect(model.fields.get('/address/city')).toMatchObject({ needsReview: true, path: 'address.city' });
        expect([...model.reviewPointers]).toEqual(['/address', '/address/city']);
    });

    it('keeps a list that needs a review in the queue, with its own pointer', () => {
        const model = buildGroundedViewModel(
            v2File({ lines: [{ price: 1 }] }, [record('/lines/0/price')], { review_fields: ['/lines'] }),
        );
        expect(model.breakdown.reviewFields.map((field) => field.pointer)).toEqual(['/lines']);
        expect(model.displayData).toEqual({ lines: [{ price: 1 }] });
    });

    it('reads the citations of a v1 file, with its boxes in PDF points', () => {
        const model = buildGroundedViewModel(v1File());
        expect(model.fields.get('/total')).toMatchObject({ needsReview: true, provenance: 'image_read' });
        expect(model.fields.get('/total')?.evidence[0].boxes).toEqual([[0.1, 0.1, 0.2, 0.05]]);
        expect(model.fields.get('/lines/0/price')).toMatchObject({ needsReview: false, provenance: 'exact_text' });
        expect(model.breakdown).toMatchObject({ totalTracked: 2, digitallyVerified: 1 });
    });
});

describe('resolveFieldValueType', () => {
    const schema = {
        type: 'object',
        properties: {
            total: { type: ['number', 'null'] },
            count: { anyOf: [{ type: 'null' }, { type: 'integer' }] },
            paid: { type: 'boolean' },
            status: { type: 'string', enum: ['open', 'closed', null] },
            lines: { type: 'array', items: { $ref: '#/$defs/Line' } },
        },
        $defs: { Line: { type: 'object', properties: { price: { type: 'number' } } } },
    };

    it('takes the type from the schema, also for a field with no value', () => {
        const data = { total: null, lines: [{ price: null }] };
        expect(resolveFieldValueType(data, '/total', schema)).toEqual({ kind: 'number' });
        expect(resolveFieldValueType(data, '/count', schema)).toEqual({ kind: 'integer' });
        expect(resolveFieldValueType(data, '/paid', schema)).toEqual({ kind: 'boolean' });
        expect(resolveFieldValueType(data, '/status', schema)).toEqual({ kind: 'string', options: ['open', 'closed'] });
        expect(resolveFieldValueType(data, '/lines/0/price', schema)).toEqual({ kind: 'number' });
    });

    it('takes the type of the value, then of the other rows, without a schema', () => {
        const data = { total: 5, lines: [{ price: 3 }, { price: null }], tags: ['a', null], notes: null };
        expect(resolveFieldValueType(data, '/total')).toEqual({ kind: 'number' });
        expect(resolveFieldValueType(data, '/lines/1/price')).toEqual({ kind: 'number' });
        expect(resolveFieldValueType(data, '/tags/1')).toEqual({ kind: 'string' });
        expect(resolveFieldValueType(data, '/notes')).toEqual({ kind: 'string' });
    });

    it('ends on a schema that refers to itself', () => {
        const loop = { properties: { a: { $ref: '#/$defs/A' } }, $defs: { A: { $ref: '#/$defs/A' } } };
        expect(resolveFieldValueType({ a: true }, '/a', loop)).toEqual({ kind: 'boolean' });
    });
});

describe('parseEditedValue', () => {
    it('keeps the type of the field, and refuses text that has another one', () => {
        expect(parseEditedValue(' 42.5 ', { kind: 'number' }, 10)).toEqual({ ok: true, value: 42.5 });
        expect(parseEditedValue('.5', { kind: 'number' }, 10)).toEqual({ ok: true, value: 0.5 });
        expect(parseEditedValue('42.', { kind: 'number' }, 10)).toEqual({ ok: true, value: 42 });
        expect(parseEditedValue('1.5e-2', { kind: 'number' }, 10)).toEqual({ ok: true, value: 0.015 });
        expect(parseEditedValue('-3', { kind: 'integer' }, 10)).toEqual({ ok: true, value: -3 });
        expect(parseEditedValue('1,250', { kind: 'number' }, 10)).toEqual({ ok: false });
        expect(parseEditedValue('0x1F', { kind: 'number' }, 10)).toEqual({ ok: false });
        expect(parseEditedValue(`${'0'.repeat(10000)}x`, { kind: 'number' }, 10)).toEqual({ ok: false });
        expect(parseEditedValue('2.5', { kind: 'integer' }, 10)).toEqual({ ok: false });
        expect(parseEditedValue('False', { kind: 'boolean' }, true)).toEqual({ ok: true, value: false });
        expect(parseEditedValue('no', { kind: 'boolean' }, true)).toEqual({ ok: false });
        // A text that looks like a number stays a text: `007` is not 7.
        expect(parseEditedValue('007', { kind: 'string' }, 'x')).toEqual({ ok: true, value: '007' });
    });

    it('empties a field', () => {
        expect(parseEditedValue('', { kind: 'number' }, 10)).toEqual({ ok: true, value: null });
        expect(parseEditedValue('', { kind: 'string' }, null)).toEqual({ ok: true, value: null });
        expect(parseEditedValue('', { kind: 'string' }, 'x')).toEqual({ ok: true, value: '' });
    });
});

describe('applyFieldDecision', () => {
    const toReview = (pointer: string, confidence = 0.6) =>
        record(pointer, { confidence, needs_review: true, disputed: true, provenance: 'ocr' });

    it('records the edit, and promotes the verdict once nothing is left to review', () => {
        const file = v2File({ total: 100, tax: 5 }, [toReview('/total'), toReview('/tax')], {
            verdict: 'needs_review',
            review_fields: ['/total', '/tax'],
            confidence: 0.6,
            citations: [
                { path: 'total', pointer: '/total', page: 1, block_ids: [], verified: false, boxes: [], value: '100' },
            ],
        });

        const first = applyFieldDecision(file, { pointer: '/total', value: 105 });
        expect(first?.data).toEqual({ total: 105, tax: 5 });
        expect(first?.fields?.['/total']).toMatchObject({
            provenance: 'human_edited',
            confidence: 1,
            needs_review: false,
            disputed: false,
        });
        expect(first?.citations[0]).toMatchObject({ value: '105', verified: true, provenance: 'human_edited' });
        expect(first).toMatchObject({ verdict: 'needs_review', review_fields: ['/tax'], confidence: 0.8 });
        expect(first?.verdict_reason).toBe('1 field(s) still need a review.');

        const second = first && applyFieldDecision(first, { pointer: '/tax', accept: true });
        expect(second?.data).toEqual({ total: 105, tax: 5 });
        expect(second).toMatchObject({ verdict: 'good_to_go', review_fields: [], confidence: 1 });
    });

    it('does not promote a document that was not read to its end', () => {
        const file = v2File({ total: 100 }, [toReview('/total')], {
            verdict: 'needs_review',
            review_fields: ['/total'],
            pages_failed: 2,
        });
        const next = applyFieldDecision(file, { pointer: '/total', accept: true });
        expect(next).toMatchObject({ verdict: 'needs_review', review_fields: [] });
        expect(next?.verdict_reason).toBe('2 page(s) failed to read.');
    });

    it('accepts what still needs a review in a list, and leaves the other fields as they were', () => {
        const file = v2File({ lines: [{ price: 1, sku: 'a' }] }, [toReview('/lines/0/price'), record('/lines/0/sku')], {
            verdict: 'needs_review',
            review_fields: ['/lines', '/lines/0/price'],
        });
        const next = applyFieldDecision(file, { pointer: '/lines', accept: true });
        expect(next).toMatchObject({ verdict: 'good_to_go', review_fields: [] });
        expect(next?.fields?.['/lines/0/price'].provenance).toBe('human_edited');
        expect(next?.fields?.['/lines/0/sku'].provenance).toBe('exact_text');
    });

    it('fills a required field the document did not give', () => {
        const file = v2File({}, [], { verdict: 'needs_review', review_fields: ['/address/city'] });
        const next = applyFieldDecision(file, { pointer: '/address/city', value: 'Paris' });
        expect(next?.data).toEqual({ address: { city: 'Paris' } });
        expect(next?.fields?.['/address/city']).toMatchObject({ path: 'address.city', provenance: 'human_edited' });
        expect(next?.verdict).toBe('good_to_go');
    });

    it('keeps the verdict of a v1 file: it does not say what the verdict rests on', () => {
        const next = applyFieldDecision(v1File(), { pointer: '/total', value: 120 });
        expect(next?.data).toMatchObject({ total: 120 });
        expect(next?.citations[0]).toMatchObject({ verified: true, value: '120', provenance: 'human_edited' });
        expect(next).toMatchObject({ verdict: 'needs_review', verdict_reason: 'The reviewer found missing rows.' });
        expect(next).not.toHaveProperty('fields');
        expect(next).not.toHaveProperty('review_fields');
    });
});

describe('propertyPatchForEdit', () => {
    const extracted = { total: 100, lines: [{ price: 1 }, { price: 2 }] };

    it('writes only the edited property, on top of what the document has now', () => {
        const properties = { total: 100, owner: 'Ana', lines: [{ price: 1, note: 'kept' }, { price: 2 }] };
        expect(propertyPatchForEdit(properties, extracted, '/total', 105)).toEqual({ total: 105 });
        expect(propertyPatchForEdit(properties, extracted, '/lines/0/price', 9)).toEqual({
            lines: [{ price: 9, note: 'kept' }, { price: 2 }],
        });
    });

    it('refuses to write in a list whose rows moved', () => {
        const properties = { lines: [{ price: 2 }, { price: 1 }] };
        expect(propertyPatchForEdit(properties, extracted, '/lines/0/price', 9)).toBeUndefined();
        expect(propertyPatchForEdit({ lines: [] }, extracted, '/lines/1/price', 9)).toBeUndefined();
    });

    it('can repeat an edit whose file did not save', () => {
        const properties = { lines: [{ price: 9 }, { price: 2 }] };
        expect(propertyPatchForEdit(properties, extracted, '/lines/0/price', 9)).toEqual(properties);
    });

    it('writes the whole extracted value when the document does not have the property', () => {
        expect(propertyPatchForEdit({}, extracted, '/lines/1/price', 9)).toEqual({
            lines: [{ price: 1 }, { price: 9 }],
        });
    });
});

describe('groundedSummaryOf', () => {
    it('reads the verdict from the metadata of the document', () => {
        expect(
            groundedSummaryOf({
                grounded: { verdict: 'needs_review', verdict_reason: 'Low.', review_field_count: 2 },
            }),
        ).toEqual({ verdict: 'needs_review', verdictReason: 'Low.', reviewCount: 2 });
        expect(groundedSummaryOf({ grounded: { verdict: 'good_to_go' } })).toEqual({ verdict: 'good_to_go' });
        expect(groundedSummaryOf({ grounded: {} })).toBeUndefined();
        expect(groundedSummaryOf(undefined)).toBeUndefined();
    });
});
