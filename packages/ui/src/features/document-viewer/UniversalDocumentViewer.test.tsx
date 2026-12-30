import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { useEffect, useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../__tests__/test-utils.js';
import { i18nInstance } from '../../i18n/index.js';

const { getArtifactDownloadUrl, getDownloadUrl, fetchDownloadUrl, pdfMounts } = vi.hoisted(() => ({
    getArtifactDownloadUrl: vi.fn(),
    getDownloadUrl: vi.fn(),
    fetchDownloadUrl: vi.fn(),
    pdfMounts: { count: 0 },
}));

vi.mock('../pdf-viewer/SimplePdfViewer.js', () => ({
    SimplePdfViewer: ({
        url,
        annotations,
        onLoadError,
    }: {
        url?: string;
        annotations?: object;
        onLoadError?: (error: Error) => void;
    }) => {
        // The real viewer opens its document once per mount.
        useEffect(() => {
            pdfMounts.count++;
        }, []);
        return (
            <button
                type="button"
                data-testid="pdf-viewer"
                data-url={url}
                data-annotated={annotations !== undefined}
                onClick={() => onLoadError?.(new Error('Unexpected server response (403)'))}
            />
        );
    },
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

    it('gives the annotations to the viewer of a PDF, and not to the one of a PDF made from another document', async () => {
        const annotations = { items: [], canAdd: true, onCreate: vi.fn(), onChange: vi.fn(), onDelete: vi.fn() };
        const show = async (fileName: string, contentType: string) => {
            const view = renderWithProviders(
                <UniversalDocumentViewer
                    source={{ fileName, contentType }}
                    resolveUrl={async () => SIGNED_URL}
                    createRendition={async () => ({ url: SIGNED_URL, contentType: 'application/pdf' })}
                    annotations={annotations}
                />,
            );
            const annotated = (await screen.findByTestId('pdf-viewer')).getAttribute('data-annotated');
            view.unmount();
            return annotated;
        };
        expect(await show('contract.pdf', 'application/pdf')).toBe('true');
        expect(
            await show('contract.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'),
        ).toBe('false');
    });

    it('writes a refused download in the language of the moment', async () => {
        fetchDownloadUrl.mockResolvedValue(new Response(null, { status: 403 }));
        const image = { fileName: 'photo.png', contentType: 'image/png' };
        renderWithProviders(<UniversalDocumentViewer source={image} resolveUrl={async () => TICKET_URL} />);
        expect(await screen.findByText('Could not download file (HTTP 403)')).toBeTruthy();
        await act(async () => {
            await i18nInstance.changeLanguage('fr');
        });
        expect(screen.getByText('Impossible de télécharger le fichier (HTTP 403)')).toBeTruthy();
        await act(async () => {
            await i18nInstance.changeLanguage('en');
        });
    });
});

describe('UniversalDocumentViewer loads', () => {
    const TICKET_URL = 'https://store.example/files/source-download/ticket';
    let blobs = 0;

    beforeEach(() => {
        vi.clearAllMocks();
        vi.restoreAllMocks();
        blobs = 0;
        pdfMounts.count = 0;
        Object.assign(URL, { createObjectURL: vi.fn(() => `blob:${++blobs}`), revokeObjectURL: vi.fn() });
        fetchDownloadUrl.mockImplementation(async () => new Response('file bytes'));
        getDownloadUrl.mockImplementation(async (path: string) => ({ url: `https://signed.example/${path}` }));
        vi.stubGlobal(
            'fetch',
            vi.fn(async (url: string) => new Response(`text of ${url}`)),
        );
    });

    function image(version?: string) {
        // A new object on every call, as panels build it on every render.
        return { id: 'doc-1', fileName: 'photo.png', contentType: 'image/png', sourcePath: 'files/photo.png', version };
    }

    it('keeps the file when it renders again with an equal source and a new resolver', async () => {
        const resolveUrl = vi.fn(async () => TICKET_URL);
        const view = renderWithProviders(
            <UniversalDocumentViewer source={image('v1')} resolveUrl={() => resolveUrl()} />,
        );
        expect((await screen.findByAltText('photo.png')).getAttribute('src')).toBe('blob:1');

        view.rerender(<UniversalDocumentViewer source={image('v1')} resolveUrl={() => resolveUrl()} />);
        view.rerender(<UniversalDocumentViewer source={image('v1')} resolveUrl={() => resolveUrl()} />);

        expect(screen.getByAltText('photo.png').getAttribute('src')).toBe('blob:1');
        expect(resolveUrl).toHaveBeenCalledTimes(1);
        expect(fetchDownloadUrl).toHaveBeenCalledTimes(1);
        expect(URL.revokeObjectURL).not.toHaveBeenCalled();
    });

    it('loads a new version of the file at the same path and releases the one it replaces', async () => {
        const resolveUrl = vi.fn(async () => TICKET_URL);
        const view = renderWithProviders(<UniversalDocumentViewer source={image('v1')} resolveUrl={resolveUrl} />);
        expect((await screen.findByAltText('photo.png')).getAttribute('src')).toBe('blob:1');

        view.rerender(<UniversalDocumentViewer source={image('v2')} resolveUrl={resolveUrl} />);

        await waitFor(() => expect(screen.getByAltText('photo.png').getAttribute('src')).toBe('blob:2'));
        expect(resolveUrl).toHaveBeenCalledTimes(2);
        expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:1');
        expect(URL.revokeObjectURL).not.toHaveBeenCalledWith('blob:2');

        view.unmount();
        expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:2');
    });

    it('releases a download that arrives after its load was replaced', async () => {
        let arrive: (response: Response) => void = () => undefined;
        fetchDownloadUrl.mockImplementationOnce(() => new Promise<Response>((resolve) => (arrive = resolve)));
        const resolveUrl = vi.fn(async () => TICKET_URL);
        const view = renderWithProviders(<UniversalDocumentViewer source={image('v1')} resolveUrl={resolveUrl} />);
        await waitFor(() => expect(fetchDownloadUrl).toHaveBeenCalledTimes(1));

        view.rerender(<UniversalDocumentViewer source={image('v2')} resolveUrl={resolveUrl} />);
        expect((await screen.findByAltText('photo.png')).getAttribute('src')).toBe('blob:1');
        arrive(new Response('old bytes'));

        await waitFor(() => expect(fetchDownloadUrl).toHaveBeenCalledTimes(2));
        expect(URL.createObjectURL).toHaveBeenCalledTimes(1);
        expect(screen.getByAltText('photo.png').getAttribute('src')).toBe('blob:1');
    });

    it('keeps empty text apart from text to fetch', async () => {
        const text = (content?: string) => ({
            id: 'doc-1',
            fileName: 'notes.txt',
            contentType: 'text/plain',
            sourcePath: 'files/notes.txt',
            content,
        });
        const view = renderWithProviders(<UniversalDocumentViewer source={text('')} />);
        await waitFor(() => expect(document.querySelector('code')?.textContent).toBe(''));
        expect(getDownloadUrl).not.toHaveBeenCalled();

        view.rerender(<UniversalDocumentViewer source={text(undefined)} />);
        expect(await screen.findByText('text of https://signed.example/files/notes.txt')).toBeTruthy();
        expect(getDownloadUrl).toHaveBeenCalledTimes(1);

        view.rerender(<UniversalDocumentViewer source={text('')} />);
        await waitFor(() => expect(document.querySelector('code')?.textContent).toBe(''));
        expect(getDownloadUrl).toHaveBeenCalledTimes(1);
    });

    it('resolves a new signed URL when an image fails once the URL may have expired', async () => {
        let now = 1_000_000;
        vi.spyOn(Date, 'now').mockImplementation(() => now);
        let signed = 0;
        const resolveUrl = vi.fn(async () => `https://signed.example/photo-${++signed}`);
        renderWithProviders(<UniversalDocumentViewer source={image('v1')} resolveUrl={resolveUrl} />);
        const first = await screen.findByAltText('photo.png');
        expect(first.getAttribute('src')).toBe('https://signed.example/photo-1');

        // A URL that fails right away has not expired: the user decides whether to try again.
        fireEvent.error(first);
        expect(resolveUrl).toHaveBeenCalledTimes(1);
        fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
        await waitFor(() =>
            expect(screen.getByAltText('photo.png').getAttribute('src')).toBe('https://signed.example/photo-2'),
        );

        now += 16 * 60_000;
        fireEvent.error(screen.getByAltText('photo.png'));
        await waitFor(() =>
            expect(screen.getByAltText('photo.png').getAttribute('src')).toBe('https://signed.example/photo-3'),
        );
        expect(resolveUrl).toHaveBeenCalledTimes(3);
    });

    it('resolves a new signed URL when the PDF viewer fails to open an aged one', async () => {
        let now = 1_000_000;
        vi.spyOn(Date, 'now').mockImplementation(() => now);
        const pdf = () => ({
            id: 'doc-1',
            fileName: 'contract.pdf',
            contentType: 'application/pdf',
            sourcePath: 'c.pdf',
        });
        getDownloadUrl
            .mockResolvedValueOnce({ url: 'https://signed.example/c-1.pdf' })
            .mockResolvedValueOnce({ url: 'https://signed.example/c-2.pdf' });
        renderWithProviders(<UniversalDocumentViewer source={pdf()} />);
        expect((await screen.findByTestId('pdf-viewer')).getAttribute('data-url')).toBe(
            'https://signed.example/c-1.pdf',
        );

        now += 16 * 60_000;
        fireEvent.click(screen.getByTestId('pdf-viewer'));

        await waitFor(() =>
            expect(screen.getByTestId('pdf-viewer').getAttribute('data-url')).toBe('https://signed.example/c-2.pdf'),
        );
        expect(getDownloadUrl).toHaveBeenCalledTimes(2);
    });

    it('does not load a file in memory again when its renderer fails', async () => {
        let now = 1_000_000;
        vi.spyOn(Date, 'now').mockImplementation(() => now);
        const resolveUrl = vi.fn(async () => TICKET_URL);
        renderWithProviders(<UniversalDocumentViewer source={image('v1')} resolveUrl={resolveUrl} />);
        const shown = await screen.findByAltText('photo.png');

        now += 16 * 60_000;
        fireEvent.error(shown);

        expect(resolveUrl).toHaveBeenCalledTimes(1);
        expect(fetchDownloadUrl).toHaveBeenCalledTimes(1);
        fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
        await waitFor(() => expect(screen.getByAltText('photo.png').getAttribute('src')).toBe('blob:2'));
        expect(fetchDownloadUrl).toHaveBeenCalledTimes(2);
    });

    it('opens a new version again when it has the same URL', async () => {
        const pdf = (version: string) => ({
            fileName: 'contract.pdf',
            contentType: 'application/pdf',
            url: 'https://cdn.example/contract.pdf',
            version,
        });
        const view = renderWithProviders(<UniversalDocumentViewer source={pdf('v1')} />);
        await screen.findByTestId('pdf-viewer');
        // The viewer is in the DOM before React runs its effects, so the count can still be 0 here.
        await waitFor(() => expect(pdfMounts.count).toBe(1));

        view.rerender(<UniversalDocumentViewer source={pdf('v2')} />);

        await waitFor(() => expect(pdfMounts.count).toBe(2));
        expect(screen.getByTestId('pdf-viewer').getAttribute('data-url')).toBe('https://cdn.example/contract.pdf');
    });

    it('starts a custom renderer again for a new version and on reload', async () => {
        let mounts = 0;
        let reload: () => void = () => undefined;
        function Frame({ context }: { context: { reload: () => void } }) {
            reload = context.reload;
            useEffect(() => {
                mounts++;
            }, []);
            return <p>frame</p>;
        }
        const renderer = { id: 'frame', canRender: () => true, Component: Frame };
        const page = (version: string) => ({ fileName: 'page.frame', url: 'https://cdn.example/page', version });
        const view = renderWithProviders(<UniversalDocumentViewer source={page('v1')} renderers={[renderer]} />);
        await screen.findByText('frame');
        await waitFor(() => expect(mounts).toBe(1));

        view.rerender(<UniversalDocumentViewer source={page('v1')} renderers={[renderer]} />);
        expect(mounts).toBe(1);

        view.rerender(<UniversalDocumentViewer source={page('v2')} renderers={[renderer]} />);
        await waitFor(() => expect(mounts).toBe(2));

        act(() => reload());
        await waitFor(() => expect(mounts).toBe(3));
    });

    it('mounts a custom renderer with the source it shows', async () => {
        const opened: (string | undefined)[] = [];
        function Frame({ context }: { context: { url?: string } }) {
            const [first] = useState(context.url);
            useEffect(() => {
                opened.push(first);
            }, [first]);
            return <p>frame</p>;
        }
        const renderer = { id: 'frame', canRender: () => true, Component: Frame };
        const view = renderWithProviders(
            <UniversalDocumentViewer
                source={{ fileName: 'a.frame', url: 'https://cdn.example/a' }}
                renderers={[renderer]}
            />,
        );
        await screen.findByText('frame');

        view.rerender(
            <UniversalDocumentViewer
                source={{ fileName: 'b.frame', url: 'https://cdn.example/b' }}
                renderers={[renderer]}
            />,
        );

        await waitFor(() => expect(opened).toHaveLength(2));
        expect(opened).toEqual(['https://cdn.example/a', 'https://cdn.example/b']);
    });

    it('stops loading when a load is replaced by a source a custom renderer shows', async () => {
        getDownloadUrl.mockImplementation(() => new Promise(() => undefined));
        const renderer = {
            id: 'notes',
            canRender: ({ fileName }: { fileName: string }) => fileName.endsWith('.notes'),
            render: () => <p>custom notes</p>,
        };
        const view = renderWithProviders(<UniversalDocumentViewer source={image('v1')} renderers={[renderer]} />);
        expect(screen.getByText('Loading preview...')).toBeTruthy();

        view.rerender(
            <UniversalDocumentViewer
                source={{ fileName: 'meeting.notes', content: 'agenda' }}
                renderers={[renderer]}
            />,
        );

        expect(await screen.findByText('custom notes')).toBeTruthy();
    });

    it('never gives a download ticket to an image before fetching it', async () => {
        const ticket = { fileName: 'photo.png', contentType: 'image/png', url: TICKET_URL };
        const view = renderWithProviders(<UniversalDocumentViewer source={ticket} />);
        expect(screen.queryByAltText('photo.png')).toBeNull();
        expect((await screen.findByAltText('photo.png')).getAttribute('src')).toBe('blob:1');

        view.rerender(<UniversalDocumentViewer source={{ ...ticket, url: `${TICKET_URL}-2` }} />);
        expect(screen.queryByAltText('photo.png')?.getAttribute('src') ?? '').not.toContain('source-download');
        await waitFor(() => expect(screen.getByAltText('photo.png').getAttribute('src')).toBe('blob:2'));
    });
});
