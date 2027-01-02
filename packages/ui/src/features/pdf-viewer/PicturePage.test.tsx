import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { ToastProvider } from '@vertesia/ui/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ResizeObserverStub } from '../../__tests__/resizeObserver.js';
import { renderWithProviders } from '../../__tests__/test-utils.js';
import type { PdfAnnotations } from './annotations/types.js';

vi.mock('../user/index.js', () => ({
    UserInfo: ({ userRef }: { userRef: string }) => <span>{userRef}</span>,
    UserName: ({ userRef }: { userRef: string }) => `Name of ${userRef}`,
}));

import { PdfPageSlider } from './PdfPageSlider';

const COPY = 'https://example.com/copy.jpg';
const ORIGINAL = 'https://example.com/original.png';

describe('a picture in the viewer', () => {
    /** Of the original: half as high as wide, as its copy in the tests. */
    let originalSize = { width: 4000, height: 2000 };
    beforeEach(() => {
        originalSize = { width: 4000, height: 2000 };
        vi.spyOn(HTMLImageElement.prototype, 'naturalWidth', 'get').mockImplementation(() => originalSize.width);
        vi.spyOn(HTMLImageElement.prototype, 'naturalHeight', 'get').mockImplementation(() => originalSize.height);
        vi.stubGlobal('ResizeObserver', ResizeObserverStub);
        // The view is 400 by 600 once the space around the picture is taken off.
        vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(436);
        vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(612);
        Element.prototype.scrollTo = vi.fn();
        Element.prototype.scrollIntoView = vi.fn();
        Object.defineProperty(HTMLImageElement.prototype, 'decode', {
            configurable: true,
            value: vi.fn(async () => {}),
        });
    });
    afterEach(() => {
        Reflect.deleteProperty(HTMLImageElement.prototype, 'decode');
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
    });

    async function setup(
        size: [number, number],
        annotations?: Pick<PdfAnnotations, 'items'>,
        getOriginal?: () => Promise<string>,
    ) {
        const onLoadError = vi.fn();
        const { container } = renderWithProviders(
            <ToastProvider>
                <PdfPageSlider
                    pdfUrl={COPY}
                    picture={{ alt: 'Roof', getOriginal }}
                    pageCount={1}
                    currentPage={1}
                    onChange={vi.fn()}
                    onLoadError={onLoadError}
                    compact
                    annotations={
                        annotations && {
                            canAdd: true,
                            onCreate: vi.fn(),
                            onChange: vi.fn(),
                            onDelete: vi.fn(),
                            ...annotations,
                        }
                    }
                />
            </ToastProvider>,
        );
        const image = () => container.querySelector('img') as HTMLImageElement;
        const load = () => {
            Object.defineProperties(image(), { naturalWidth: { value: size[0] }, naturalHeight: { value: size[1] } });
            fireEvent.load(image());
        };
        /** What it is drawn in. */
        const box = () => {
            const { width, height } = (image().parentElement as HTMLElement).style;
            return [width, height].map(Number.parseFloat);
        };
        return { container, image, load, box, onLoadError };
    }

    it('shows all of it at first, and has no pages', async () => {
        const wide = await setup([4000, 2000]);
        wide.load();
        await waitFor(() => expect(wide.box()).toEqual([400, 200]));
        expect(screen.getByRole('group', { name: 'Roof' })).toBeTruthy();
        expect(screen.queryByRole('button', { name: 'Next page' })).toBeNull();
        expect(screen.queryByText('1')).toBeNull();
        expect(screen.getByRole('button', { name: 'Fit to the view' })).toBeTruthy();

        // Turned, it is as high as the view at most.
        fireEvent.click(screen.getByRole('button', { name: 'Rotate' }));
        await waitFor(() => expect(wide.box()).toEqual([300, 600]));
    });

    it('fits a high one to the height of the view', async () => {
        const high = await setup([1000, 2000]);
        high.load();
        await waitFor(() => expect(high.box()).toEqual([300, 600]));
    });

    it('tells when it cannot be loaded', async () => {
        const { image, onLoadError } = await setup([10, 10]);
        fireEvent.error(image());
        expect(onLoadError).toHaveBeenCalled();
    });

    it('keeps the middle of the view in place when it is zoomed', async () => {
        vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(612);
        let left = 0;
        vi.spyOn(HTMLElement.prototype, 'scrollLeft', 'get').mockImplementation(() => left);
        vi.spyOn(HTMLElement.prototype, 'scrollLeft', 'set').mockImplementation((value) => {
            left = value;
        });
        const { load, box } = await setup([4000, 4000]);
        load();
        await waitFor(() => expect(box()).toEqual([400, 400]));
        for (let i = 0; i < 4; i++) fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }));
        const [width] = box();
        expect(width).toBeGreaterThan(600);
        // With the space on both sides of the picture.
        expect(left).toBeCloseTo((width + 24 - 436) / 2);
    });

    it('loads the original only for a zoom that shows more of it, and once', async () => {
        const getOriginal = vi.fn(async () => ORIGINAL);
        const { image, load } = await setup([500, 250], undefined, getOriginal);
        load();
        await screen.findByRole('group');
        const zoomIn = screen.getByRole('button', { name: 'Zoom in' });
        expect(getOriginal).not.toHaveBeenCalled();
        for (let i = 0; i < 4; i++) fireEvent.click(zoomIn);
        await waitFor(() => expect(image().getAttribute('src')).toBe(ORIGINAL));
        fireEvent.click(zoomIn);
        expect(getOriginal).toHaveBeenCalledOnce();
    });

    it('takes the original of a narrow one, whose short side was rounded', async () => {
        originalSize = { width: 6000, height: 40 };
        const { image, load } = await setup([200, 2], undefined, async () => ORIGINAL);
        load();
        await screen.findByRole('group');
        for (let i = 0; i < 4; i++) fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }));
        await waitFor(() => expect(image().getAttribute('src')).toBe(ORIGINAL));
    });

    it('loads the original once when the zoom goes down and up again meanwhile', async () => {
        let resolve = (_url: string) => {};
        const getOriginal = vi.fn(() => new Promise<string>((done) => (resolve = done)));
        const { image, load } = await setup([500, 250], undefined, getOriginal);
        load();
        await screen.findByRole('group');
        for (let i = 0; i < 4; i++) fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }));
        fireEvent.click(screen.getByRole('button', { name: 'Fit to the view' }));
        for (let i = 0; i < 4; i++) fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }));
        expect(getOriginal).toHaveBeenCalledOnce();
        await act(async () => resolve(ORIGINAL));
        await waitFor(() => expect(image().getAttribute('src')).toBe(ORIGINAL));
    });

    it('keeps a copy that lies on its side, as what is drawn on it would not fit the original', async () => {
        originalSize = { width: 2000, height: 4000 };
        const getOriginal = vi.fn(async () => ORIGINAL);
        const { image, load } = await setup([500, 250], undefined, getOriginal);
        load();
        await screen.findByRole('group');
        for (let i = 0; i < 4; i++) fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }));
        await act(async () => {});
        expect(getOriginal).toHaveBeenCalledOnce();
        expect(image().getAttribute('src')).toBe(COPY);
    });

    it('shows one that is very wide, and can be reached with the keyboard', async () => {
        const { load, box } = await setup([2000, 1]);
        load();
        await waitFor(() => expect(box()).toEqual([400, 1]));
        expect(screen.getByRole('group', { name: 'Roof' }).tabIndex).toBe(0);
    });

    it('keeps the copy when the original cannot be shown', async () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        const { image, load } = await setup([500, 250], undefined, async () => {
            throw new Error('403');
        });
        load();
        await screen.findByRole('group');
        for (let i = 0; i < 4; i++) fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }));
        await waitFor(() => expect(warn).toHaveBeenCalled());
        expect(image().getAttribute('src')).toBe(COPY);
    });

    it('has no tools for text, and draws each line with an outline', async () => {
        const { container, load } = await setup([842, 421], {
            items: [
                {
                    id: 'a',
                    page: 1,
                    shape: { type: 'square', rect: [100, 100, 200, 200] },
                    color: '#e03131',
                    text: 'Crack',
                },
            ],
        });
        load();
        await screen.findByRole('group');
        expect(screen.queryByRole('button', { name: 'Highlight' })).toBeNull();
        expect(screen.getByRole('button', { name: 'Rectangle' })).toBeTruthy();
        const lines = [...container.querySelectorAll('rect[stroke]')].map((line) => [
            line.getAttribute('stroke'),
            line.getAttribute('stroke-width'),
        ]);
        expect(lines).toEqual([
            ['#ffffff', '4'],
            ['#e03131', '2'],
        ]);

        await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Rectangle' })));
        expect(screen.getByLabelText('Draw on the image')).toBeTruthy();
    });
});
