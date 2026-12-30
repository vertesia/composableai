import type { ContentObject } from '@vertesia/common';
import { describe, expect, it } from 'vitest';
import { getDocumentLanguage } from './documentLanguage';

const withLanguages = (languages?: string[]) => ({ metadata: { languages } }) as Pick<ContentObject, 'metadata'>;

describe('getDocumentLanguage', () => {
    it('is the main language, as a language tag', () => {
        expect(getDocumentLanguage(withLanguages(['fr', 'en']))).toBe('fr');
        expect(getDocumentLanguage(withLanguages(['pt-br']))).toBe('pt-BR');
    });

    it('is unknown without a valid tag', () => {
        expect(getDocumentLanguage(withLanguages(['not a language']))).toBeUndefined();
        expect(getDocumentLanguage(withLanguages())).toBeUndefined();
        expect(getDocumentLanguage(undefined)).toBeUndefined();
    });
});
