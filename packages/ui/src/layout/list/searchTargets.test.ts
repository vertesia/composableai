import { describe, expect, it } from 'vitest';
import {
    labelInSentence,
    parseSearchTargets,
    searchPlaceholderTargets,
    serializeSearchTargets,
    toggleSearchTarget,
} from './searchTargets.js';

const targets = [
    { value: 'name', label: 'Name' },
    { value: 'id', label: 'ID' },
    { value: 'model', label: 'Model' },
    { value: 'tags', label: 'Tags' },
];
const all = targets.map((target) => target.value);

describe('parseSearchTargets', () => {
    it('reads the known targets in the list order, and falls back to the defaults', () => {
        expect(parseSearchTargets('tags,name,unknown', targets, all, true)).toEqual(['name', 'tags']);
        expect(parseSearchTargets(null, targets, ['name'], true)).toEqual(['name']);
        expect(parseSearchTargets('unknown', targets, ['name'], true)).toEqual(['name']);
    });

    it('keeps one target when they cannot be searched together', () => {
        expect(parseSearchTargets('model,tags', targets, ['name'], false)).toEqual(['model']);
    });
});

describe('serializeSearchTargets', () => {
    it('leaves the defaults out of the URL', () => {
        expect(serializeSearchTargets(['id', 'name', 'model', 'tags'], all)).toBeUndefined();
        expect(serializeSearchTargets(['name', 'tags'], all)).toBe('name,tags');
    });
});

describe('toggleSearchTarget', () => {
    it('keeps the list order and never unchecks the last target', () => {
        expect(toggleSearchTarget(targets, ['tags'], 'name', true)).toEqual(['name', 'tags']);
        expect(toggleSearchTarget(targets, ['name', 'tags'], 'name', false)).toEqual(['tags']);
        expect(toggleSearchTarget(targets, ['tags'], 'tags', false)).toEqual(['tags']);
    });
});

describe('labelInSentence', () => {
    it('lowers the first letter of a word, not of an acronym, nor in German', () => {
        expect(labelInSentence('Name', 'en')).toBe('name');
        expect(labelInSentence('Run ID', 'fr')).toBe('run ID');
        expect(labelInSentence('ID', 'en')).toBe('ID');
        expect(labelInSentence('Name', 'de')).toBe('Name');
    });
});

describe('searchPlaceholderTargets', () => {
    it('names up to three targets as the language says "or", then the first three and an ellipsis', () => {
        expect(searchPlaceholderTargets(targets, ['model'], 'en')).toBe('model');
        expect(searchPlaceholderTargets(targets, ['name', 'model', 'tags'], 'en')).toBe('name, model, or tags');
        expect(searchPlaceholderTargets(targets, ['name', 'model'], 'fr')).toBe('name ou model');
        expect(searchPlaceholderTargets(targets, all, 'en')).toBe('name, ID, model…');
    });
});
