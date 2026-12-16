/** @vitest-environment jsdom */

import { fireEvent, screen, waitFor } from '@testing-library/react';
import type { ContentObject } from '@vertesia/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../../../__tests__/test-utils.js';
import { SvgSaveAsPngAction } from './SvgSaveAsPngAction.js';

const mocks = vi.hoisted(() => ({
    navigate: vi.fn(),
    create: vi.fn(),
    downloadFile: vi.fn(),
    rasterizeSvg: vi.fn(),
}));

vi.mock('@vertesia/ui/router', () => ({
    useNavigate: () => mocks.navigate,
}));

vi.mock('@vertesia/ui/session', () => ({
    useUserSession: () => ({
        store: { objects: { create: mocks.create } },
        client: { files: { downloadFile: mocks.downloadFile } },
    }),
}));

vi.mock('../../../permissions/UserPermissionsProvider', () => ({
    useUserPermissions: () => ({ hasPermission: () => true }),
}));

vi.mock('../../types/TypeRegistryProvider.js', () => ({
    useTypeRegistry: () => ({ registry: { types: [] } }),
}));

vi.mock('../../../media-viewer/svgRaster.js', () => ({
    rasterizeSvg: mocks.rasterizeSvg,
}));

const STORED = '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><text>Poster</text></svg>';
const PNG = new Blob(['png'], { type: 'image/png' });

const object = {
    id: 'object-1',
    name: 'poster',
    location: '/campaigns/summer',
    content: { type: 'image/svg+xml', name: 'poster.svg', source: 'gs://bucket/poster.svg', etag: 'etag-1' },
} as unknown as ContentObject;

async function saveWithType(type: 'confirm' | 'cancel') {
    const view = renderWithProviders(<SvgSaveAsPngAction object={object} />);
    fireEvent.click(screen.getByRole('button', { name: 'Save as PNG image' }));
    await screen.findByText(/A PNG picture of this SVG is saved as a new document/);
    fireEvent.click(screen.getByRole('button', { name: type === 'confirm' ? 'Confirm' : 'Cancel' }));
    return view;
}

describe('SvgSaveAsPngAction', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocks.downloadFile.mockImplementation(async () => new Response(STORED).body);
        mocks.rasterizeSvg.mockResolvedValue(PNG);
        mocks.create.mockResolvedValue({ id: 'object-2' });
    });

    it('saves a PNG of the stored SVG, with its fonts, as a new document and opens it', async () => {
        await saveWithType('confirm');

        await waitFor(() => expect(mocks.navigate).toHaveBeenCalledWith('/objects/object-2'));
        expect(mocks.downloadFile).toHaveBeenCalledWith('gs://bucket/poster.svg');
        const [svg, options] = mocks.rasterizeSvg.mock.calls[0] as [Blob, unknown];
        expect(await svg.text()).toBe(STORED);
        expect(options).toEqual({ maxSide: 4096, embedFonts: true });
        const [{ type, location, content }] = mocks.create.mock.calls[0] as [
            { type?: string; location?: string; content: File },
        ];
        expect(type).toBeUndefined();
        expect(location).toBe('/campaigns/summer');
        expect(content.name).toBe('poster.png');
        expect(content.type).toBe('image/png');
    });

    it('saves nothing when the type choice is cancelled', async () => {
        await saveWithType('cancel');

        await waitFor(() => expect(screen.queryByText(/A PNG picture of this SVG is saved/)).toBeNull());
        expect(mocks.downloadFile).not.toHaveBeenCalled();
        expect(mocks.create).not.toHaveBeenCalled();
    });

    it('reports a failure and stays on the object', async () => {
        mocks.rasterizeSvg.mockRejectedValue(new Error('SVG rasterization failed'));
        await saveWithType('confirm');

        await waitFor(() => expect(mocks.rasterizeSvg).toHaveBeenCalled());
        await waitFor(() =>
            expect((screen.getByRole('button', { name: 'Save as PNG image' }) as HTMLButtonElement).disabled).toBe(
                false,
            ),
        );
        expect(mocks.create).not.toHaveBeenCalled();
        expect(mocks.navigate).not.toHaveBeenCalled();
    });

    it('starts no second save while one runs, and saves without navigating once the page is left', async () => {
        let finish: (png: Blob) => void = () => undefined;
        mocks.rasterizeSvg.mockReturnValue(new Promise<Blob>((resolve) => (finish = resolve)));
        const view = await saveWithType('confirm');

        await waitFor(() => expect(mocks.rasterizeSvg).toHaveBeenCalledTimes(1));
        expect((screen.getByRole('button', { name: 'Save as PNG image' }) as HTMLButtonElement).disabled).toBe(true);

        view.unmount();
        finish(PNG);
        await waitFor(() => expect(mocks.create).toHaveBeenCalledTimes(1));
        expect(mocks.rasterizeSvg).toHaveBeenCalledTimes(1);
        expect(mocks.navigate).not.toHaveBeenCalled();
    });
});
