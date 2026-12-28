import { renderHook } from '@testing-library/react';
import type { ContentObject } from '@vertesia/common';
import { describe, expect, it } from 'vitest';
import { useStableMediaObject } from './useStableMediaObject';

function video(overrides: Partial<ContentObject> = {}): ContentObject {
    return {
        id: 'object-1',
        content: { source: 'gs://bucket/bird.mov', etag: 'v1', type: 'video/quicktime' },
        metadata: { type: 'video', renditions: [{ name: 'web', content: { source: 'gs://bucket/bird.mp4' } }] },
        properties: { title: 'Bird' },
        ...overrides,
    } as unknown as ContentObject;
}

describe('useStableMediaObject', () => {
    it('keeps the same object when a reload changed nothing its media is loaded from', () => {
        const first = video();
        const { result, rerender } = renderHook(({ object }) => useStableMediaObject(object), {
            initialProps: { object: first },
        });

        // A page reload after an edit: a new object, a new tag, the same file.
        rerender({ object: video({ tags: ['blackbird'], properties: { title: 'Blackbird' } }) });

        expect(result.current).toBe(first);
    });

    it('takes the new object when its file changed (a replaced file)', () => {
        const { result, rerender } = renderHook(({ object }) => useStableMediaObject(object), {
            initialProps: { object: video() },
        });
        const replaced = video({
            content: { source: 'gs://bucket/bird-2.mov', etag: 'v2', type: 'video/quicktime' },
        } as Partial<ContentObject>);

        rerender({ object: replaced });

        expect(result.current).toBe(replaced);
    });
});
