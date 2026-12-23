import { describe, expect, it } from 'vitest';
import { emptyListState } from './emptyListState';

describe('emptyListState', () => {
    it('says nothing matches while a search or filters narrow the list, whatever the scope', () => {
        expect(emptyListState({ narrowed: true, scope: 'project', canUpload: true })).toBe('noMatch');
        expect(emptyListState({ narrowed: true, scope: 'sharedOnly', canUpload: false })).toBe('noMatch');
    });

    it('says nothing is shared in a shared scope, never offering to upload there', () => {
        expect(emptyListState({ narrowed: false, scope: 'sharedOnly', canUpload: true })).toBe('sharedWithProject');
        expect(emptyListState({ narrowed: false, scope: 'sharedByProject', canUpload: true })).toBe('sharedByProject');
    });

    it('offers to upload into an empty project only to who can, in the scopes that list this project', () => {
        expect(emptyListState({ narrowed: false, scope: 'project', canUpload: true })).toBe('upload');
        expect(emptyListState({ narrowed: false, scope: 'withShared', canUpload: true })).toBe('upload');
        expect(emptyListState({ narrowed: false, scope: 'project', canUpload: false })).toBe('noObjects');
    });
});
