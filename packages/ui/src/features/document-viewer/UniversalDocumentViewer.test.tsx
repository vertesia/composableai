import { screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../__tests__/test-utils.js';

const { getArtifactDownloadUrl, getDownloadUrl, fetchDownloadUrl } = vi.hoisted(() => ({
    getArtifactDownloadUrl: vi.fn(),
    getDownloadUrl: vi.fn(),
    fetchDownloadUrl: vi.fn(),
}));

vi.mock('../pdf-viewer/SimplePdfViewer.js', () => ({
    SimplePdfViewer: ({ url }: { url?: string }) => <div data-testid="pdf-viewer" data-url={url} />,
}));

vi.mock('@vertesia/ui/session', () => {
    // One client for every render, as in a session: the viewer reloads when it changes.
    const client = {
        files: {
            getArtifactDownloadUrl,
            getDownloadUrl,
            fetchDownloadUrl,
            isAuthenticatedDownloadUrl: (url: string) => url.includes('/source-download/'),
        },
    };
    return { useUserSession: () => ({ client }) };
});

import { UniversalDocumentViewer } from './UniversalDocumentViewer';

describe('UniversalDocumentViewer TSX sandbox preview', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        getArtifactDownloadUrl.mockImplementation(
            async (_runId: string, path: string, _disposition: 'inline' | 'attachment') => ({
                url: `https://signed.example/${encodeURIComponent(path)}`,
            }),
        );
        getDownloadUrl.mockImplementation(
            async (path: string, _fileName?: string, _disposition?: 'inline' | 'attachment') => ({
                url: `https://signed.example/${encodeURIComponent(path)}`,
            }),
        );
        vi.stubGlobal(
            'fetch',
            vi.fn(async (url: string) => {
                const decodedUrl = decodeURIComponent(url);
                const body = decodedUrl.endsWith('.render.json')
                    ? JSON.stringify({
                          ok: true,
                          source_artifact: 'files/mockups/Dashboard.tsx',
                          screenshot_artifact: 'files/mockups/Dashboard.png',
                          rendered_at: '2026-06-03T12:00:00.000Z',
                          viewport: { width: 1440, height: 900 },
                          dependencies_reused: true,
                          status: 200,
                          timings_ms: { total_before_cleanup: 11481 },
                      })
                    : 'export default function Dashboard() { return <main>Dashboard</main>; }';
                return {
                    ok: true,
                    statusText: 'OK',
                    text: async () => body,
                };
            }),
        );
    });

    it('renders a sibling sandbox PNG preview for TSX artifacts without executing source in Studio', async () => {
        renderWithProviders(
            <UniversalDocumentViewer
                source={{
                    fileName: 'Dashboard.tsx',
                    contentType: 'text/typescript',
                    artifact: {
                        runId: 'agent-run-1',
                        path: 'files/mockups/Dashboard.tsx',
                    },
                }}
            />,
        );

        await screen.findByText('PNG preview');
        const image = screen.getByAltText('Dashboard.tsx sandbox render') as HTMLImageElement;
        expect(image.getAttribute('src')).toBe('https://signed.example/files%2Fmockups%2FDashboard.png');
        expect(screen.getByText('deps reused')).toBeTruthy();
        expect(screen.getByText('Total 11 s')).toBeTruthy();
        expect(screen.getByText(/export default function Dashboard/)).toBeTruthy();

        await waitFor(() => {
            expect(getArtifactDownloadUrl).toHaveBeenCalledWith(
                'agent-run-1',
                'files/mockups/Dashboard.render.json',
                'inline',
            );
        });
        expect(getArtifactDownloadUrl).toHaveBeenCalledWith('agent-run-1', 'files/mockups/Dashboard.png', 'inline');
    });

    it('resolves copied render metadata relative to app design storage paths', async () => {
        renderWithProviders(
            <UniversalDocumentViewer
                source={{
                    fileName: 'Dashboard.tsx',
                    contentType: 'text/typescript',
                    sourcePath: 'apps/store-health/designs/design-1/artifacts/files/mockups/Dashboard.tsx',
                }}
            />,
        );

        await screen.findByText('PNG preview');
        const image = screen.getByAltText('Dashboard.tsx sandbox render') as HTMLImageElement;
        expect(image.getAttribute('src')).toBe(
            'https://signed.example/apps%2Fstore-health%2Fdesigns%2Fdesign-1%2Fartifacts%2Ffiles%2Fmockups%2FDashboard.png',
        );
        expect(getDownloadUrl).toHaveBeenCalledWith(
            'apps/store-health/designs/design-1/artifacts/files/mockups/Dashboard.render.json',
            'Dashboard.render.json',
            'inline',
        );
        expect(getDownloadUrl).toHaveBeenCalledWith(
            'apps/store-health/designs/design-1/artifacts/files/mockups/Dashboard.png',
            'Dashboard.png',
            'inline',
        );
    });
});

describe('UniversalDocumentViewer SVG preview', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:svg'), revokeObjectURL: vi.fn() });
    });

    it('shows an SVG as a document, so it can load the fonts it names', async () => {
        renderWithProviders(
            <UniversalDocumentViewer
                source={{
                    fileName: 'poster.svg',
                    contentType: 'image/svg+xml',
                    content: '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20"><text>Hi</text></svg>',
                }}
            />,
        );

        const frame = (await screen.findByTitle('poster.svg')) as HTMLIFrameElement;
        expect(frame.tagName).toBe('IFRAME');
        expect(frame.getAttribute('sandbox')).toBe('');
        expect(screen.queryByAltText('poster.svg')).toBeNull();
    });

    it('falls back to an image when the SVG has no size the frame can use', async () => {
        renderWithProviders(
            <UniversalDocumentViewer
                source={{
                    fileName: 'poster.svg',
                    content: '<svg xmlns="http://www.w3.org/2000/svg"><text>Hi</text></svg>',
                }}
            />,
        );

        const image = (await screen.findByAltText('poster.svg')) as HTMLImageElement;
        expect(image.getAttribute('src')).toBe('blob:svg');
        expect(screen.queryByTitle('poster.svg')).toBeNull();
    });
});

describe('UniversalDocumentViewer SVG source', () => {
    it('shows the text of an .svg file whose content type says text, without drawing it', async () => {
        renderWithProviders(
            <UniversalDocumentViewer
                source={{
                    fileName: 'poster.svg',
                    contentType: 'text/plain',
                    content: '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20"></svg>',
                }}
            />,
        );

        expect(await screen.findByText(/<svg xmlns/)).toBeTruthy();
        expect(screen.queryByTitle('poster.svg')).toBeNull();
    });
});

describe('UniversalDocumentViewer with a custom URL resolver', () => {
    const TICKET_URL = 'https://store.example/files/source-download/ticket';
    const SIGNED_URL = 'https://signed.example/file';

    beforeEach(() => {
        vi.clearAllMocks();
        Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:ticket'), revokeObjectURL: vi.fn() });
        fetchDownloadUrl.mockImplementation(async () => new Response('file bytes'));
        vi.stubGlobal(
            'fetch',
            vi.fn(async (url: string) => new Response(`text of ${url}`)),
        );
    });

    it.each([
        ['a download ticket with the credential of the user', TICKET_URL, 'blob:ticket', 1],
        ['a signed URL directly', SIGNED_URL, SIGNED_URL, 0],
    ])('opens %s', async (_case, resolved, shown, authenticatedReads) => {
        const resolveUrl = vi.fn(async () => resolved);
        const image = { fileName: 'photo.png', contentType: 'image/png' };
        const pdf = { fileName: 'contract.pdf', contentType: 'application/pdf' };
        const text = { fileName: 'notes.txt', contentType: 'text/plain' };

        const imageView = renderWithProviders(<UniversalDocumentViewer source={image} resolveUrl={resolveUrl} />);
        expect((await screen.findByAltText('photo.png')).getAttribute('src')).toBe(shown);
        expect(fetchDownloadUrl).toHaveBeenCalledTimes(authenticatedReads);
        imageView.unmount();

        const pdfView = renderWithProviders(<UniversalDocumentViewer source={pdf} resolveUrl={resolveUrl} />);
        expect((await screen.findByTestId('pdf-viewer')).getAttribute('data-url')).toBe(shown);
        pdfView.unmount();

        renderWithProviders(<UniversalDocumentViewer source={text} resolveUrl={resolveUrl} />);
        expect(await screen.findByText(`text of ${shown}`)).toBeTruthy();
        expect(getDownloadUrl).not.toHaveBeenCalled();
    });

    it('keeps the loaded file when a render passes an equal source and a new resolver', async () => {
        const resolveUrl = vi.fn(async () => TICKET_URL);
        const pdf = () => ({ fileName: 'contract.pdf', contentType: 'application/pdf' });

        const view = renderWithProviders(<UniversalDocumentViewer source={pdf()} resolveUrl={() => resolveUrl()} />);
        expect((await screen.findByTestId('pdf-viewer')).getAttribute('data-url')).toBe('blob:ticket');

        view.rerender(<UniversalDocumentViewer source={pdf()} resolveUrl={() => resolveUrl()} />);
        expect(screen.getByTestId('pdf-viewer').getAttribute('data-url')).toBe('blob:ticket');
        expect(resolveUrl).toHaveBeenCalledTimes(1);
        expect(fetchDownloadUrl).toHaveBeenCalledTimes(1);
    });
});
