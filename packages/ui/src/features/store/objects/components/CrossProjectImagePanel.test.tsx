import { act, fireEvent } from '@testing-library/react';
import type { ContentObject } from '@vertesia/common';
import { expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../../../__tests__/test-utils.js';

const { mounts, renderedUrls } = vi.hoisted(() => ({ mounts: { count: 0 }, renderedUrls: [] as string[] }));
vi.mock('../../../media-viewer/ImagePanel.js', async () => {
    const { useEffect } = await import('react');
    return {
        ImagePanel: ({ url, onRetry }: { url?: string; onRetry?: () => void }) => {
            renderedUrls.push(url ?? '');
            useEffect(() => {
                mounts.count++;
            }, []);
            return (
                <button type="button" data-testid="image" data-url={url ?? ''} onClick={onRetry}>
                    image
                </button>
            );
        },
    };
});

import { CrossProjectImagePanel } from './CrossProjectImagePanel.js';

it('resolves a URL each time the panel opens and ignores the request of an earlier opening', async () => {
    const requests: { resolve: (url: string) => void; reject: (err: Error) => void }[] = [];
    const resolveUrl = vi.fn(() => new Promise<string>((resolve, reject) => requests.push({ resolve, reject })));
    const object = { id: 'object', name: 'Photo', content: { source: 'photo' } } as unknown as ContentObject;

    renderWithProviders(<CrossProjectImagePanel object={object} resolveUrl={resolveUrl} />).unmount();
    const reopened = renderWithProviders(<CrossProjectImagePanel object={object} resolveUrl={resolveUrl} />);
    expect(resolveUrl).toHaveBeenCalledTimes(2);

    await act(async () => requests[1].resolve('second'));
    await act(async () => requests[0].reject(new Error('late failure')));
    expect(reopened.getByTestId('image').getAttribute('data-url')).toBe('second');
});

it('shows a retry when the URL cannot be resolved', async () => {
    const resolveUrl = vi.fn().mockRejectedValueOnce(new Error('Too Many Requests')).mockResolvedValueOnce('again');
    const object = { id: 'object', name: 'Photo', content: { source: 'photo' } } as unknown as ContentObject;

    const view = renderWithProviders(<CrossProjectImagePanel object={object} resolveUrl={resolveUrl} />);
    const alert = await view.findByRole('alert');
    await act(async () => fireEvent.click(alert.querySelector('button') as HTMLButtonElement));
    expect((await view.findByTestId('image')).getAttribute('data-url')).toBe('again');
    expect(resolveUrl).toHaveBeenCalledTimes(2);
});

it('resolves a new URL when the image itself fails to load and Retry is used', async () => {
    const resolveUrl = vi.fn().mockResolvedValueOnce('rejected-ticket').mockResolvedValueOnce('new-ticket');
    const object = { id: 'object', name: 'Photo', content: { source: 'photo' } } as unknown as ContentObject;

    const view = renderWithProviders(<CrossProjectImagePanel object={object} resolveUrl={resolveUrl} />);
    await view.findByTestId('image');
    await act(async () => {});
    expect(view.getByTestId('image').getAttribute('data-url')).toBe('rejected-ticket');
    await act(async () => fireEvent.click(view.getByTestId('image')));
    await act(async () => {});
    expect(view.getByTestId('image').getAttribute('data-url')).toBe('new-ticket');
    expect(resolveUrl).toHaveBeenCalledTimes(2);
});

it('ignores a lookup that ends after a newer one, so a late failure does not hide the image', async () => {
    const requests: { resolve: (url: string) => void; reject: (err: Error) => void }[] = [];
    const resolveUrl = vi.fn(() => new Promise<string>((resolve, reject) => requests.push({ resolve, reject })));
    const object = { id: 'object', name: 'Photo', content: { source: 'photo' } } as unknown as ContentObject;

    const view = renderWithProviders(<CrossProjectImagePanel object={object} resolveUrl={resolveUrl} />);
    await act(async () => fireEvent.click(view.getByTestId('image')));
    expect(resolveUrl).toHaveBeenCalledTimes(2);

    await act(async () => requests[1].resolve('retried'));
    await act(async () => requests[0].reject(new Error('late failure')));
    expect(view.queryByRole('alert')).toBeNull();
    expect(view.getByTestId('image').getAttribute('data-url')).toBe('retried');
});

it('loads the image again on Retry even when the URL is the same', async () => {
    const resolveUrl = vi.fn(async () => 'same-url');
    const object = { id: 'object', name: 'Photo', content: { source: 'photo' } } as unknown as ContentObject;

    const view = renderWithProviders(<CrossProjectImagePanel object={object} resolveUrl={resolveUrl} />);
    await act(async () => {});
    const before = mounts.count;
    await act(async () => fireEvent.click(view.getByTestId('image')));
    expect(resolveUrl).toHaveBeenCalledTimes(2);
    expect(mounts.count).toBe(before + 1);
});

it('gives the image no URL on Retry until the new one is resolved', async () => {
    const requests: ((url: string) => void)[] = [];
    const resolveUrl = vi.fn(() => new Promise<string>((resolve) => requests.push(resolve)));
    const object = { id: 'object', name: 'Photo', content: { source: 'photo' } } as unknown as ContentObject;

    const view = renderWithProviders(<CrossProjectImagePanel object={object} resolveUrl={resolveUrl} />);
    await act(async () => requests[0]('first-ticket'));
    expect(view.getByTestId('image').getAttribute('data-url')).toBe('first-ticket');

    renderedUrls.length = 0;
    await act(async () => fireEvent.click(view.getByTestId('image')));
    await act(async () => requests[1]('second-ticket'));
    expect(view.getByTestId('image').getAttribute('data-url')).toBe('second-ticket');
    expect(renderedUrls).not.toContain('first-ticket');
});
