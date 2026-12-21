import { act, fireEvent } from '@testing-library/react';
import type { ContentObject } from '@vertesia/common';
import { expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../../../__tests__/test-utils.js';

vi.mock('../../../media-viewer/ImagePanel.js', () => ({
    ImagePanel: ({ url }: { url?: string }) => <div data-testid="image" data-url={url ?? ''} />,
}));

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
