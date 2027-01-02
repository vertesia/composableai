import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { I18nProvider } from '../../../i18n/index.js';
import { DocumentSearchResults } from './DocumentSearchResults';
import { ObjectCompanionContext } from './ObjectCompanionContext';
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
vi.mock('./components/ContentOverview', () => ({
    ContentOverview: ({ renderFile }: { renderFile?: (page?: number) => ReactNode }) => (
        <div data-testid="overview">{renderFile ? renderFile(2) : 'The file'}</div>
    ),
}));
vi.mock('./upload/useUploadHandler', () => ({ useDocumentUploadHandler: () => vi.fn() }));
vi.mock('./DocumentTable', () => ({
    DocumentTable: ({ objects, onRowClick }: { objects: unknown[]; onRowClick: (object: unknown) => void }) => (
        <div data-testid="document-table">
            {objects.length}
            <button type="button" onClick={() => onRowClick(objects[0])}>
                Open the first
            </button>
        </div>
    ),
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
    expect(screen.getByTestId('search-box')).toBeTruthy();

    mocks.search.mockResolvedValue({ results: [{ id: 'one' }], facets: {} });
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));

    expect((await screen.findByTestId('document-table')).textContent).toContain('1');
    expect(screen.queryByText('Search is down')).toBeNull();
});

it.each([true, false])(
    'offers the file of an object unless the host shows something in its place',
    async (hasPlace) => {
        mocks.search.mockResolvedValue({
            results: [{ id: 'one', name: 'Contract', content: { source: 'gs://bucket/contract.pdf' } }],
            facets: {},
        });
        render(
            <I18nProvider lng="en">
                <DocumentSearchProvider>
                    <DocumentSearchResults
                        renderFile={hasPlace ? ({ id }, page) => `Page ${page} of ${id}, in its place` : undefined}
                    />
                </DocumentSearchProvider>
            </I18nProvider>,
        );
        fireEvent.click(await screen.findByRole('button', { name: 'Open the first' }));
        expect((await screen.findByTestId('overview')).textContent).toBe(
            hasPlace ? 'Page 2 of one, in its place' : 'The file',
        );
        expect(screen.queryAllByRole('button', { name: 'Download' })).toHaveLength(hasPlace ? 0 : 1);
    },
);

it('goes on with the arrow keys past an object that its companion stands for', async () => {
    mocks.search.mockResolvedValue({ results: ['one', 'two', 'three'].map((id) => ({ id, name: id })), facets: {} });
    render(
        <I18nProvider lng="en">
            <ObjectCompanionContext.Provider value={{ isHidden: ({ id }) => id === 'two', renderBadge: () => null }}>
                <DocumentSearchProvider>
                    <DocumentSearchResults renderFile={({ id }) => `File of ${id}`} />
                </DocumentSearchProvider>
            </ObjectCompanionContext.Provider>
        </I18nProvider>,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Open the first' }));
    expect((await screen.findByTestId('overview')).textContent).toBe('File of one');
    fireEvent.keyDown(document.body, { key: 'ArrowDown' });
    expect(screen.getByTestId('overview').textContent).toBe('File of three');
});

it('goes on with the arrow keys from an object that is left out while it is previewed', async () => {
    mocks.search.mockResolvedValue({ results: ['one', 'two', 'three'].map((id) => ({ id, name: id })), facets: {} });
    const list = (hidden?: string) => (
        <I18nProvider lng="en">
            <ObjectCompanionContext.Provider value={{ isHidden: ({ id }) => id === hidden, renderBadge: () => null }}>
                <DocumentSearchProvider>
                    <DocumentSearchResults renderFile={({ id }) => `File of ${id}`} />
                </DocumentSearchProvider>
            </ObjectCompanionContext.Provider>
        </I18nProvider>
    );
    const { rerender } = render(list());
    fireEvent.click(await screen.findByRole('button', { name: 'Open the first' }));
    await screen.findByTestId('overview');
    fireEvent.keyDown(document.body, { key: 'ArrowDown' });
    expect(screen.getByTestId('overview').textContent).toBe('File of two');
    rerender(list('two'));
    fireEvent.keyDown(document.body, { key: 'ArrowDown' });
    expect(screen.getByTestId('overview').textContent).toBe('File of three');
});
