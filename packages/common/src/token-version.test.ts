import { describe, expect, it } from 'vitest';
import { compareJwtVersion, JWT_VERSION } from './token-version.js';

describe('JWT contract version', () => {
    it('keeps preparation at version zero, including missing claims', () => {
        expect(JWT_VERSION).toBe(0);
        expect(compareJwtVersion(undefined)).toBe('current');
        expect(compareJwtVersion(0)).toBe('current');
    });
    it('distinguishes both rollout directions', () => {
        expect(compareJwtVersion(undefined, 1)).toBe('older');
        expect(compareJwtVersion(0, 1)).toBe('older');
        expect(compareJwtVersion(1, 1)).toBe('current');
        expect(compareJwtVersion(2, 1)).toBe('newer');
    });
    it.each([null, '0', -1, 0.5, NaN, Infinity, {}, [], Number.MAX_SAFE_INTEGER + 1])(
        'rejects invalid version %j',
        (version) => {
            expect(compareJwtVersion(version)).toBe('invalid');
        },
    );
});
