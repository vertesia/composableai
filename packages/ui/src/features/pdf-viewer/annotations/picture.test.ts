import { describe, expect, it } from 'vitest';
import { outlineOf, pictureGeometry } from './picture.js';

describe('a picture', () => {
    it('has the same space whichever copy of it is shown', () => {
        const space = { crop_box: [0, 0, 842, 421], rotation: 0, user_unit: 1 };
        expect(pictureGeometry({ width: 4000, height: 2000 })).toEqual(space);
        expect(pictureGeometry({ width: 1596, height: 798 })).toEqual(space);
        expect(pictureGeometry({ width: 1000, height: 2000 }).crop_box).toEqual([0, 0, 421, 842]);
    });

    it('has lines with an outline that they stand out from', () => {
        expect(['#e03131', '#1971c2', '#000000'].map(outlineOf)).toEqual(['#ffffff', '#ffffff', '#ffffff']);
        expect(['#ffd43b', '#ffffff', '#40c057'].map(outlineOf)).toEqual(['#000000', '#000000', '#000000']);
    });
});
