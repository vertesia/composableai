import { cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { renderWithProviders } from '../../__tests__/test-utils.js';
import { SearchTargetsMenu } from './SearchTargetsMenu.js';
import { useSearchTargets } from './useSearchTargets.js';

const targets = [
    { value: 'name', label: 'Name' },
    { value: 'model', label: 'Model', hint: 'The model it runs on' },
    { value: 'tags', label: 'Tags' },
];

function Field({ multiple }: { multiple: boolean }) {
    const search = useSearchTargets({ targets, multiple });
    return (
        <div>
            <input aria-label="Search" placeholder={search.placeholder} />
            <SearchTargetsMenu search={search} />
        </div>
    );
}

function open() {
    fireEvent.keyDown(screen.getByRole('button', { name: /Search settings/ }), { key: 'Enter' });
}

describe('SearchTargetsMenu', () => {
    afterEach(() => {
        cleanup();
        window.history.replaceState(null, '', '/');
    });

    it('checks the targets searched together, keeps them in the URL and names them in the placeholder', () => {
        renderWithProviders(<Field multiple />);
        const field = screen.getByRole('textbox', { name: 'Search' });
        expect(field.getAttribute('placeholder')).toBe('Search by name, model, or tags');
        open();
        fireEvent.click(screen.getByRole('menuitemcheckbox', { name: /^Name/ }));
        fireEvent.click(screen.getByRole('menuitemcheckbox', { name: /^Tags/ }));
        expect(field.getAttribute('placeholder')).toBe('Search by model');
        expect(new URL(window.location.href).searchParams.get('search_in')).toBe('model');
        // The last one stays.
        expect(screen.getByRole('menuitemcheckbox', { name: /^Model/ }).getAttribute('data-disabled')).not.toBeNull();
    });

    it('offers one target at a time as radio buttons, the first by default', () => {
        renderWithProviders(<Field multiple={false} />);
        const field = screen.getByRole('textbox', { name: 'Search' });
        expect(field.getAttribute('placeholder')).toBe('Search by name');
        open();
        expect(screen.queryByRole('menuitemcheckbox')).toBeNull();
        fireEvent.click(screen.getByRole('menuitemradio', { name: /^Model/ }));
        expect(field.getAttribute('placeholder')).toBe('Search by model');
        expect(new URL(window.location.href).searchParams.get('search_in')).toBe('model');
    });

    it('with one target, holds only the page settings, and is not shown without them', () => {
        function Single({ settings }: { settings: boolean }) {
            const search = useSearchTargets({ targets: targets.slice(0, 1), multiple: false });
            return <SearchTargetsMenu search={search}>{settings ? <p>Page settings</p> : undefined}</SearchTargetsMenu>;
        }
        renderWithProviders(<Single settings={false} />);
        expect(screen.queryByRole('button', { name: /Search settings/ })).toBeNull();
        cleanup();
        renderWithProviders(<Single settings />);
        open();
        expect(screen.queryByRole('menuitemradio')).toBeNull();
        expect(screen.queryByText('Search by')).toBeNull();
        expect(screen.getByText('Page settings')).toBeTruthy();
    });

    it('opens on the targets a link names', () => {
        window.history.replaceState(null, '', '/?search_in=tags');
        renderWithProviders(<Field multiple={false} />);
        expect(screen.getByRole('textbox', { name: 'Search' }).getAttribute('placeholder')).toBe('Search by tags');
    });
});
