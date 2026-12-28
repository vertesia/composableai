import type { TaskField } from './store/task.js';
import type * as Wire from './wire-types.generated.js';

/**
 * The JSON Schema subset that describes the answer to a question: the form schema of MCP elicitation. One flat object
 * of text, number, boolean and choice fields.
 *
 * A model can write these schemas, so nothing here compiles one: no `$ref`, no `pattern`, no general JSON Schema engine.
 * A keyword outside the subset is an error naming its path, never ignored, so that its author can correct it.
 */

/** More than this does not read as a question any more. */
export const MAX_RESPONSE_SCHEMA_FIELDS = 20;
export const MAX_RESPONSE_SCHEMA_CHARS = 8_000;

export type ResponseTextFormat = 'email' | 'uri' | 'date' | 'date-time';

export interface ResponseFieldOption {
    value: string;
    /** What to show for the value: its `title`, else the value itself. */
    label: string;
}

interface ResponseFieldBase {
    name: string;
    required: boolean;
    title?: string;
    description?: string;
}

/** One field of a response schema, in the form a form renderer or a validator needs it. */
export type ResponseField = ResponseFieldBase &
    (
        | { kind: 'text'; default?: string; minLength?: number; maxLength?: number; format?: ResponseTextFormat }
        | { kind: 'number'; default?: number; integer: boolean; minimum?: number; maximum?: number }
        | { kind: 'boolean'; default?: boolean }
        | { kind: 'select'; default?: string; options: ResponseFieldOption[] }
        | {
              kind: 'multi_select';
              default?: string[];
              options: ResponseFieldOption[];
              minItems?: number;
              maxItems?: number;
          }
    );

export interface ResponseSchemaError {
    /** Where the problem is, as a path in the schema (`properties.region.pattern`). Empty for the schema itself. */
    path: string;
    message: string;
}

export type ParsedResponseSchema =
    { fields: ResponseField[]; errors?: undefined } | { fields?: undefined; errors: ResponseSchemaError[] };

/** What a person does with a question: answers it, or says they will not. */
export type ResponseAction = Wire.ResponseAction;

export type ResponseContentErrorCode =
    | 'unknown_field'
    | 'required'
    | 'type'
    | 'min_length'
    | 'max_length'
    | 'format'
    | 'minimum'
    | 'maximum'
    | 'option'
    | 'min_items'
    | 'max_items';

export interface ResponseContentError {
    /** The field's name, which may be one the schema does not declare. */
    field: string;
    code: ResponseContentErrorCode;
    /** The limit, expected type or expected format the value misses, for codes that have one. */
    expected?: string | number;
    /** The problem in English. A form translates `code` instead. */
    message: string;
}

const ROOT_KEYWORDS = ['type', 'properties', 'required', 'title', 'description', 'additionalProperties', '$schema'];
const FIELD_KEYWORDS = ['type', 'title', 'description', 'default'];
/** Names an object treats specially, so that a value under them is dropped on its way to the agent. */
const RESERVED_FIELD_NAMES = ['__proto__', 'constructor', 'prototype'];
const TEXT_FORMATS: readonly string[] = ['email', 'uri', 'date', 'date-time'] satisfies ResponseTextFormat[];

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Reads a response schema into its fields, or into everything that is wrong with it. */
export function parseResponseSchema(schema: unknown): ParsedResponseSchema {
    if (!isRecord(schema)) return { errors: [{ path: '', message: 'must be a JSON Schema object' }] };
    if (JSON.stringify(schema).length > MAX_RESPONSE_SCHEMA_CHARS) {
        return { errors: [{ path: '', message: `must be at most ${MAX_RESPONSE_SCHEMA_CHARS} characters of JSON` }] };
    }

    const errors: ResponseSchemaError[] = [];
    const fail = (path: string, message: string) => {
        errors.push({ path, message });
    };
    rejectUnknownKeywords(schema, ROOT_KEYWORDS, '', fail);
    if (schema.type !== 'object') fail('type', "must be 'object'");
    if (schema.additionalProperties !== undefined && schema.additionalProperties !== false) {
        fail('additionalProperties', 'must be false or left out: an answer holds only the declared fields');
    }
    readOptionalString(schema, 'title', '', fail);
    readOptionalString(schema, 'description', '', fail);

    const properties = isRecord(schema.properties) ? schema.properties : {};
    const names = Object.keys(properties);
    if (names.length === 0) fail('properties', 'must declare at least one field');
    if (names.length > MAX_RESPONSE_SCHEMA_FIELDS) {
        fail('properties', `must declare at most ${MAX_RESPONSE_SCHEMA_FIELDS} fields`);
    }

    const required = readStringArray(schema, 'required', '', fail) ?? [];
    for (const name of required) {
        if (!names.includes(name)) fail('required', `names '${name}', which is not in properties`);
    }

    const fields: ResponseField[] = [];
    for (const name of names) {
        const field = readField(name, required.includes(name), properties[name], fail);
        if (field) fields.push(field);
    }
    return errors.length > 0 ? { errors } : { fields };
}

type Fail = (path: string, message: string) => void;

const childPath = (path: string, key: string) => (path ? `${path}.${key}` : key);

function rejectUnknownKeywords(value: object, known: readonly string[], path: string, fail: Fail): void {
    for (const key of Object.keys(value)) {
        if (!known.includes(key)) fail(childPath(path, key), 'is not supported');
    }
}

function readOptionalString(value: Record<string, unknown>, key: string, path: string, fail: Fail): string | undefined {
    const text = value[key];
    if (text === undefined || typeof text === 'string') return text;
    fail(childPath(path, key), 'must be a string');
    return undefined;
}

function readOptionalNumber(value: Record<string, unknown>, key: string, path: string, fail: Fail): number | undefined {
    const limit = value[key];
    if (limit === undefined || (typeof limit === 'number' && Number.isFinite(limit))) return limit;
    fail(childPath(path, key), 'must be a number');
    return undefined;
}

/** A length or a number of choices. */
function readOptionalCount(value: Record<string, unknown>, key: string, path: string, fail: Fail): number | undefined {
    const count = readOptionalNumber(value, key, path, fail);
    if (count === undefined || (Number.isInteger(count) && count >= 0)) return count;
    fail(childPath(path, key), 'must be a whole number, 0 or more');
    return undefined;
}

function readStringArray(value: Record<string, unknown>, key: string, path: string, fail: Fail): string[] | undefined {
    const items = value[key];
    if (items === undefined) return undefined;
    if (Array.isArray(items) && items.every((item) => typeof item === 'string')) return items;
    fail(childPath(path, key), 'must be an array of strings');
    return undefined;
}

function readField(name: string, required: boolean, value: unknown, fail: Fail): ResponseField | undefined {
    const path = `properties.${name}`;
    if (!name || RESERVED_FIELD_NAMES.includes(name)) {
        fail(path, 'cannot be the name of a field');
        return undefined;
    }
    if (!isRecord(value)) {
        fail(path, 'must be an object');
        return undefined;
    }
    const base: ResponseFieldBase = { name, required };
    const title = readOptionalString(value, 'title', path, fail);
    if (title) base.title = title;
    const description = readOptionalString(value, 'description', path, fail);
    if (description) base.description = description;

    const field = readFieldType(base, value, path, fail);
    if (!field || value.default === undefined) return field;
    const [invalid] = validateFieldValue(field, value.default);
    if (invalid) {
        fail(`${path}.default`, invalid.message);
        return undefined;
    }
    return { ...field, default: value.default } as ResponseField;
}

function readFieldType(
    base: ResponseFieldBase,
    value: Record<string, unknown>,
    path: string,
    fail: Fail,
): ResponseField | undefined {
    const known = (...keywords: string[]) => rejectUnknownKeywords(value, [...FIELD_KEYWORDS, ...keywords], path, fail);
    switch (value.type) {
        case 'string': {
            if (value.enum !== undefined || value.oneOf !== undefined) {
                known('enum', 'oneOf');
                const options = readOptions(value, 'oneOf', path, fail);
                return options && { ...base, kind: 'select', options };
            }
            known('minLength', 'maxLength', 'format');
            const format = readOptionalString(value, 'format', path, fail);
            if (format !== undefined && !TEXT_FORMATS.includes(format)) {
                fail(`${path}.format`, `must be one of ${TEXT_FORMATS.join(', ')}`);
            }
            const minLength = readOptionalCount(value, 'minLength', path, fail);
            const maxLength = readOptionalCount(value, 'maxLength', path, fail);
            if (minLength !== undefined && maxLength !== undefined && minLength > maxLength) {
                fail(`${path}.maxLength`, 'must not be less than minLength');
            }
            return { ...base, kind: 'text', minLength, maxLength, format: format as ResponseTextFormat | undefined };
        }
        case 'number':
        case 'integer': {
            known('minimum', 'maximum');
            const integer = value.type === 'integer';
            const minimum = readOptionalNumber(value, 'minimum', path, fail);
            const maximum = readOptionalNumber(value, 'maximum', path, fail);
            if (minimum !== undefined && maximum !== undefined) {
                if (minimum > maximum) {
                    fail(`${path}.maximum`, 'must not be less than minimum');
                } else if (integer && Math.ceil(minimum) > maximum) {
                    fail(`${path}.maximum`, 'must leave a whole number to answer with');
                }
            }
            return { ...base, kind: 'number', integer, minimum, maximum };
        }
        case 'boolean':
            known();
            return { ...base, kind: 'boolean' };
        case 'array': {
            known('items', 'minItems', 'maxItems');
            if (!isRecord(value.items)) {
                fail(`${path}.items`, 'must list the options, in enum or anyOf');
                return undefined;
            }
            rejectUnknownKeywords(value.items, ['type', 'enum', 'anyOf'], `${path}.items`, fail);
            if (value.items.type !== undefined && value.items.type !== 'string') {
                fail(`${path}.items.type`, "must be 'string'");
            }
            const options = readOptions(value.items, 'anyOf', `${path}.items`, fail);
            const minItems = readOptionalCount(value, 'minItems', path, fail);
            const maxItems = readOptionalCount(value, 'maxItems', path, fail);
            if (minItems !== undefined && maxItems !== undefined && minItems > maxItems) {
                fail(`${path}.maxItems`, 'must not be less than minItems');
            }
            if (options && minItems !== undefined && minItems > options.length) {
                fail(`${path}.minItems`, 'must not be more than the number of options');
            }
            return options && { ...base, kind: 'multi_select', options, minItems, maxItems };
        }
        default:
            fail(`${path}.type`, 'must be one of string, number, integer, boolean, array');
            return undefined;
    }
}

/** The options of a choice: `enum`, or `oneOf`/`anyOf` of `{ const, title }`. */
function readOptions(
    value: Record<string, unknown>,
    titledKeyword: 'oneOf' | 'anyOf',
    path: string,
    fail: Fail,
): ResponseFieldOption[] | undefined {
    const titled = value[titledKeyword];
    if (titled === undefined) {
        const values = readStringArray(value, 'enum', path, fail);
        if (values?.length) {
            rejectDuplicates(values, childPath(path, 'enum'), fail);
            return values.map((option) => ({ value: option, label: option }));
        }
        fail(childPath(path, 'enum'), `must list at least one option, or use ${titledKeyword}`);
        return undefined;
    }
    if (value.enum !== undefined) {
        fail(childPath(path, 'enum'), `cannot be combined with ${titledKeyword}`);
        return undefined;
    }
    const titledPath = childPath(path, titledKeyword);
    if (!Array.isArray(titled) || titled.length === 0) {
        fail(titledPath, 'must list at least one option');
        return undefined;
    }
    const options: ResponseFieldOption[] = [];
    titled.forEach((option: unknown, index) => {
        if (!isRecord(option) || typeof option.const !== 'string' || typeof option.title !== 'string') {
            fail(`${titledPath}.${index}`, "must be an object with a string 'const' and a string 'title'");
            return;
        }
        rejectUnknownKeywords(option, ['const', 'title'], `${titledPath}.${index}`, fail);
        options.push({ value: option.const, label: option.title });
    });
    rejectDuplicates(
        options.map((option) => option.value),
        titledPath,
        fail,
    );
    return options;
}

function rejectDuplicates(values: string[], path: string, fail: Fail): void {
    const repeated = values.find((value, index) => values.indexOf(value) !== index);
    if (repeated !== undefined) fail(path, `lists '${repeated}' more than once`);
}

const EMAIL = /^[^\s@]+@[^\s@]+$/;
const URI = /^[a-z][a-z0-9+.-]*:\S+$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const DATE_TIME = /^(\d{4}-\d{2}-\d{2})T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/i;

/** A real day: `Date` accepts 30 February and moves it into March. */
function isDate(value: string): boolean {
    if (!DATE.test(value)) return false;
    const date = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
}

function hasTextFormat(value: string, format: ResponseTextFormat): boolean {
    switch (format) {
        case 'email':
            return EMAIL.test(value);
        case 'uri':
            return URI.test(value);
        case 'date':
            return isDate(value);
        case 'date-time': {
            const day = DATE_TIME.exec(value)?.[1];
            return day !== undefined && isDate(day) && !Number.isNaN(Date.parse(value));
        }
    }
}

const TEXT_FORMAT_NAMES: Record<ResponseTextFormat, string> = {
    email: 'an email address',
    uri: 'a URL',
    date: 'a date written YYYY-MM-DD',
    'date-time': 'a date and time such as 2026-01-31T09:00:00Z',
};

/** What is wrong with one value, at most one problem per field so a form shows one message under it. */
function validateFieldValue(field: ResponseField, value: unknown): ResponseContentError[] {
    const error = (code: ResponseContentErrorCode, message: string, expected?: string | number) => [
        { field: field.name, code, message, ...(expected === undefined ? {} : { expected }) },
    ];
    switch (field.kind) {
        case 'text': {
            if (typeof value !== 'string') return error('type', 'must be text', 'text');
            const length = [...value].length;
            if (field.minLength !== undefined && length < field.minLength) {
                return error('min_length', `must be at least ${field.minLength} characters`, field.minLength);
            }
            if (field.maxLength !== undefined && length > field.maxLength) {
                return error('max_length', `must be at most ${field.maxLength} characters`, field.maxLength);
            }
            if (field.format && !hasTextFormat(value, field.format)) {
                return error('format', `must be ${TEXT_FORMAT_NAMES[field.format]}`, field.format);
            }
            return [];
        }
        case 'number': {
            if (typeof value !== 'number' || !Number.isFinite(value))
                return error('type', 'must be a number', 'number');
            if (field.integer && !Number.isInteger(value)) return error('type', 'must be a whole number', 'integer');
            if (field.minimum !== undefined && value < field.minimum) {
                return error('minimum', `must be at least ${field.minimum}`, field.minimum);
            }
            if (field.maximum !== undefined && value > field.maximum) {
                return error('maximum', `must be at most ${field.maximum}`, field.maximum);
            }
            return [];
        }
        case 'boolean':
            return typeof value === 'boolean' ? [] : error('type', 'must be true or false', 'boolean');
        case 'select':
            return field.options.some((option) => option.value === value)
                ? []
                : error('option', `must be one of ${optionValues(field.options)}`);
        case 'multi_select': {
            if (!Array.isArray(value)) return error('type', 'must be a list of options', 'array');
            if (!value.every((item) => field.options.some((option) => option.value === item))) {
                return error('option', `must only contain ${optionValues(field.options)}`);
            }
            if (field.minItems !== undefined && value.length < field.minItems) {
                return error('min_items', `must have at least ${field.minItems} selected`, field.minItems);
            }
            if (field.maxItems !== undefined && value.length > field.maxItems) {
                return error('max_items', `must have at most ${field.maxItems} selected`, field.maxItems);
            }
            return [];
        }
    }
}

const optionValues = (options: readonly ResponseFieldOption[]) => options.map((option) => option.value).join(', ');

/** Everything wrong with an answer, in field order. Empty when the answer is valid. */
export function validateResponseContent(
    fields: readonly ResponseField[],
    content: Record<string, unknown>,
): ResponseContentError[] {
    const errors: ResponseContentError[] = [];
    for (const field of fields) {
        const value = Object.hasOwn(content, field.name) ? content[field.name] : undefined;
        if (value !== undefined) {
            errors.push(...validateFieldValue(field, value));
        } else if (field.required) {
            errors.push({ field: field.name, code: 'required', message: 'is required' });
        }
    }
    for (const name of Object.keys(content)) {
        if (!fields.some((field) => field.name === name)) {
            errors.push({ field: name, code: 'unknown_field', message: 'is not a field of this question' });
        }
    }
    return errors;
}

/** Errors as one line a caller can read: `region is required; count must be at least 1`. */
export function formatResponseErrors(errors: readonly (ResponseContentError | ResponseSchemaError)[]): string {
    return errors
        .map((error) => {
            const subject = 'field' in error ? error.field : error.path || 'the schema';
            return `${subject} ${error.message}`;
        })
        .join('; ');
}

const fieldLabel = (field: ResponseField) => field.title ?? field.name;

/** The fields as a plain-text list, so a question stays complete where no form can be shown. */
export function describeResponseFields(fields: readonly ResponseField[]): string {
    return fields
        .map((field) => {
            const hints = [field.required ? 'required' : 'optional', ...describeConstraints(field)];
            const description = field.description ? `: ${field.description}` : '';
            return `- ${fieldLabel(field)} (${hints.join('; ')})${description}`;
        })
        .join('\n');
}

function describeConstraints(field: ResponseField): string[] {
    switch (field.kind) {
        case 'text':
            return [
                ...(field.format ? [TEXT_FORMAT_NAMES[field.format]] : []),
                ...describeRange('characters', field.minLength, field.maxLength),
            ];
        case 'number':
            return [field.integer ? 'a whole number' : 'a number', ...describeRange('', field.minimum, field.maximum)];
        case 'boolean':
            return ['yes or no'];
        case 'select':
            return [`one of: ${field.options.map((option) => option.label).join(', ')}`];
        case 'multi_select':
            return [
                `any of: ${field.options.map((option) => option.label).join(', ')}`,
                ...describeRange('choices', field.minItems, field.maxItems),
            ];
    }
}

function describeRange(unit: string, minimum: number | undefined, maximum: number | undefined): string[] {
    const suffix = unit ? ` ${unit}` : '';
    if (minimum !== undefined && maximum !== undefined) return [`${minimum} to ${maximum}${suffix}`];
    if (minimum !== undefined) return [`at least ${minimum}${suffix}`];
    return maximum === undefined ? [] : [`at most ${maximum}${suffix}`];
}

/**
 * A valid answer as text, for readers that take no structure. An answer to a single field is its value alone, unless
 * nothing of it would show: a message of only spaces is never sent.
 */
export function describeResponseContent(fields: readonly ResponseField[], content: Record<string, unknown>): string {
    const answered = fields.filter((field) => Object.hasOwn(content, field.name) && content[field.name] !== undefined);
    if (answered.length === 0) return 'No field was filled in.';
    if (fields.length === 1) {
        const value = describeValue(fields[0], content[fields[0].name]);
        if (value.trim()) return value;
    }
    return answered.map((field) => `${fieldLabel(field)}: ${describeValue(field, content[field.name])}`).join('\n');
}

function describeValue(field: ResponseField, value: unknown): string {
    if (field.kind === 'boolean') return value ? 'yes' : 'no';
    if (field.kind !== 'select' && field.kind !== 'multi_select') return String(value);
    const values: unknown[] = Array.isArray(value) ? value : [value];
    return values
        .map((item) => field.options.find((option) => option.value === item)?.label ?? String(item))
        .join(', ');
}

/**
 * The closest `TaskField` list, for a task reader that does not know `response_schema`. That list has no multiple
 * choice, so such a field becomes text that names its options.
 */
export function responseFieldsToTaskFields(fields: readonly ResponseField[]): TaskField[] {
    return fields.map(toTaskField);
}

function toTaskField(field: ResponseField): TaskField {
    const base = {
        name: field.name,
        label: fieldLabel(field),
        required: field.required,
        ...(field.default === undefined || field.kind === 'multi_select' ? {} : { default: field.default }),
    };
    switch (field.kind) {
        case 'text':
            return { ...base, type: 'text' };
        case 'number':
            return { ...base, type: 'number' };
        case 'boolean':
            return { ...base, type: 'boolean' };
        case 'select':
            return { ...base, type: 'select', options: field.options.map((option) => option.value) };
        case 'multi_select':
            return { ...base, type: 'text', label: `${base.label} (any of: ${optionValues(field.options)})` };
    }
}

/**
 * An answer given through the fields of {@link responseFieldsToTaskFields}, as the content its schema describes: a
 * multiple choice written there as text becomes the options it lists. Anything else is left for validation to judge.
 */
export function taskResultToResponseContent(
    fields: readonly ResponseField[],
    result: Record<string, unknown>,
): Record<string, unknown> {
    const content = { ...result };
    for (const field of fields) {
        const value = content[field.name];
        if (field.kind !== 'multi_select' || typeof value !== 'string') continue;
        content[field.name] = value
            .split(',')
            .map((item) => item.trim())
            .filter(Boolean);
    }
    return content;
}
