import { renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BrowserFileScope, useBrowserFileUrl } from './useBrowserFileUrl.js';

afterEach(() => {
    vi.unstubAllGlobals();
});

describe('useBrowserFileUrl', () => {
    it('returns a signed URL without fetching it', async () => {
        const files = { fetchDownloadUrl: vi.fn() };
        const { result } = renderHook(() => useBrowserFileUrl(files, 'first'));
        await expect(result.current({ url: 'https://storage.example/signed' })).resolves.toBe(
            'https://storage.example/signed',
        );
        expect(files.fetchDownloadUrl).not.toHaveBeenCalled();
    });

    it('uses the authenticated reader for tickets, makes HTML inert and releases the file when the source changes', async () => {
        const create = vi.fn().mockReturnValue('blob:preview');
        const revoke = vi.fn();
        vi.stubGlobal('URL', Object.assign(class extends URL {}, { createObjectURL: create, revokeObjectURL: revoke }));
        const files = { fetchDownloadUrl: vi.fn().mockResolvedValue(new Response('<script></script>')) };
        const { result, rerender } = renderHook(({ id }) => useBrowserFileUrl(files, id), {
            initialProps: { id: 'first' },
        });
        await expect(
            result.current({ url: '/ticket', authentication_required: true, mime_type: 'text/html' }),
        ).resolves.toBe('blob:preview');
        expect(files.fetchDownloadUrl).toHaveBeenCalledWith('/ticket');
        expect(create.mock.calls[0][0].type).toBe('application/octet-stream');
        rerender({ id: 'second' });
        expect(revoke).toHaveBeenCalledWith('blob:preview');
    });

    it('discards a response arriving after unmount', async () => {
        const files = { fetchDownloadUrl: vi.fn().mockResolvedValue(new Response('image')) };
        const { result, unmount } = renderHook(() => useBrowserFileUrl(files, 'first'));
        const resolved = result.current({ url: '/ticket', authentication_required: true });
        unmount();
        await expect(resolved).rejects.toMatchObject({ name: 'AbortError' });
    });
});

describe('BrowserFileScope', () => {
    it('returns a signed URL without fetching it', async () => {
        const files = { fetchDownloadUrl: vi.fn() };
        const scope = new BrowserFileScope(files);
        await expect(scope.resolve({ url: 'https://storage.example/signed' })).resolves.toBe(
            'https://storage.example/signed',
        );
        expect(files.fetchDownloadUrl).not.toHaveBeenCalled();
    });

    it('releases every file it downloaded when disposed', async () => {
        let created = 0;
        const revoke = vi.fn();
        vi.stubGlobal(
            'URL',
            Object.assign(class extends URL {}, {
                createObjectURL: () => `blob:${++created}`,
                revokeObjectURL: revoke,
            }),
        );
        const files = { fetchDownloadUrl: vi.fn(async () => new Response('image')) };
        const scope = new BrowserFileScope(files);
        await scope.resolve({ url: '/ticket-1', authentication_required: true });
        await scope.resolve({ url: '/ticket-2', authentication_required: true });
        expect(revoke).not.toHaveBeenCalled();

        scope.dispose();
        expect(revoke.mock.calls).toEqual([['blob:1'], ['blob:2']]);
    });

    it('drops a download that arrives after it was disposed', async () => {
        const create = vi.fn();
        vi.stubGlobal(
            'URL',
            Object.assign(class extends URL {}, { createObjectURL: create, revokeObjectURL: vi.fn() }),
        );
        const files = { fetchDownloadUrl: vi.fn().mockResolvedValue(new Response('image')) };
        const scope = new BrowserFileScope(files);
        const resolved = scope.resolve({ url: '/ticket', authentication_required: true });
        scope.dispose();
        await expect(resolved).rejects.toMatchObject({ name: 'AbortError' });
        expect(create).not.toHaveBeenCalled();
    });
});
