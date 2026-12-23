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

    it('offers no target to choose: the menu holds the content settings, the name and the id are filters', () => {
        renderWithProviders(<VectorSearchWidget onChange={vi.fn()} refresh={0} />);
        openSettings();
        expect(screen.queryByRole('menuitemradio', { name: /^Name/ })).toBeNull();
        expect(screen.queryByRole('menuitemradio', { name: /^ID/ })).toBeNull();
        expect(screen.getByRole('menuitemcheckbox', { name: /^Words/ }).getAttribute('data-disabled')).toBeNull();
    });

    it('leaves an old link that filtered on the name to the filters', () => {
        window.history.replaceState(null, '', '/?filters=name:passer%20domesticus');
        const onChange = vi.fn();
        renderWithProviders(<VectorSearchWidget onChange={onChange} refresh={0} />);
        expect(field().value).toBe('');
        expect(onChange).not.toHaveBeenCalled();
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
