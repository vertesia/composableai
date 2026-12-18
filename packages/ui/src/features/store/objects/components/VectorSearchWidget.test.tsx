import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../../../__tests__/test-utils.js';
import { VectorSearchWidget } from './VectorSearchWidget';

vi.mock('@vertesia/ui/session', () => ({
    useUserSession: () => ({
        client: {
            projects: {
                retrieve: vi.fn(),
            },
        },
        project: undefined,
    }),
}));

function openSettings() {
    fireEvent.keyDown(screen.getByRole('button', { name: /Search settings/ }), { key: 'Enter' });
}

/** The field, also while the menu is open (a modal menu hides the rest of the page from the accessibility tree). */
function field() {
    return screen.getByRole('textbox', { hidden: true }) as HTMLInputElement;
}

function search(text: string) {
    const input = field();
    fireEvent.change(input, { target: { value: text } });
    fireEvent.keyDown(input, { key: 'Enter' });
}

describe('VectorSearchWidget', () => {
    afterEach(() => {
        cleanup();
        window.history.replaceState(null, '', '/');
    });

    it('does not clear search on empty initial render or parent rerender', async () => {
        const initialOnChange = vi.fn();
        const nextOnChange = vi.fn();
        const { getByRole, rerender } = renderWithProviders(
            <VectorSearchWidget onChange={initialOnChange} refresh={0} />,
        );

        rerender(<VectorSearchWidget onChange={nextOnChange} refresh={0} />);

        expect(initialOnChange).not.toHaveBeenCalled();
        expect(nextOnChange).not.toHaveBeenCalled();

        fireEvent.change(getByRole('textbox'), { target: { value: 'tokyo tower' } });

        expect(nextOnChange).not.toHaveBeenCalled();

        fireEvent.change(getByRole('textbox'), { target: { value: '' } });

        await waitFor(() => {
            expect(nextOnChange).toHaveBeenCalledTimes(1);
        });
        expect(nextOnChange).toHaveBeenCalledWith(undefined);
    });

    it('searches the content by default, which needs embeddings, and names it in the placeholder', () => {
        const onChange = vi.fn();
        renderWithProviders(<VectorSearchWidget onChange={onChange} refresh={0} />);
        expect(screen.getByRole('textbox').getAttribute('placeholder')).toBe('Search by content');

        // An id is no longer recognised by its shape: without embeddings, nothing is searched.
        search('6af775ba7851fad18bb60975');
        expect(onChange).not.toHaveBeenCalled();
    });

    it('searches the name or the id when chosen, without embeddings, and greys out the content settings', () => {
        const onChange = vi.fn();
        renderWithProviders(<VectorSearchWidget onChange={onChange} refresh={0} />);
        openSettings();
        expect(screen.getByRole('menuitemcheckbox', { name: /^Words/ }).getAttribute('data-disabled')).toBeNull();
        fireEvent.click(screen.getByRole('menuitemradio', { name: /^Name/ }));
        expect(screen.getByRole('menuitemcheckbox', { name: /^Words/ }).getAttribute('data-disabled')).not.toBeNull();
        expect(new URL(window.location.href).searchParams.get('search_in')).toBe('name');
        expect(field().getAttribute('placeholder')).toBe('Search by name');

        search(' moineau ');
        expect(onChange).toHaveBeenLastCalledWith({ name: 'moineau' });

        // A change of target runs the search on screen again.
        fireEvent.click(screen.getByRole('menuitemradio', { name: /^ID/ }));
        expect(onChange).toHaveBeenLastCalledWith({ id: 'moineau' });
    });

    it('opens an old link that filtered on the name with that text, on the name', async () => {
        window.history.replaceState(null, '', '/?filters=name:passer%20domesticus;status:[completed]');
        const onChange = vi.fn();
        renderWithProviders(<VectorSearchWidget onChange={onChange} refresh={0} />);

        await waitFor(() => expect(onChange).toHaveBeenCalledWith({ name: 'passer domesticus' }));
        expect(onChange).toHaveBeenCalledTimes(1);
        expect(field().value).toBe('passer domesticus');
        expect(new URL(window.location.href).searchParams.get('search_in')).toBe('name');
    });

    it('marks the gear and resets the targets and the content settings together', () => {
        renderWithProviders(<VectorSearchWidget onChange={vi.fn()} refresh={0} />);
        openSettings();
        fireEvent.click(screen.getByRole('menuitemradio', { name: /200/ }));
        expect(screen.getByText('Search settings changed')).toBeTruthy();

        fireEvent.click(screen.getByRole('menuitem', { name: 'Reset to defaults' }));
        expect(screen.queryByText('Search settings changed')).toBeNull();
    });
});
