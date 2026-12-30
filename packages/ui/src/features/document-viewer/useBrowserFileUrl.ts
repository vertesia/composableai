import type { ZenoClient } from '@vertesia/client';
import type { GetFileUrlResponse } from '@vertesia/common';
import { i18nInstance, NAMESPACE } from '@vertesia/ui/i18n';
import { useCallback, useEffect, useMemo } from 'react';

type Download = Pick<GetFileUrlResponse, 'url' | 'authentication_required' | 'mime_type'>;
type FileReader = Pick<ZenoClient['files'], 'fetchDownloadUrl'> &
    Partial<Pick<ZenoClient['files'], 'isAuthenticatedDownloadUrl'>>;

// A blob URL inherits the origin of Studio. Do not let an uploaded HTML or SVG run on that origin.
const PASSIVE_MEDIA = /^(?:image\/(?:png|jpeg|gif|webp|avif|bmp)|(?:audio|video)\/[a-z0-9.+-]+)$/i;

/** The server refused the file. A view that keeps the error writes it again from `status`, in its language. */
export class DownloadError extends Error {
    constructor(readonly status: number) {
        super(i18nInstance.getFixedT(null, NAMESPACE)('documentViewer.downloadFailed', { status }));
        this.name = 'DownloadError';
    }
}

export async function fetchBrowserFile(files: FileReader, download: Download): Promise<Blob> {
    const response = await files.fetchDownloadUrl(download.url);
    if (!response.ok) throw new DownloadError(response.status);
    const blob = await response.blob();
    const type = download.mime_type?.split(';')[0] ?? blob.type;
    return blob.slice(0, blob.size, PASSIVE_MEDIA.test(type) ? type : 'application/octet-stream');
}

/** A URL held in this page's memory: it never expires, and fetching it again downloads nothing. */
export function isInMemoryUrl(url: string | undefined): boolean {
    return !!url && (url.startsWith('blob:') || url.startsWith('data:'));
}

/**
 * The browser URLs of one load of a file. An element cannot send the user's Authorization header, so a download
 * ticket is fetched by the client and shown from a blob URL; a signed URL is returned as it is.
 *
 * Dispose the scope when its load is replaced or its view closes: that releases every blob it made, and a download
 * still in flight is released as soon as it arrives.
 */
export class BrowserFileScope {
    private readonly urls = new Set<string>();
    private disposed = false;

    constructor(private readonly files: FileReader) {}

    async resolve(download: Download): Promise<string> {
        if (!download.authentication_required && !this.files.isAuthenticatedDownloadUrl?.(download.url))
            return download.url;
        const blob = await fetchBrowserFile(this.files, download);
        if (this.disposed) throw new DOMException('Preview closed', 'AbortError');
        const url = URL.createObjectURL(blob);
        this.urls.add(url);
        return url;
    }

    dispose() {
        this.disposed = true;
        for (const url of this.urls) URL.revokeObjectURL(url);
        this.urls.clear();
    }
}

/**
 * Resolve tickets for an element whose source changes rarely: the blobs stay until `source` changes or the component
 * unmounts. A view that may load the same file again gives each load its own `BrowserFileScope` instead.
 */
export function useBrowserFileUrl(files: FileReader, source: string | undefined) {
    // Keep the original source identity even when its next download uses a different ticket.
    const view = useMemo(() => ({ source, files, urls: new Set<string>(), active: true }), [source, files]);
    useEffect(() => {
        view.active = true;
        return () => {
            view.active = false;
            for (const url of view.urls) URL.revokeObjectURL(url);
            view.urls.clear();
        };
    }, [view]);
    return useCallback(
        async (download: Download) => {
            if (!download.authentication_required && !view.files.isAuthenticatedDownloadUrl?.(download.url))
                return download.url;
            const blob = await fetchBrowserFile(view.files, download);
            if (!view.active) throw new DOMException('Preview closed', 'AbortError');
            const url = URL.createObjectURL(blob);
            view.urls.add(url);
            return url;
        },
        [view],
    );
}
