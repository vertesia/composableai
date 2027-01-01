import { useUserSession } from '@vertesia/ui/session';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { BrowserFileScope } from '../document-viewer/useBrowserFileUrl.js';

interface PdfUrl {
    /** Empty until it is known, and when the PDF cannot be downloaded. */
    pdfUrl: string;
    isLoading: boolean;
}

/**
 * Where the browser can read a PDF, given by its place in storage (`source`) or by a download URL (`url`, used first).
 * It stays valid until another PDF is asked for, or the component goes away.
 */
export function usePdfUrl(
    { url, source }: { url?: string; source?: string },
    /** Called when the URL cannot be had. */
    onError?: (error: Error) => void,
): PdfUrl {
    const { client } = useUserSession();
    // A URL that is signed already is used as it is.
    const signedUrl = url && !client.files.isAuthenticatedDownloadUrl?.(url) ? url : undefined;
    const isWanted = !signedUrl && !!(url || source);
    /** For the PDF that it was asked for: its file is released when another one is. */
    const [answer, setAnswer] = useState<{ url?: string; source?: string; client: unknown; pdfUrl: string }>();
    // Read when a download fails, so a new callback does not download the PDF again.
    const latestOnError = useRef(onError);
    useLayoutEffect(() => {
        latestOnError.current = onError;
    });

    useEffect(() => {
        if (!isWanted) return;
        const download = url ? Promise.resolve({ url }) : client.files.getDownloadUrl(source ?? '');
        let active = true;
        // The downloaded file is released when another one replaces it, or when the viewer closes.
        const files = new BrowserFileScope(client.files);
        download
            .then((result) => files.resolve(result))
            .then((pdfUrl) => {
                if (active) setAnswer({ url, source, client, pdfUrl });
            })
            .catch((err: unknown) => {
                console.error('Failed to get PDF URL:', err);
                if (!active) return;
                setAnswer({ url, source, client, pdfUrl: '' });
                latestOnError.current?.(err instanceof Error ? err : new Error(String(err)));
            });
        return () => {
            active = false;
            files.dispose();
            setAnswer(undefined);
        };
    }, [isWanted, url, source, client]);

    if (!isWanted) return { pdfUrl: signedUrl ?? '', isLoading: false };
    const isCurrent = answer?.url === url && answer?.source === source && answer?.client === client;
    return { pdfUrl: (isCurrent && answer?.pdfUrl) || '', isLoading: !isCurrent };
}
