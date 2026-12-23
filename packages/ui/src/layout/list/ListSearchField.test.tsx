import { cleanup, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { renderWithProviders } from '../../__tests__/test-utils.js';
import { ListSearchField } from './ListSearchField.js';

function noop() {}

describe('ListSearchField', () => {
    afterEach(cleanup);

    it('puts the scope first, in the same block as the field', () => {
        renderWithProviders(
            <ListSearchField
                value=""
                onChange={noop}
                onSubmit={noop}
                placeholder="Search by name"
                scope={
                    <button type="button" aria-label="Scope: This project">
                        This project
                    </button>
                }
            />,
        );
        const block = document.querySelector('[data-slot="search-field"]');
        const scope = screen.getByRole('button', { name: 'Scope: This project' });
        expect(block?.firstElementChild?.getAttribute('data-slot')).toBe('search-scope');
        expect(block?.firstElementChild?.contains(scope)).toBe(true);
        expect(block?.contains(screen.getByRole('textbox', { name: 'Search' }))).toBe(true);
    });

    it('has no scope slot without a scope', () => {
        renderWithProviders(<ListSearchField value="" onChange={noop} onSubmit={noop} placeholder="Search by name" />);
        expect(document.querySelector('[data-slot="search-scope"]')).toBeNull();
    });
});
