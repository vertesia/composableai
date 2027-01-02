import { describe, expect, it } from 'vitest';
import { outlineOf } from './picture.js';

describe('a picture', () => {
    it('has lines with an outline that they stand out from', () => {
        expect(['#e03131', '#1971c2', '#000000'].map(outlineOf)).toEqual(['#ffffff', '#ffffff', '#ffffff']);
        expect(['#ffd43b', '#ffffff', '#40c057'].map(outlineOf)).toEqual(['#000000', '#000000', '#000000']);
    });
});
