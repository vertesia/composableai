// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';

const files = vi.hoisted(() => ({ getDownloadUrl: vi.fn(), isAuthenticatedDownloadUrl: vi.fn() }));
const client = vi.hoisted(() => ({ files: undefined as unknown }));
vi.mock('@vertesia/ui/session', () => ({ useUserSession: () => ({ client }) }));
vi.mock('../document-viewer/useBrowserFileUrl.js', () => ({
    BrowserFileScope: class {
        resolve = async ({ url }: { url: string }) => url;
        dispose = () => {};
    },
}));

import { usePdfUrl } from './usePdfUrl';

beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    client.files = files;
    files.getDownloadUrl.mockImplementation(async (source: string) => ({ url: `https://files/${source}` }));
    files.isAuthenticatedDownloadUrl.mockReturnValue(false);
});

it('gives nothing of the PDF before, also when the next one cannot be downloaded', async () => {
    const onError = vi.fn();
    const { result, rerender } = renderHook(({ source }) => usePdfUrl({ source }, onError), {
        initialProps: { source: 'a' },
    });
    expect(result.current).toEqual({ pdfUrl: '', isLoading: true });
    await act(async () => {});
    expect(result.current).toEqual({ pdfUrl: 'https://files/a', isLoading: false });
    files.getDownloadUrl.mockRejectedValueOnce(new Error('gone'));
    rerender({ source: 'b' });
    expect(result.current).toEqual({ pdfUrl: '', isLoading: true });
    await act(async () => {});
    expect(result.current).toEqual({ pdfUrl: '', isLoading: false });
    expect(onError).toHaveBeenCalledWith(new Error('gone'));
});

it('downloads a PDF again that was left before', async () => {
    const { result, rerender } = renderHook(({ source }) => usePdfUrl({ source }), { initialProps: { source: 'a' } });
    await act(async () => {});
    files.getDownloadUrl.mockReturnValueOnce(new Promise(() => {}));
    rerender({ source: 'b' });
    // The file of the first download was released.
    rerender({ source: 'a' });
    expect(result.current).toEqual({ pdfUrl: '', isLoading: true });
    await act(async () => {});
    expect(result.current).toEqual({ pdfUrl: 'https://files/a', isLoading: false });
});

it('uses a signed URL as it is, and waits for nothing without a PDF', () => {
    const { result, rerender } = renderHook(({ url }: { url?: string }) => usePdfUrl({ url, source: undefined }), {
        initialProps: { url: 'https://signed/a' } as { url?: string },
    });
    expect(result.current).toEqual({ pdfUrl: 'https://signed/a', isLoading: false });
    rerender({});
    expect(result.current).toEqual({ pdfUrl: '', isLoading: false });
});
