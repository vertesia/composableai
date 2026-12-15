import { describe, expect, it } from 'vitest';
import { withoutEmbedUsermeta } from './vegaSpecSafety';

describe('withoutEmbedUsermeta', () => {
    it('drops the top-level usermeta that vega-embed reads its embed options from', () => {
        const spec = {
            mark: 'bar',
            data: { values: [{ a: 1 }] },
            usermeta: { embedOptions: { sourceHeader: '<img src=x onerror=alert(1)>', editorUrl: 'javascript:x' } },
        };

        expect(withoutEmbedUsermeta(spec)).toEqual({ mark: 'bar', data: { values: [{ a: 1 }] } });
        expect(spec.usermeta).toBeDefined();
    });

    it('returns a spec without usermeta unchanged', () => {
        const spec = { mark: 'line', vconcat: [{ mark: 'bar', usermeta: { note: 'kept' } }] };

        expect(withoutEmbedUsermeta(spec)).toBe(spec);
    });
});
