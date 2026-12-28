import { describe, expect, it } from 'vitest';
import {
    describeResponseContent,
    describeResponseFields,
    formatResponseErrors,
    MAX_RESPONSE_SCHEMA_CHARS,
    MAX_RESPONSE_SCHEMA_FIELDS,
    parseResponseSchema,
    type ResponseField,
    responseFieldsToTaskFields,
    taskResultToResponseContent,
    validateResponseContent,
} from './response-schema.js';

const SCHEMA = {
    type: 'object',
    properties: {
        name: { type: 'string', title: 'Full name', minLength: 2, maxLength: 10 },
        email: { type: 'string', format: 'email' },
        replicas: { type: 'integer', minimum: 1, maximum: 5, default: 2 },
        ratio: { type: 'number' },
        notify: { type: 'boolean', description: 'Tell the team' },
        region: { type: 'string', enum: ['eu', 'us'] },
        tier: {
            type: 'string',
            oneOf: [
                { const: 'prod', title: 'Production' },
                { const: 'dev', title: 'Development' },
            ],
        },
        features: {
            type: 'array',
            items: {
                anyOf: [
                    { const: 'auth', title: 'Sign-in' },
                    { const: 'logs', title: 'Logs' },
                ],
            },
            minItems: 1,
            maxItems: 2,
        },
    },
    required: ['name', 'region'],
};

function fieldsOf(schema: unknown): ResponseField[] {
    const parsed = parseResponseSchema(schema);
    if (parsed.errors) throw new Error(formatResponseErrors(parsed.errors));
    return parsed.fields;
}

function field(schema: Record<string, unknown>) {
    return { type: 'object', properties: { value: schema } };
}

function schemaErrors(schema: unknown): string {
    return formatResponseErrors(parseResponseSchema(schema).errors ?? []);
}

describe('parseResponseSchema', () => {
    it('reads each kind of field, in the declared order', () => {
        expect(fieldsOf(SCHEMA).map(({ name, kind, required }) => [name, kind, required])).toEqual([
            ['name', 'text', true],
            ['email', 'text', false],
            ['replicas', 'number', false],
            ['ratio', 'number', false],
            ['notify', 'boolean', false],
            ['region', 'select', true],
            ['tier', 'select', false],
            ['features', 'multi_select', false],
        ]);
    });

    it('accepts the root keywords models add although they say nothing new', () => {
        const schema = {
            ...SCHEMA,
            $schema: 'https://json-schema.org/draft/2020-12/schema',
            additionalProperties: false,
            title: 'Deployment',
        };
        expect(schemaErrors(schema)).toBe('');
    });

    it.each([
        ['a pattern', field({ type: 'string', pattern: '^a+$' }), 'properties.value.pattern is not supported'],
        ['a reference', field({ $ref: '#/x' }), 'properties.value.type must be one of'],
        ['a nested object', field({ type: 'object', properties: {} }), 'properties.value.type must be one of'],
        [
            'a list of objects',
            field({ type: 'array', items: { type: 'object', properties: {} } }),
            'properties.value.items.properties is not supported',
        ],
        ['an open list', field({ type: 'array', items: { type: 'string' } }), 'properties.value.items.enum must list'],
        ['an unknown format', field({ type: 'string', format: 'ipv4' }), 'properties.value.format must be one of'],
        ['a type union', field({ type: ['string', 'null'] }), 'properties.value.type must be one of'],
        ['a condition', { ...field({ type: 'string' }), if: {} }, 'if is not supported'],
        ['extra answer fields', { ...field({ type: 'string' }), additionalProperties: true }, 'additionalProperties'],
        ['numbers as options', field({ type: 'string', enum: [1, 2] }), 'properties.value.enum must be an array of'],
        [
            'an option without a title',
            field({ type: 'string', oneOf: [{ const: 'a' }] }),
            'properties.value.oneOf.0 must be an object',
        ],
        ['no field', { type: 'object', properties: {} }, 'properties must declare at least one field'],
        ['a required field it does not declare', { ...field({ type: 'string' }), required: ['x'] }, "names 'x'"],
        [
            'a default that is not an answer',
            field({ type: 'integer', default: 1.5 }),
            'properties.value.default must be',
        ],
        ['a negative length', field({ type: 'string', minLength: -1 }), 'properties.value.minLength must be a whole'],
        [
            'a fraction of a length',
            field({ type: 'string', maxLength: 2.5 }),
            'properties.value.maxLength must be a whole',
        ],
        [
            'a negative number of choices',
            field({ type: 'array', items: { enum: ['a'] }, maxItems: -1 }),
            'properties.value.maxItems must be a whole',
        ],
        [
            'lengths no text has',
            field({ type: 'string', minLength: 5, maxLength: 2 }),
            'properties.value.maxLength must not be less than minLength',
        ],
        [
            'limits no number is within',
            field({ type: 'number', minimum: 3, maximum: 1 }),
            'properties.value.maximum must not be less than minimum',
        ],
        [
            'limits no whole number is within',
            field({ type: 'integer', minimum: 1.2, maximum: 1.8 }),
            'properties.value.maximum must leave a whole number',
        ],
        [
            'a number of choices nobody can make',
            field({ type: 'array', items: { enum: ['a', 'b', 'c'] }, minItems: 2, maxItems: 1 }),
            'properties.value.maxItems must not be less than minItems',
        ],
        [
            'more choices than there are options',
            field({ type: 'array', items: { enum: ['a', 'b'] }, minItems: 3 }),
            'properties.value.minItems must not be more than the number of options',
        ],
        ['an option listed twice', field({ type: 'string', enum: ['a', 'b', 'a'] }), "properties.value.enum lists 'a'"],
        [
            'a titled option listed twice',
            field({
                type: 'array',
                items: {
                    anyOf: [
                        { const: 'a', title: 'One' },
                        { const: 'a', title: 'Two' },
                    ],
                },
            }),
            "properties.value.items.anyOf lists 'a'",
        ],
        ...['', '__proto__', 'constructor', 'prototype'].map((name): [string, unknown, string] => [
            `a field named '${name}'`,
            { type: 'object', properties: Object.fromEntries([[name, { type: 'string' }]]) },
            `properties.${name} cannot be the name of a field`,
        ]),
        ['an array root', { type: 'array' }, "type must be 'object'"],
        ['something else than an object', 'text', 'the schema must be a JSON Schema object'],
    ])('refuses %s, naming where it is', (_name, schema, message) => {
        expect(schemaErrors(schema)).toContain(message);
    });

    it('accepts limits that leave a single answer', () => {
        const single = {
            text: { type: 'string', minLength: 0, maxLength: 0 },
            number: { type: 'integer', minimum: 2, maximum: 2 },
            choices: { type: 'array', items: { enum: ['a', 'b'] }, minItems: 2, maxItems: 2 },
        };
        expect(schemaErrors({ type: 'object', properties: single })).toBe('');
    });

    it('reports every problem at once', () => {
        const errors = parseResponseSchema({
            type: 'object',
            properties: { a: { type: 'string', pattern: 'x' }, b: { type: 'object' } },
        }).errors;
        expect(errors?.map((error) => error.path)).toEqual(['properties.a.pattern', 'properties.b.type']);
    });

    it('limits the number of fields and the size of the schema', () => {
        const withFields = (count: number) => ({
            type: 'object',
            properties: Object.fromEntries(Array.from({ length: count }, (_, i) => [`f${i}`, { type: 'string' }])),
        });
        expect(schemaErrors(withFields(MAX_RESPONSE_SCHEMA_FIELDS))).toBe('');
        expect(schemaErrors(withFields(MAX_RESPONSE_SCHEMA_FIELDS + 1))).toContain('at most 20 fields');
        expect(schemaErrors(field({ type: 'string', title: 'x'.repeat(MAX_RESPONSE_SCHEMA_CHARS) }))).toContain(
            'at most 8000 characters',
        );
    });
});

describe('validateResponseContent', () => {
    const fields = fieldsOf(SCHEMA);
    const valid = { name: 'Ada', region: 'eu' };

    it('accepts a complete answer and one with only the required fields', () => {
        expect(validateResponseContent(fields, valid)).toEqual([]);
        expect(
            validateResponseContent(fields, {
                ...valid,
                email: 'ada@example.com',
                replicas: 3,
                ratio: 0.5,
                notify: false,
                tier: 'prod',
                features: ['auth', 'logs'],
            }),
        ).toEqual([]);
    });

    it.each([
        ['name', undefined, 'required'],
        ['name', 'A', 'min_length'],
        ['name', 'Ada Lovelace Byron', 'max_length'],
        ['name', 7, 'type'],
        ['email', 'ada', 'format'],
        ['replicas', 1.5, 'type'],
        ['replicas', '3', 'type'],
        ['replicas', 0, 'minimum'],
        ['replicas', 6, 'maximum'],
        ['notify', 'yes', 'type'],
        ['region', 'asia', 'option'],
        ['tier', 'Production', 'option'],
        ['features', 'auth', 'type'],
        ['features', [], 'min_items'],
        ['features', ['auth', 'x'], 'option'],
        ['features', ['auth', 'logs', 'auth'], 'max_items'],
        ['password', 'x', 'unknown_field'],
        ['constructor', 'x', 'unknown_field'],
    ])('refuses %s = %j as %s', (name, value, code) => {
        expect(validateResponseContent(fields, { ...valid, [name]: value })).toEqual([
            expect.objectContaining({ field: name, code }),
        ]);
    });

    it.each([
        ['date', '2026-02-28', true],
        ['date', '2026-02-30', false],
        ['date', '28/02/2026', false],
        ['date-time', '2026-02-28T09:30:00Z', true],
        ['date-time', '2026-02-28T09:30:00.5+01:00', true],
        ['date-time', '2026-02-30T09:30:00Z', false],
        ['date-time', '2026-02-28T09:30:00', false],
        ['uri', 'https://example.com/a?b=c', true],
        ['uri', 'example.com', false],
    ])('checks the %s format of %s', (format, value, ok) => {
        const errors = validateResponseContent(fieldsOf(field({ type: 'string', format })), { value });
        expect(errors.map((error) => error.code)).toEqual(ok ? [] : ['format']);
    });

    it('reads as one sentence', () => {
        expect(formatResponseErrors(validateResponseContent(fields, { region: 'asia', replicas: 9 }))).toBe(
            'name is required; replicas must be at most 5; region must be one of eu, us',
        );
    });
});

describe('the text form of a question and its answer', () => {
    const fields = fieldsOf(SCHEMA);

    it('lists every field with what it accepts', () => {
        expect(describeResponseFields(fields)).toBe(
            [
                '- Full name (required; 2 to 10 characters)',
                '- email (optional; an email address)',
                '- replicas (optional; a whole number; 1 to 5)',
                '- ratio (optional; a number)',
                '- notify (optional; yes or no): Tell the team',
                '- region (required; one of: eu, us)',
                '- tier (optional; one of: Production, Development)',
                '- features (optional; any of: Sign-in, Logs; 1 to 2 choices)',
            ].join('\n'),
        );
    });

    it('writes an answer with the titles the person saw', () => {
        expect(
            describeResponseContent(fields, { name: 'Ada', notify: false, tier: 'prod', features: ['auth', 'logs'] }),
        ).toBe('Full name: Ada\nnotify: no\ntier: Production\nfeatures: Sign-in, Logs');
    });

    it('writes the answer to a single field as its value', () => {
        expect(describeResponseContent(fieldsOf(field({ type: 'string' })), { value: 'blue' })).toBe('blue');
    });

    // An empty message is not sent, so an answer that leaves every optional field out still has to say something.
    it.each([
        ['only spaces', { type: 'string', title: 'Reason' }, '   '],
        ['no choice', { type: 'array', title: 'Reason', items: { enum: ['a'] } }, []],
    ])('names the single field whose answer is %s, so that the text is not blank', (_name, schema, value) => {
        expect(describeResponseContent(fieldsOf(field(schema)), { value }).trim()).toBe('Reason:');
    });

    it('leaves out a field without an answer, whatever its name', () => {
        const named = { type: 'object', properties: { toString: { type: 'boolean' }, note: { type: 'string' } } };
        expect(describeResponseContent(fieldsOf(named), { note: 'x' })).toBe('note: x');
    });

    it('never writes an empty answer', () => {
        expect(describeResponseContent(fieldsOf(field({ type: 'string' })), {})).toBe('No field was filled in.');
    });
});

describe('the task fields of a response schema', () => {
    const fields = fieldsOf(SCHEMA);

    it('keeps what a task field can say', () => {
        expect(responseFieldsToTaskFields(fields)).toEqual([
            { name: 'name', type: 'text', required: true, label: 'Full name' },
            { name: 'email', type: 'text', required: false, label: 'email' },
            { name: 'replicas', type: 'number', required: false, label: 'replicas', default: 2 },
            { name: 'ratio', type: 'number', required: false, label: 'ratio' },
            { name: 'notify', type: 'boolean', required: false, label: 'notify' },
            { name: 'region', type: 'select', required: true, label: 'region', options: ['eu', 'us'] },
            { name: 'tier', type: 'select', required: false, label: 'tier', options: ['prod', 'dev'] },
            { name: 'features', type: 'text', required: false, label: 'features (any of: auth, logs)' },
        ]);
    });

    it('reads back a multiple choice given as text through those fields', () => {
        const content = taskResultToResponseContent(fields, { name: 'Ada', region: 'eu', features: 'auth, logs' });
        expect(content).toEqual({ name: 'Ada', region: 'eu', features: ['auth', 'logs'] });
        expect(validateResponseContent(fields, content)).toEqual([]);
        expect(
            validateResponseContent(fields, taskResultToResponseContent(fields, { ...content, features: 'both' })),
        ).toEqual([expect.objectContaining({ field: 'features', code: 'option' })]);
    });
});
