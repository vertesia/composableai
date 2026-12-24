import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { I18nProvider } from '../../../i18n/index.js';
import { DocumentSearchResults } from './DocumentSearchResults';
import { DocumentSearchProvider } from './search/DocumentSearchProvider';

const mocks = vi.hoisted(() => {
    const search = vi.fn();
    return { search, session: { store: { objects: { search } } } };
});

vi.mock('@vertesia/ui/session', () => ({ useUserSession: () => mocks.session }));
vi.mock('@vertesia/ui/router', () => ({ useNavigate: () => vi.fn() }));
vi.mock('../types/TypeRegistryProvider.js', () => ({ useTypeRegistry: () => ({ registry: undefined }) }));
vi.mock('../../facets/DocumentsFacetsNav', () => ({
    useDocumentFilterGroups: () => [],
    useDocumentFilterHandler: () => vi.fn(),
}));
vi.mock('./components/VectorSearchWidget', () => ({ VectorSearchWidget: () => <div data-testid="search-box" /> }));
vi.mock('./components/ContentOverview', () => ({ ContentOverview: () => null }));
vi.mock('./upload/useUploadHandler', () => ({ useDocumentUploadHandler: () => vi.fn() }));
vi.mock('./DocumentTable', () => ({
    DocumentTable: ({ objects }: { objects: unknown[] }) => <div data-testid="document-table">{objects.length}</div>,
}));

class IntersectionObserverMock {
    observe() {}
    unobserve() {}
    disconnect() {}
}

beforeEach(() => {
    vi.stubGlobal('IntersectionObserver', IntersectionObserverMock);
});

afterEach(() => {
    // Unmount before removing the stub: this hook runs before the shared setup's cleanup(), and an
    // effect that mounts in between would construct IntersectionObserver after it is gone.
    cleanup();
    vi.unstubAllGlobals();
    vi.clearAllMocks();
});

it('replaces the table with the error, keeps the toolbar, and shows the table again after a refresh', async () => {
    mocks.search.mockRejectedValueOnce(new Error('Search is down'));
    render(
        <I18nProvider lng="en">
            <DocumentSearchProvider>
                <DocumentSearchResults />
            </DocumentSearchProvider>
        </I18nProvider>,
    );

    expect(await screen.findByText('Search is down')).toBeTruthy();
    expect(screen.queryByTestId('document-table')).toBeNull();
    expect(screen.queryByText(/objects loaded/)).toBeNull();
    expect(screen.getByTestId('search-box')).toBeTruthy();

    mocks.search.mockResolvedValue({ results: [{ id: 'one' }], facets: {} });
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));

    expect(await screen.findByText('All 1 objects loaded.')).toBeTruthy();
    expect(screen.getByTestId('document-table').textContent).toBe('1');
    expect(screen.queryByText('Search is down')).toBeNull();
});
