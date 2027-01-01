import { expect, it } from 'vitest';
import { authorOf, matcherOf, peopleIn } from './filter.js';
import type { PdfAnnotation } from './types.js';

const note = (fields: Partial<PdfAnnotation>): PdfAnnotation => ({
    id: '1',
    page: 1,
    shape: { type: 'text', rect: [0, 0, 20, 20] },
    ...fields,
});

it('tells an author in the same way for each of their tokens', () => {
    expect(authorOf('user:1')).toBe('user:1');
    expect(authorOf('agent:a:p:1:user:1')).toBe(authorOf('agent:a:p:2:user:1'));
    expect(authorOf('agent:a:p:1:user:1')).not.toBe('user:1');
    expect(authorOf('agent:a:p:1:user:1')).not.toBe(authorOf('agent:a:p:1:user:2'));
    const service = (time: number) => `service_account:service_account:a:p:${time}`;
    expect(authorOf(service(1))).toBe(authorOf(service(2)));
    expect(authorOf(`agent:a:p:1:${service(1)}`)).toBe(authorOf(`agent:a:p:2:${service(2)}`));
});

it('lists who wrote an annotation or a reply once', () => {
    const replies = [
        { id: 'r1', text: 'Yes', author: 'user:2' },
        { id: 'r2', text: 'No', author: 'user:1' },
    ];
    expect(peopleIn([note({ author: 'user:1', replies }), note({})])).toEqual(['user:1', 'user:2']);
});

it('finds the words of the document that a comment is about', () => {
    const match = matcherOf({ text: 'thirty', people: ['user:1'] });
    expect(match(note({ author: 'user:1', quote: 'within Thirty days', text: 'Why?' }))).toBe(true);
    expect(match(note({ author: 'user:2', quote: 'within thirty days' }))).toBe(false);
});

it('finds what is assigned to someone, among what the rest of the filter finds', () => {
    const match = matcherOf({ text: 'why', people: [], assignee: 'user:1' });
    expect(match(note({ text: 'Why?', assignee: 'user:1' }))).toBe(true);
    expect(match(note({ text: 'Why?', assignee: 'user:2' }))).toBe(false);
    expect(match(note({ text: 'Done', assignee: 'user:1' }))).toBe(false);
    expect(match(note({ text: 'Why?', author: 'user:1' }))).toBe(false);
});

it('finds the name that the file of an imported annotation gives', () => {
    const imported = note({ text: 'Why?', importedFrom: { author: 'José Álvarez' } });
    expect(matcherOf({ text: ' alvarez ', people: [] })(imported)).toBe(true);
    expect(matcherOf({ text: '.*', people: [] })(imported)).toBe(false);
});
