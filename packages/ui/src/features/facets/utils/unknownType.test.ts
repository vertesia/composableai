import { describe, expect, it } from 'vitest';
import { unknownTypeLabel } from './unknownType';

describe('unknownTypeLabel', () => {
    it('shows a readable type id as it is', () => {
        expect(unknownTypeLabel('app:supplier-quality:capa:capa-action')).toBe('app:supplier-quality:capa:capa-action');
    });

    it('names a generated id as an unknown type with its short id, so several stay apart', () => {
        expect(unknownTypeLabel('665a28cd1512eecbeadacd28')).toBe('Unknown type ~adacd28');
        expect(unknownTypeLabel('665a28cd1512eecbeadacd28')).not.toBe(unknownTypeLabel('665a28cd1512eecbeadacd29'));
    });
});
