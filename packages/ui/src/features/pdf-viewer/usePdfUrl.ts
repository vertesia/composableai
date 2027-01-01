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
    const [pdfUrl, setPdfUrl] = useState<string>(url || '');
    const [isLoading, setIsLoading] = useState(!url);
    // Read when a download fails, so a new callback does not download the PDF again.
    const latestOnError = useRef(onError);
    useLayoutEffect(() => {
        latestOnError.current = onError;
    });

    useEffect(() => {
        // A URL that is signed already is used as it is.
        if (url && !client.files.isAuthenticatedDownloadUrl?.(url)) {
            setPdfUrl(url);
            setIsLoading(false);
            return;
        }
        if (!source && !url) {
            setIsLoading(false);
            return;
        }

        setIsLoading(true);
        const download = url ? Promise.resolve({ url }) : client.files.getDownloadUrl(source ?? '');
        let active = true;
        // The downloaded file is released when another one replaces it, or when the viewer closes.
        const files = new BrowserFileScope(client.files);
        download
            .then((result) => files.resolve(result))
            .then((resolved) => {
                if (active) setPdfUrl(resolved);
            })
            .catch((err: unknown) => {
                console.error('Failed to get PDF URL:', err);
                if (active) latestOnError.current?.(err instanceof Error ? err : new Error(String(err)));
            })
            .finally(() => {
                if (active) setIsLoading(false);
            });
        return () => {
            active = false;
            files.dispose();
        };
    }, [url, source, client]);

    return { pdfUrl, isLoading };
}
