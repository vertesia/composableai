import type { VertesiaClient } from '@vertesia/client';
import type { ContentObjectItem } from '@vertesia/common';
import { beforeEach, expect, it, vi } from 'vitest';
import { retrieveRendition } from './rendition.js';

beforeEach(() => localStorage.clear());

it('asks for the first page only, and shows the first URL of a server that answers with every page', async () => {
    const getRendition = vi.fn(async () => ({
        status: 'found',
        renditions: ['https://example.test/0000.jpeg', 'https://example.test/0001.jpeg'],
    }));
    const client = { objects: { getRendition } } as unknown as VertesiaClient;
    const doc = { id: 'doc-1', name: 'Contract', content: { type: 'application/pdf' } } as ContentObjectItem;
    const setUrl = vi.fn();
    const setStatus = vi.fn();

    await retrieveRendition(client, doc, setUrl, vi.fn(), setStatus);

    await vi.waitFor(() => expect(setStatus).toHaveBeenLastCalledWith('ready'));
    expect(getRendition).toHaveBeenCalledExactlyOnceWith('doc-1', expect.objectContaining({ first_page_only: true }));
    expect(setUrl).toHaveBeenLastCalledWith('https://example.test/0000.jpeg');
});
