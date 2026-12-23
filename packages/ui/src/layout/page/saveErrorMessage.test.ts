import { afterEach, describe, expect, it, vi } from 'vitest';
import { saveErrorMessage } from './saveErrorMessage.js';

afterEach(() => {
    vi.restoreAllMocks();
});

describe('saveErrorMessage', () => {
    it('shows a message of ours as is (a value that does not parse)', () => {
        expect(saveErrorMessage(new Error('Enter a number.'))).toBe('Enter a number.');
    });

    it('turns a server error into a short sentence, the details in the console', () => {
        const console = vi.spyOn(globalThis.console, 'error').mockImplementation(() => undefined);
        const conflict = Object.assign(new Error('Conflict: No matching document… Request: PUT …'), { status: 409 });

        expect(saveErrorMessage(conflict)).toBe('The object changed meanwhile. Reload it and try again.');
        expect(saveErrorMessage(Object.assign(new Error('Forbidden'), { status: 403 }))).toBe(
            'You are not allowed to change this.',
        );
        expect(saveErrorMessage(Object.assign(new Error('Internal'), { status: 500 }))).toBe(
            'The change could not be saved.',
        );
        expect(console).toHaveBeenCalledTimes(3);
    });

    it('falls back to a sentence for anything else', () => {
        expect(saveErrorMessage('nope')).toBe('The change could not be saved.');
    });
});
