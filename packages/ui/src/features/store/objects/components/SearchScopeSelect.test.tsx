import { cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../../../__tests__/test-utils.js';
import { SearchScopeSelect } from './SearchScopeSelect';

function open() {
    fireEvent.keyDown(screen.getByRole('button', { name: /Search in/ }), { key: 'Enter' });
}

describe('SearchScopeSelect', () => {
    afterEach(cleanup);

    it('says under each scope what it lists, and sets what this project shares apart', () => {
        renderWithProviders(
            <SearchScopeSelect
                scope="withShared"
                scopes={['project', 'withShared', 'sharedOnly', 'sharedByProject']}
                onChange={vi.fn()}
            />,
        );
        expect(screen.getByRole('button', { name: 'Search in: This project + shared with it' })).toBeTruthy();
        open();
        const items = screen.getAllByRole('menuitemradio');
        expect(items.map((item) => item.textContent)).toEqual([
            "This projectThis project's own content",
            'This project + shared with itPlus what other projects share with it',
            'Shared with this projectOnly what other projects share with it',
            'Shared by this projectWhat this project shares with others',
        ]);
        // One separator, right before the last scope.
        const separators = screen.getAllByRole('separator');
        expect(separators).toHaveLength(1);
        expect(separators[0].nextElementSibling).toBe(items[3]);
    });

    it('has no separator when this project shares nothing to list', () => {
        renderWithProviders(
            <SearchScopeSelect scope="project" scopes={['project', 'sharedOnly']} onChange={vi.fn()} />,
        );
        open();
        expect(screen.getAllByRole('menuitemradio')).toHaveLength(2);
        expect(screen.queryByRole('separator')).toBeNull();
    });
});
