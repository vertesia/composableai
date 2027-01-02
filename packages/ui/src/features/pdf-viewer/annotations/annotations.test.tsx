import { act, createEvent, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { type PdfPageGeometry, type PdfPoint, type PdfRect, pdfToDisplayed } from '@vertesia/common';
import { ToastProvider } from '@vertesia/ui/core';
import { type ComponentType, Fragment, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { renderWithProviders } from '../../../__tests__/test-utils.js';
import { type UserSession, UserSessionContext } from '../../../session/index.js';

/** What a test changes of the pages. */
const pdf = vi.hoisted(() => ({
    rotation: 0 as 0 | 90,
    isFirstPageShown: true,
    onRead: (_pageCount: number) => {},
}));

// Two pages of 300 by 400 points, without the PDF.
vi.mock('../PdfPageRenderer', () => ({
    PdfThumbnailList: ({
        currentPage,
        renderThumbnail,
        onPageCountChange,
    }: {
        currentPage: number;
        onPageCountChange: (pageCount: number) => void;
        renderThumbnail: (props: {
            pageNumber: number;
            isSelected: boolean;
            pageElement: ReactNode;
            pageHeight: number;
            geometry: PdfPageGeometry;
            onSelect: () => void;
        }) => ReactNode;
    }) => {
        pdf.onRead = onPageCountChange;
        return (pdf.isFirstPageShown ? [1, 2] : [2]).map((pageNumber) =>
            renderThumbnail({
                pageNumber,
                isSelected: pageNumber === currentPage,
                pageElement: <div data-testid={`page-${pageNumber}`} className="textLayer" />,
                pageHeight: 400,
                geometry: pageNumber === 2 ? { ...GEOMETRY, rotation: pdf.rotation } : GEOMETRY,
                onSelect: () => {},
            }),
        );
    },
}));
vi.mock('../../user/index.js', () => ({
    UserInfo: ({ userRef }: { userRef: string }) => <span>{userRef}</span>,
    UserName: ({ userRef }: { userRef: string }) => `Name of ${userRef}`,
}));

import { NotificationAcknowledgementContext } from '../../notifications/index.js';
import { PdfPageSlider } from '../PdfPageSlider';
import type {
    PdfAnnotation,
    PdfAnnotations,
    PdfRedactionAssistantView,
    PdfRedactionSearch,
    PdfRedactionSearches,
    PdfRedactionStatus,
} from './types.js';

type Wrapper = ComponentType<{ children: ReactNode }>;

const GEOMETRY: PdfPageGeometry = { crop_box: [0, 0, 300, 400], rotation: 0 };

const items: PdfAnnotation[] = [
    {
        id: 'a2',
        page: 2,
        shape: { type: 'square', rect: [100, 100, 200, 200] },
        color: '#123456',
        text: 'Why this price?',
        author: 'user:1',
        canEdit: true,
        canDelete: true,
    },
    {
        id: 'a1',
        page: 1,
        shape: { type: 'highlight', quads: [[10, 390, 60, 390, 60, 370, 10, 370]] },
        author: 'user:2',
    },
    { id: 'other', page: 1, shape: { type: 'other' }, canEdit: true },
    { id: 'earlier', page: 1, shape: { type: 'text', rect: [0, 0, 20, 20] }, canEdit: true, isOnEarlierFile: true },
];

describe('the annotations of a PDF', () => {
    beforeEach(() => {
        vi.stubGlobal(
            'ResizeObserver',
            class {
                observe() {}
                unobserve() {}
                disconnect() {}
            },
        );
        vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(() => 336);
        // A page is drawn at its own size.
        vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
            // The handle of the list is not under each click.
            return this.role === 'separator' ? new DOMRect(1000, 0, 1, 400) : new DOMRect(0, 0, 300, 400);
        });
        Element.prototype.scrollIntoView = vi.fn();
        Element.prototype.setPointerCapture = vi.fn();
        // Each character of a stamp is half as wide as the size of the text.
        const context = { measureText: (text: string) => ({ width: text.length * 50 }) };
        HTMLCanvasElement.prototype.getContext = vi.fn(() => context) as never;
    });
    afterEach(() => {
        Object.assign(pdf, { rotation: 0, isFirstPageShown: true });
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
    });

    function setup(
        given: Partial<PdfAnnotations> = {},
        register = vi.fn(),
        wrapper = Fragment as Wrapper,
        headerContainer?: HTMLElement,
    ) {
        const annotations = {
            items,
            canAdd: true,
            onCreate: vi.fn(async () => 'new'),
            onChange: vi.fn(async () => {}),
            onDelete: vi.fn(async () => {}),
            onEditingChange: vi.fn(),
            ...given,
        };
        const onChange = vi.fn();
        const viewer = (shown: PdfAnnotations) => (
            <NotificationAcknowledgementContext.Provider value={{ register }}>
                <ToastProvider>
                    <PdfPageSlider
                        pdfUrl="blob:contract"
                        pageCount={2}
                        currentPage={1}
                        onChange={onChange}
                        annotations={shown}
                        headerContainer={headerContainer}
                    />
                </ToastProvider>
            </NotificationAcknowledgementContext.Provider>
        );
        const Around = wrapper;
        const view = renderWithProviders(<Around>{viewer(annotations)}</Around>);
        const show = (shown: PdfAnnotations) => view.rerender(<Around>{viewer(shown)}</Around>);
        return { user: userEvent.setup(), annotations, onChange, view, show };
    }
    const tool = (name: string) => screen.getByRole('button', { name });
    const surface = (page: number) => screen.getByRole('application', { name: `Draw on page ${page}` });
    const openList = async (user: ReturnType<typeof userEvent.setup>) => {
        await user.click(screen.getByRole('button', { name: '4 annotations' }));
        return screen.getByRole('region', { name: 'Annotations' });
    };

    it('draws a rectangle with two clicks, and stops with Escape, one step at a time', async () => {
        const { user, annotations } = setup();
        await user.click(tool('Rectangle'));
        expect(annotations.onEditingChange).toHaveBeenLastCalledWith(true);
        fireEvent.click(surface(1), { clientX: 50, clientY: 60 });
        fireEvent.keyDown(surface(1), { key: 'Escape' });
        fireEvent.click(surface(1), { clientX: 150, clientY: 160 });
        expect(annotations.onCreate).not.toHaveBeenCalled();
        fireEvent.click(surface(1), { clientX: 100, clientY: 100 });
        await waitFor(() =>
            expect(annotations.onCreate).toHaveBeenCalledExactlyOnceWith({
                page: 1,
                shape: { type: 'square', rect: [100, 240, 150, 300] },
                color: '#e03131',
            }),
        );
        fireEvent.keyDown(surface(1), { key: 'Escape' });
        expect(screen.queryByRole('application')).toBeNull();
        expect(annotations.onEditingChange).toHaveBeenLastCalledWith(false);
    });

    it('shows the words that a comment is about, and that someone changed it', async () => {
        const quote = 'within thirty days';
        const author = 'agent:a:p:1:user:1';
        const { user } = setup({
            items: [
                { ...items[0], id: 'by-agent', text: 'Too short', author, quote, isEdited: true },
                ...items.slice(0, 3),
            ],
        });
        const cards = within(await openList(user)).getAllByRole('listitem');
        const cardOf = (text: string) => cards.find((card) => card.textContent?.includes(text)) as HTMLElement;
        const [card, other] = [cardOf('Too short'), cardOf('Why this price?')];
        expect(within(card).getByRole('blockquote').textContent).toBe(quote);
        expect(within(card).getByText('Edited')).toBeTruthy();
        expect(within(other).queryByRole('blockquote')).toBeNull();
        expect(within(other).queryByText('Edited')).toBeNull();
    });

    it('draws a rectangle by dragging', async () => {
        const { user, annotations } = setup();
        await user.click(tool('Rectangle'));
        const page = surface(2);
        fireEvent.pointerDown(page, { button: 0, clientX: 10, clientY: 20 });
        fireEvent.pointerMove(page, { clientX: 60, clientY: 90 });
        fireEvent.pointerUp(page, { clientX: 110, clientY: 120 });
        fireEvent.click(page, { clientX: 110, clientY: 120 });
        await waitFor(() => expect(annotations.onCreate).toHaveBeenCalledOnce());
        expect(annotations.onCreate).toHaveBeenCalledWith(
            expect.objectContaining({ page: 2, shape: { type: 'square', rect: [10, 280, 110, 380] } }),
        );
    });

    it('draws a rectangle by a drag without a move in between', async () => {
        const { user, annotations } = setup();
        await user.click(tool('Rectangle'));
        fireEvent.pointerDown(surface(1), { button: 0, clientX: 10, clientY: 20 });
        fireEvent.pointerUp(surface(1), { clientX: 110, clientY: 120 });
        fireEvent.click(surface(1), { clientX: 110, clientY: 120 });
        await waitFor(() => expect(annotations.onCreate).toHaveBeenCalledOnce());
    });

    it('stops a tool when the user cannot add any more, and keeps the text that is being written', async () => {
        const { user, annotations, show } = setup();
        const field = await edit(user, await openList(user));
        await user.click(tool('Rectangle'));
        show({ ...annotations, canAdd: false });
        expect(screen.queryByRole('application')).toBeNull();
        expect(field.isConnected).toBe(true);
    });

    it('draws a rectangle with the keyboard', async () => {
        const { user, annotations } = setup();
        tool('Rectangle').focus();
        await user.keyboard('{Enter}');
        expect(document.activeElement).toBe(surface(1));
        // Shows the crosshair in the middle, then sets the first corner.
        await user.keyboard('{Enter}{Enter}{ArrowRight}{ArrowRight}{Shift>}{ArrowDown}{/Shift}{ArrowDown}{Enter}');
        await waitFor(() =>
            expect(annotations.onCreate).toHaveBeenCalledWith(
                expect.objectContaining({ shape: { type: 'square', rect: [150, 189, 170, 200] } }),
            ),
        );
    });

    it('draws a polygon that is closed at its first corner, and lines that end at their last point', async () => {
        const { user, annotations } = setup();
        const click = (clientX: number, clientY: number) => fireEvent.click(surface(1), { clientX, clientY });
        await user.click(tool('Polygon'));
        click(50, 50);
        // The end of a double click: there is nothing to close yet.
        click(50, 50);
        click(150, 50);
        click(200, 200);
        fireEvent.keyDown(surface(1), { key: 'Escape' });
        click(150, 150);
        expect(annotations.onCreate).not.toHaveBeenCalled();
        click(55, 55);
        const points = [[50, 350], [150, 350], [150, 250]]; // biome-ignore format: a line of points
        await waitFor(() =>
            expect(annotations.onCreate).toHaveBeenCalledExactlyOnceWith({
                page: 1,
                shape: { type: 'polygon', points },
                color: '#e03131',
            }),
        );

        await user.click(tool('Connected lines'));
        click(50, 50);
        click(150, 50);
        // The line goes to the pointer only while it is on the page.
        const drawn = () => surface(1).querySelector('path')?.getAttribute('d');
        fireEvent.pointerMove(surface(1), { clientX: 200, clientY: 200 });
        expect(drawn()).toBe('M50,50L150,50L200,200');
        fireEvent.pointerLeave(surface(1));
        expect(drawn()).toBe('M50,50L150,50');
        // Near the first point, where a polygon would end.
        click(55, 55);
        click(55, 55);
        const lines = [[50, 350], [150, 350], [55, 345]]; // biome-ignore format: a line of points
        await waitFor(() =>
            expect(annotations.onCreate).toHaveBeenLastCalledWith(
                expect.objectContaining({ shape: { type: 'polyline', points: lines } }),
            ),
        );
        expect(annotations.onCreate).toHaveBeenCalledTimes(2);
    });

    it('makes one annotation of the strokes that are drawn until the end, without those that are undone', async () => {
        const { user, annotations } = setup();
        await user.click(tool('Freehand'));
        const draw = (...[first, ...others]: [number, number][]) => {
            const page = surface(1);
            fireEvent.pointerDown(page, { button: 0, clientX: first[0], clientY: first[1] });
            for (const [clientX, clientY] of others) fireEvent.pointerMove(page, { clientX, clientY });
            const [clientX, clientY] = others.at(-1) ?? first;
            fireEvent.pointerUp(page, { clientX, clientY });
            fireEvent.click(page, { clientX, clientY });
        };
        draw([50, 100], [100, 100], [100, 200]);
        draw([10, 10], [90, 90]);
        fireEvent.keyDown(surface(1), { key: 'Escape' });
        // The dot of an i.
        draw([50, 50]);
        expect(annotations.onCreate).not.toHaveBeenCalled();
        await user.click(screen.getByRole('button', { name: 'Done' }));
        const strokes = [[[50, 300], [100, 300], [100, 200]], [[50, 350]]]; // biome-ignore format: lines of points
        expect(annotations.onCreate).toHaveBeenCalledExactlyOnceWith({
            page: 1,
            shape: { type: 'ink', strokes },
            color: '#e03131',
        });
        expect(screen.queryByRole('application')).toBeNull();
    });

    it('saves what is drawn when another tool starts, or on another page, and drops what is too short', async () => {
        const { user, annotations } = setup();
        await user.click(tool('Connected lines'));
        for (const clientX of [50, 100]) fireEvent.click(surface(1), { clientX, clientY: 50 });
        fireEvent.click(surface(2), { clientX: 50, clientY: 50 });
        expect(annotations.onCreate).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ page: 1 }));
        // One point is not a line.
        await user.click(tool('Freehand'));
        expect(annotations.onCreate).toHaveBeenCalledOnce();
        fireEvent.click(surface(2), { clientX: 50, clientY: 50 });
        await user.click(tool('Rectangle'));
        expect(annotations.onCreate).toHaveBeenCalledTimes(2);
        expect(annotations.onCreate).toHaveBeenLastCalledWith(
            expect.objectContaining({ page: 2, shape: { type: 'ink', strokes: [[[50, 350]]] } }),
        );
    });

    it('ends a line with the keyboard only where the crosshair did not move', async () => {
        const { user, annotations } = setup();
        await user.click(tool('Connected lines'));
        const press = (...keys: string[]) => {
            for (const key of keys) fireEvent.keyDown(surface(1), { key, shiftKey: true });
        };
        // The first Enter shows the crosshair. With Shift, it moves by one point.
        press('Enter', 'Enter', 'ArrowRight', 'Enter', 'ArrowDown', 'Enter');
        expect(annotations.onCreate).not.toHaveBeenCalled();
        press('Enter');
        const [[drawing]] = vi.mocked(annotations.onCreate).mock.calls;
        expect(drawing.shape).toMatchObject({ type: 'polyline', points: { length: 3 } });
    });

    it('draws a polygon again to give it another place, and keeps its place when that is cancelled', async () => {
        const points: PdfPoint[] = [[10, 390], [30, 370], [10, 370]]; // biome-ignore format: a line of points
        const polygon: PdfAnnotation = { id: 'p', page: 1, shape: { type: 'polygon', points }, canEdit: true };
        const { user, annotations } = setup({ items: [polygon] });
        await user.click(screen.getByRole('button', { name: '1 annotation' }));
        const redraw = async (...corners: number[][]) => {
            await user.click(screen.getByRole('button', { name: 'Edit the annotation: Polygon · Page 1' }));
            await user.click(screen.getByRole('button', { name: 'Change the place: Polygon · Page 1' }));
            for (const [clientX, clientY] of corners) fireEvent.click(surface(1), { clientX, clientY });
        };
        await redraw([100, 100], [200, 100], [200, 200]);
        await user.click(screen.getByRole('button', { name: 'Cancel' }));
        expect(annotations.onChange).not.toHaveBeenCalled();
        await redraw([100, 100], [200, 100], [200, 200], [100, 100]);
        expect(annotations.onChange).toHaveBeenCalledExactlyOnceWith(polygon, {
            page: 1,
            shape: { type: 'polygon', points: [[100, 300], [200, 300], [200, 200]] }, // biome-ignore format: a line of points
        });
        expect(annotations.onCreate).not.toHaveBeenCalled();
    });

    it('starts another freehand drawing after the most strokes that one can have', async () => {
        const { user, annotations } = setup();
        await user.click(tool('Freehand'));
        for (let dot = 0; dot < 101; dot++) {
            fireEvent.click(surface(1), { clientX: 10 + (dot % 20) * 10, clientY: 50 + Math.floor(dot / 20) * 10 });
        }
        expect(annotations.onCreate).toHaveBeenCalledExactlyOnceWith(
            expect.objectContaining({ shape: { type: 'ink', strokes: expect.objectContaining({ length: 100 }) } }),
        );
        // The same button ends it.
        await user.click(tool('Freehand'));
        expect(annotations.onCreate).toHaveBeenCalledTimes(2);
        expect(screen.queryByRole('application')).toBeNull();
    });

    it('drops only the stroke that is being drawn with Escape, and keeps a quick one that comes back', async () => {
        const { user, annotations } = setup();
        await user.click(tool('Freehand'));
        const page = surface(1);
        fireEvent.pointerDown(page, { button: 0, clientX: 50, clientY: 50 });
        // Between two frames, the pointer went to the right and back.
        const move = createEvent.pointerMove(page, { clientX: 51, clientY: 50 });
        Object.defineProperty(move, 'getCoalescedEvents', { value: () => [{ clientX: 80, clientY: 50 }] });
        fireEvent(page, move);
        fireEvent.pointerUp(page, { clientX: 51, clientY: 50 });
        fireEvent.click(page, { clientX: 51, clientY: 50 });

        fireEvent.pointerDown(page, { button: 0, clientX: 50, clientY: 100 });
        fireEvent.pointerMove(page, { clientX: 100, clientY: 100 });
        fireEvent.keyDown(page, { key: 'Escape' });
        fireEvent.pointerUp(page, { clientX: 150, clientY: 100 });
        fireEvent.click(page, { clientX: 150, clientY: 100 });
        await user.click(screen.getByRole('button', { name: 'Done' }));
        const strokes = [[[50, 350], [80, 350], [51, 350]]]; // biome-ignore format: a line of points
        expect(annotations.onCreate).toHaveBeenCalledExactlyOnceWith(
            expect.objectContaining({ shape: { type: 'ink', strokes } }),
        );
    });

    it('gives a freehand drawing another place and size with two clicks', async () => {
        const drawing: PdfAnnotation = {
            id: 'ink',
            page: 1,
            shape: { type: 'ink', strokes: [[[10, 390], [30, 370]]] }, // biome-ignore format: a line of points
            canEdit: true,
        };
        const { user, annotations } = setup({ items: [drawing] });
        await user.click(screen.getByRole('button', { name: '1 annotation' }));
        await user.click(screen.getByRole('button', { name: 'Edit the annotation: Freehand · Page 1' }));
        await user.click(screen.getByRole('button', { name: 'Change the place: Freehand · Page 1' }));
        fireEvent.click(surface(1), { clientX: 100, clientY: 100 });
        fireEvent.click(surface(1), { clientX: 200, clientY: 150 });
        expect(annotations.onChange).toHaveBeenCalledExactlyOnceWith(drawing, {
            page: 1,
            shape: { type: 'ink', strokes: [[[100, 300], [200, 250]]] }, // biome-ignore format: a line of points
        });
    });

    it('keeps a freehand drawing upright on a page that is turned another way, far from the one where it was', async () => {
        pdf.rotation = 90;
        const drawing: PdfAnnotation = {
            id: 'ink',
            page: 1,
            shape: { type: 'ink', strokes: [[[10, 390], [10, 350], [30, 350]]] }, // biome-ignore format: a line of points
            canEdit: true,
        };
        const { user, annotations, show } = setup({ items: [drawing] });
        await user.click(screen.getByRole('button', { name: '1 annotation' }));
        await user.click(screen.getByRole('button', { name: 'Edit the annotation: Freehand · Page 1' }));
        await user.click(screen.getByRole('button', { name: 'Change the place: Freehand · Page 1' }));
        pdf.isFirstPageShown = false;
        show({ ...annotations });
        expect(screen.queryByRole('application', { name: 'Draw on page 1' })).toBeNull();
        // The page is 400 wide as displayed, on a sheet of 300 pixels.
        fireEvent.click(surface(2), { clientX: 75, clientY: 200 });
        fireEvent.click(surface(2), { clientX: 150, clientY: 400 });
        const [[, { page, shape }]] = vi.mocked(annotations.onChange).mock.calls;
        if (shape?.type !== 'ink') throw new Error('No drawing');
        const turned: PdfPageGeometry = { ...GEOMETRY, rotation: 90 };
        const places = shape.strokes[0].map((point) => pdfToDisplayed(point, turned));
        expect([page, places]).toEqual([2, [[100, 150], [100, 300], [200, 300]]]); // biome-ignore format: a line of points
    });

    it('follows a rotation of the view while the page of the moved drawing is not drawn', async () => {
        const drawing: PdfAnnotation = {
            id: 'ink',
            page: 1,
            shape: { type: 'ink', strokes: [[[10, 390], [10, 350], [30, 350]]] }, // biome-ignore format: a line of points
            canEdit: true,
        };
        const { user, annotations, show } = setup({ items: [drawing] });
        await user.click(screen.getByRole('button', { name: '1 annotation' }));
        await user.click(screen.getByRole('button', { name: 'Edit the annotation: Freehand · Page 1' }));
        await user.click(screen.getByRole('button', { name: 'Change the place: Freehand · Page 1' }));
        pdf.isFirstPageShown = false;
        show({ ...annotations });
        await user.click(screen.getByRole('button', { name: 'Rotate' }));
        fireEvent.click(surface(2), { clientX: 75, clientY: 75 });
        fireEvent.click(surface(2), { clientX: 150, clientY: 150 });
        const [[, { page, shape }]] = vi.mocked(annotations.onChange).mock.calls;
        if (shape?.type !== 'ink') throw new Error('No drawing');
        const turned: PdfPageGeometry = { ...GEOMETRY, rotation: 90 };
        const places = shape.strokes[0].map((point) => pdfToDisplayed(point, turned));
        // Turned to the right, as the page where it was.
        expect(page).toBe(2);
        const [[right, top], corner, [left, bottom]] = places;
        expect(corner).toEqual([left, top]);
        expect(right).toBeGreaterThan(left);
        expect(bottom).toBeGreaterThan(top);
    });

    it('moves a dot with a double click', async () => {
        const dot: PdfAnnotation = {
            id: 'dot',
            page: 1,
            shape: { type: 'ink', strokes: [[[10, 390]]] },
            canEdit: true,
        };
        const { user, annotations } = setup({ items: [dot] });
        await user.click(screen.getByRole('button', { name: '1 annotation' }));
        await user.click(screen.getByRole('button', { name: 'Edit the annotation: Freehand · Page 1' }));
        await user.click(screen.getByRole('button', { name: 'Change the place: Freehand · Page 1' }));
        for (const detail of [1, 2]) fireEvent.click(surface(1), { clientX: 100, clientY: 100, detail });
        expect(annotations.onChange).toHaveBeenCalledExactlyOnceWith(dot, {
            page: 1,
            shape: { type: 'ink', strokes: [[[100, 300]]] },
        });
    });

    it('draws dots that are close to each other, and one for a double click', async () => {
        const { user, annotations } = setup();
        await user.click(tool('Freehand'));
        for (const clientX of [50, 53, 56]) fireEvent.click(surface(1), { clientX, clientY: 50, detail: 1 });
        fireEvent.click(surface(1), { clientX: 56, clientY: 50, detail: 2 });
        await user.click(tool('Polygon'));
        const strokes = [[[50, 350]], [[53, 350]], [[56, 350]]]; // biome-ignore format: lines of points
        expect(annotations.onCreate).toHaveBeenCalledExactlyOnceWith(
            expect.objectContaining({ shape: { type: 'ink', strokes } }),
        );
        // Closed with a double click: another one does not start.
        for (const [clientX, clientY] of [
            [50, 50],
            [150, 50],
            [150, 150],
            [50, 50],
        ]) {
            // biome-ignore format: a line of points
            fireEvent.click(surface(1), { clientX, clientY, detail: 1 });
        }
        fireEvent.click(surface(1), { clientX: 50, clientY: 50, detail: 2 });
        expect(annotations.onCreate).toHaveBeenCalledTimes(2);
        expect(surface(1).querySelector('path')).toBeNull();
    });

    it('draws with one finger at a time, also on two pages', async () => {
        const { user, annotations } = setup();
        await user.click(tool('Freehand'));
        fireEvent.pointerDown(surface(1), { button: 0, pointerId: 1, clientX: 50, clientY: 50 });
        fireEvent.pointerDown(surface(2), { button: 0, pointerId: 2, clientX: 50, clientY: 50 });
        fireEvent.pointerUp(surface(2), { pointerId: 2, clientX: 150, clientY: 50 });
        // Nor when it touches the page again.
        fireEvent.pointerDown(surface(2), { button: 0, pointerId: 3, clientX: 50, clientY: 50 });
        fireEvent.pointerUp(surface(2), { pointerId: 3, clientX: 150, clientY: 50 });
        fireEvent.pointerUp(surface(1), { pointerId: 1, clientX: 100, clientY: 50 });
        await user.click(screen.getByRole('button', { name: 'Done' }));
        expect(annotations.onCreate).toHaveBeenCalledExactlyOnceWith(
            expect.objectContaining({ page: 1, shape: { type: 'ink', strokes: [[[50, 350], [100, 350]]] } }), // biome-ignore format: a line of points
        );
    });

    it('shows the line to where the keyboard sets the next point, after the pointer was used', async () => {
        const { user } = setup();
        await user.click(tool('Connected lines'));
        fireEvent.click(surface(1), { clientX: 50, clientY: 50 });
        fireEvent.pointerMove(surface(1), { clientX: 220, clientY: 180 });
        fireEvent.keyDown(surface(1), { key: 'Enter' });
        expect(surface(1).querySelector('path')?.getAttribute('d')).toBe('M50,50L150,200');
        fireEvent.pointerMove(surface(1), { clientX: 220, clientY: 180 });
        fireEvent.keyDown(surface(1), { key: 'Enter' });
        expect(surface(1).querySelector('path')?.getAttribute('d')).toBe('M50,50L150,200L150,200');
    });

    it('sets one point while Enter is held down', async () => {
        const { user, annotations } = setup();
        await user.click(tool('Connected lines'));
        fireEvent.click(surface(1), { clientX: 50, clientY: 50 });
        fireEvent.keyDown(surface(1), { key: 'Enter' });
        fireEvent.keyDown(surface(1), { key: 'Enter' });
        fireEvent.keyDown(surface(1), { key: 'Enter', repeat: true });
        expect(annotations.onCreate).not.toHaveBeenCalled();
        fireEvent.keyDown(surface(1), { key: 'Enter' });
        expect(annotations.onCreate).toHaveBeenCalledOnce();
    });

    it('draws an arrow towards the second point, and gives it another end', async () => {
        const { user, annotations, view, show } = setup();
        await user.click(tool('Arrow'));
        fireEvent.pointerDown(surface(1), { button: 0, clientX: 110, clientY: 100 });
        fireEvent.pointerUp(surface(1), { clientX: 10, clientY: 100 });
        const shape = { type: 'line' as const, points: [[110, 300], [10, 300]] as [PdfPoint, PdfPoint], arrow: true }; // biome-ignore format: a line of points
        await waitFor(() =>
            expect(annotations.onCreate).toHaveBeenCalledExactlyOnceWith({ page: 1, shape, color: '#e03131' }),
        );
        await user.keyboard('{Escape}');
        const arrow: PdfAnnotation = { id: 'arrow', page: 1, shape, canEdit: true };
        show({ ...annotations, items: [arrow] });
        await user.click(screen.getByRole('button', { name: '1 annotation' }));
        await user.click(screen.getByRole('button', { name: 'Arrow · Page 1' }));
        const ends = view.container.querySelectorAll('[data-drag="resize"]');
        expect(ends).toHaveLength(2);
        fireEvent.pointerDown(ends[1], { button: 0, clientX: 10, clientY: 100 });
        fireEvent.pointerUp(ends[1], { clientX: 10, clientY: 50 });
        expect(annotations.onChange).toHaveBeenCalledExactlyOnceWith(arrow, {
            shape: { ...shape, points: [[110, 300], [10, 350]] }, // biome-ignore format: a line of points
        });
        await user.click(screen.getByRole('button', { name: 'Edit the annotation: Arrow · Page 1' }));
        await user.click(screen.getByRole('button', { name: 'Change the place: Arrow · Page 1' }));
        expect(tool('Arrow').getAttribute('aria-pressed')).toBe('true');
        expect(tool('Line').getAttribute('aria-pressed')).toBe('false');
    });

    it('draws with one finger when there are two on the page', async () => {
        const { user, annotations } = setup({ items: [] });
        await user.click(screen.getByRole('button', { name: 'Arrow' }));
        const page = surface(1);
        fireEvent.pointerDown(page, { button: 0, pointerId: 1, clientX: 10, clientY: 20 });
        fireEvent.pointerDown(page, { button: 0, pointerId: 2, clientX: 200, clientY: 200 });
        fireEvent.pointerUp(page, { pointerId: 2, clientX: 250, clientY: 200 });
        expect(annotations.onCreate).not.toHaveBeenCalled();
        fireEvent.pointerUp(page, { pointerId: 1, clientX: 110, clientY: 20 });
        const points = [[10, 380], [110, 380]]; // biome-ignore format: a line of points
        await waitFor(() =>
            expect(annotations.onCreate).toHaveBeenCalledExactlyOnceWith(
                expect.objectContaining({ shape: { type: 'line', points, arrow: true } }),
            ),
        );
    });

    it('asks for the text of a text box, and does not save it without one', async () => {
        const { user, annotations } = setup();
        await user.click(tool('Text box'));
        fireEvent.click(surface(1), { clientX: 100, clientY: 100 });
        fireEvent.click(surface(1), { clientX: 200, clientY: 150 });
        const field = await screen.findByRole('textbox', { name: /^Text of the annotation/ });
        expect(document.activeElement).toBe(field);
        await user.keyboard('  ');
        expect(screen.getByRole('button', { name: 'Save' })).toHaveProperty('disabled', true);
        fireEvent.submit(field);
        expect(annotations.onCreate).not.toHaveBeenCalled();
        await user.keyboard('See clause 4{Enter}and 5');
        await user.click(screen.getByRole('button', { name: 'Save' }));
        expect(annotations.onCreate).toHaveBeenCalledExactlyOnceWith({
            page: 1,
            shape: { type: 'freetext', rect: [100, 250, 200, 300], rotation: 0 },
            color: '#e03131',
            text: 'See clause 4\nand 5',
            mentions: [],
        });
    });

    it('stamps a common text with a click, as large as its frame allows', async () => {
        const { user, annotations, view, show } = setup();
        await user.click(tool('Stamp'));
        fireEvent.click(surface(1), { clientX: 150, clientY: 100 });
        await screen.findByRole('textbox', { name: /^Text of the annotation/ });
        await user.click(screen.getByRole('button', { name: 'Approved' }));
        await user.click(screen.getByRole('button', { name: 'Save' }));
        const shape = { type: 'stamp' as const, rect: [85, 280, 215, 320] as PdfRect, rotation: 0 as const };
        const drawing = { page: 1, shape, color: '#e03131', text: 'Approved', mentions: [] };
        expect(annotations.onCreate).toHaveBeenCalledExactlyOnceWith(drawing);
        const sizeOf = (text: string, rect: PdfRect = shape.rect) => {
            show({ ...annotations, items: [{ id: 'stamp', ...drawing, text, shape: { ...shape, rect } }] });
            return Number(view.container.querySelector('svg text')?.getAttribute('font-size'));
        };
        expect(sizeOf('OK')).toBeCloseTo(28);
        expect(sizeOf('Approved by the legal team')).toBeCloseTo(8.8);
        expect(sizeOf('Approved', [85, 280, 135, 320])).toBeCloseTo(11);
        expect(sizeOf('Approved', [85, 280, 215, 290])).toBeCloseTo(7);
    });

    it('says where to mention someone when an @ is written on a stamp', async () => {
        const hint = 'To mention someone, reply to the stamp.';
        const { user } = setup({ onFindPeople: async () => [] });
        await user.click(tool('Stamp'));
        fireEvent.click(surface(1), { clientX: 150, clientY: 100 });
        await user.type(await screen.findByRole('textbox', { name: /^Text of the annotation/ }), 'me@example.com ');
        expect(screen.queryByText(hint)).toBeNull();
        await user.keyboard('(@');
        expect(screen.getByText(hint)).toBeTruthy();
        await user.click(screen.getByRole('button', { name: 'Approved' }));
        expect(screen.queryByText(hint)).toBeNull();
    });

    it('keeps the text of a note that was not saved', async () => {
        const onCreate = vi.fn().mockRejectedValueOnce(new Error('Too late')).mockResolvedValue('new');
        const { user } = setup({ onCreate });
        await user.click(tool('Note'));
        fireEvent.click(surface(1), { clientX: 100, clientY: 100 });
        const field = await screen.findByRole('textbox', { name: 'Add a comment' });
        expect(document.activeElement).toBe(field);
        expect(onCreate).not.toHaveBeenCalled();
        await user.keyboard(' Ask Legal ');
        await user.click(screen.getByRole('radio', { name: 'Blue' }));
        await user.click(screen.getByRole('button', { name: 'Save' }));
        expect(await screen.findByText('Too late')).toBeTruthy();
        expect(field).toHaveProperty('value', ' Ask Legal ');
        await user.click(screen.getByRole('button', { name: 'Save' }));
        await waitFor(() => expect(field.isConnected).toBe(false));
        expect(onCreate).toHaveBeenLastCalledWith({
            page: 1,
            shape: { type: 'text', rect: [90, 290, 110, 310] },
            color: '#339af0',
            text: 'Ask Legal',
            mentions: [],
        });
    });

    it('lists all of them by page, and draws only those whose place is known', async () => {
        const { user, view, onChange } = setup();
        const list = await openList(user);
        expect(
            within(list)
                .getAllByRole('listitem')
                .map((item) => item.textContent),
        ).toEqual([
            expect.stringContaining('Highlight · Page 1'),
            expect.stringContaining('Annotation · Page 1'),
            expect.stringContaining('Rectangle · Page 2'),
            expect.stringContaining('Note · Page 1'),
        ]);
        expect(within(list).getByRole('heading', { name: 'Made on an earlier file' })).toBeTruthy();
        expect(view.container.querySelectorAll('polygon')).toHaveLength(1);
        expect(view.container.querySelectorAll('rect[stroke="#123456"]')).toHaveLength(1);
        expect(view.container.querySelectorAll('svg path[fill="#ffd400"]')).toHaveLength(0);

        // The user can only read the first one, and nobody can go to what is not drawn.
        expect(within(list).getAllByRole('button', { name: /: Highlight · Page 1/ })).toEqual([
            within(list).getByRole('button', { name: 'Go to the annotation: Highlight · Page 1' }),
        ]);
        expect(within(list).getAllByRole('button', { name: /^Go to/ })).toHaveLength(2);
        await user.click(within(list).getByRole('button', { name: 'Go to the annotation: Rectangle · Page 2' }));
        expect(onChange).toHaveBeenCalledWith(2);
        const title = within(list).getByRole('button', { name: 'Rectangle · Page 2' });
        expect(title.getAttribute('aria-current')).toBe('true');
    });

    it('changes the text, the color and the place from the list', async () => {
        const { user, annotations } = setup();
        const list = await openList(user);
        await user.click(within(list).getByRole('button', { name: 'Edit the annotation: Rectangle · Page 2' }));
        await user.keyboard(' Ask.');
        await user.click(screen.getByRole('radio', { name: 'Green' }));
        await user.click(screen.getByRole('button', { name: 'Save' }));
        expect(annotations.onChange).toHaveBeenLastCalledWith(items[0], {
            text: 'Why this price? Ask.',
            mentions: [],
            color: '#51cf66',
        });
        await waitFor(() =>
            expect(document.activeElement).toBe(
                screen.getByRole('button', { name: /^Edit the annotation: Rectangle/ }),
            ),
        );

        await user.click(within(list).getByRole('button', { name: 'Edit the annotation: Rectangle · Page 2' }));
        await user.click(within(list).getByRole('button', { name: 'Change the place: Rectangle · Page 2' }));
        fireEvent.click(surface(1), { clientX: 0, clientY: 0 });
        fireEvent.click(surface(1), { clientX: 40, clientY: 40 });
        expect(annotations.onChange).toHaveBeenLastCalledWith(items[0], {
            page: 1,
            shape: { type: 'square', rect: [0, 360, 40, 400] },
        });
        expect(annotations.onCreate).not.toHaveBeenCalled();
        await waitFor(() => expect(screen.queryByRole('application')).toBeNull());
    });

    it('resizes the selected rectangle by a corner', async () => {
        const { user, annotations, view } = setup();
        const list = await openList(user);
        await user.click(within(list).getByRole('button', { name: 'Rectangle · Page 2' }));
        const corners = view.container.querySelectorAll('[data-drag="resize"]');
        expect(corners).toHaveLength(4);
        fireEvent.pointerDown(corners[2], { button: 0, clientX: 200, clientY: 300 });
        fireEvent.pointerMove(corners[2], { clientX: 220, clientY: 310 });
        // The same element all along: it has the pointer.
        expect(corners[2].isConnected).toBe(true);
        // It can go further than the last move.
        fireEvent.pointerUp(corners[2], { clientX: 250, clientY: 320 });
        expect(annotations.onChange).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: 'a2' }), {
            shape: { type: 'square', rect: [100, 80, 250, 200] },
        });
        await act(async () => {});
    });

    it('selects an annotation with a click on the page, and opens the list after the time for a second click', async () => {
        const { view } = setup();
        fireEvent.pointerDown(screen.getByTestId('page-2'), { clientX: 150, clientY: 250 });
        fireEvent.click(screen.getByTestId('page-2'), { clientX: 150, clientY: 250 });
        expect(view.container.querySelectorAll('[data-drag="move"]')).toHaveLength(1);
        expect(screen.queryByRole('region', { name: 'Annotations' })).toBeNull();
        const list = await screen.findByRole('region', { name: 'Annotations' });
        expect(within(list).getByRole('button', { name: 'Rectangle · Page 2', current: true })).toBeTruthy();
    });

    it('edits an annotation with a double click on the page, unless something would be lost', async () => {
        const { user } = setup();
        const doubleClick = (page: number, clientX: number, clientY: number) => {
            for (const detail of [1, 2]) {
                fireEvent.pointerDown(screen.getByTestId(`page-${page}`), { clientX, clientY });
                fireEvent.click(screen.getByTestId(`page-${page}`), { clientX, clientY, detail });
            }
        };
        doubleClick(2, 150, 250);
        const field = await screen.findByRole<HTMLTextAreaElement>('textbox', { name: 'Add a comment' });
        expect(field.value).toBe('Why this price?');
        expect(document.activeElement).toBe(field);
        await user.keyboard(' Ask.');
        doubleClick(2, 150, 250);
        expect(field.value).toBe('Why this price? Ask.');
        await user.keyboard('{Escape}');
        // The highlight of someone else.
        doubleClick(1, 30, 20);
        const list = screen.getByRole('region', { name: 'Annotations' });
        expect(within(list).getByRole('button', { name: 'Highlight · Page 1', current: true })).toBeTruthy();
        expect(within(list).queryByRole('textbox')).toBeNull();
    });

    it('deletes one after a confirmation', async () => {
        const { user, annotations } = setup();
        const list = await openList(user);
        await user.click(within(list).getByRole('button', { name: 'Delete the annotation: Rectangle · Page 2' }));
        expect(annotations.onDelete).not.toHaveBeenCalled();
        await user.click(screen.getByRole('button', { name: 'Confirm' }));
        await waitFor(() => expect(annotations.onDelete).toHaveBeenCalledExactlyOnceWith(items[0]));
    });

    const edit = async (user: ReturnType<typeof userEvent.setup>, list: HTMLElement) => {
        await user.click(within(list).getByRole('button', { name: 'Edit the annotation: Rectangle · Page 2' }));
        return screen.getByRole('textbox', { name: 'Add a comment' });
    };

    it('stops editing when the edited annotation is gone', async () => {
        const { user, annotations, show } = setup();
        await edit(user, await openList(user));
        expect(annotations.onEditingChange).toHaveBeenLastCalledWith(true);
        show({ ...annotations, items: items.slice(1) });
        expect(annotations.onEditingChange).toHaveBeenLastCalledWith(false);
    });

    it('keeps a text that is being written when the list closes, and lets no other one start', async () => {
        const { user } = setup();
        const field = await edit(user, await openList(user));
        await user.keyboard(' Ask.');
        expect(screen.getByRole('button', { name: 'Edit the annotation: Annotation · Page 1' })).toHaveProperty(
            'disabled',
            true,
        );
        const toggle = screen.getByRole('button', { name: '4 annotations' });
        await user.click(toggle);
        expect(toggle.getAttribute('aria-expanded')).toBe('false');
        await user.click(tool('Rectangle'));
        await user.click(toggle);
        expect(field.isConnected).toBe(true);
        expect(field).toHaveProperty('value', 'Why this price? Ask.');
    });

    it('leaves Escape to the field that has the focus', async () => {
        const { user } = setup();
        const list = await openList(user);
        await user.click(tool('Rectangle'));
        const field = await edit(user, list);
        await user.keyboard('{Escape}');
        expect(field.isConnected).toBe(false);
        expect(screen.getAllByRole('application')).toHaveLength(2);
        const outside = document.createElement('input');
        document.body.append(outside);
        fireEvent.keyDown(outside, { key: 'Escape' });
        outside.remove();
        expect(screen.getAllByRole('application')).toHaveLength(2);
        fireEvent.keyDown(document.body, { key: 'Escape' });
        expect(screen.queryByRole('application')).toBeNull();
    });

    it('lets no new note replace a text that is being written', async () => {
        const { user } = setup();
        const list = await openList(user);
        await user.click(tool('Note'));
        const field = await edit(user, list);
        expect(screen.queryByRole('application')).toBeNull();
        await user.keyboard('?');
        expect(tool('Note')).toHaveProperty('disabled', true);
        await user.keyboard('{Backspace}');
        // Without a change, there is nothing to lose.
        await user.click(tool('Note'));
        expect(field.isConnected).toBe(false);
        fireEvent.click(surface(1), { clientX: 100, clientY: 100 });
        await screen.findByRole('textbox', { name: 'Add a comment' });
        await user.click(screen.getByRole('radio', { name: 'Blue' }));
        expect(tool('Note')).toHaveProperty('disabled', true);
    });

    it('edits another annotation at once, unless something would be lost', async () => {
        const { user } = setup();
        const list = await openList(user);
        const field = await edit(user, list);
        const other = within(list).getByRole('button', { name: 'Edit the annotation: Note · Page 1' });
        await user.click(other);
        expect(field.isConnected).toBe(false);
        expect(document.activeElement).toBe(within(list).getByRole('textbox'));
        await edit(user, list);
        await user.keyboard('?');
        expect(other).toHaveProperty('disabled', true);
        await user.keyboard('{Escape}');
        expect(other).toHaveProperty('disabled', false);
    });

    it('takes the focus to the page only when a tool starts', async () => {
        const { user, annotations, show } = setup();
        await user.click(tool('Rectangle'));
        expect(document.activeElement).toBe(surface(1));
        const toggle = screen.getByRole('button', { name: '4 annotations' });
        toggle.focus();
        show({ ...annotations });
        expect(document.activeElement).toBe(toggle);
    });

    it('keeps what is written while the place is changed, and closes a form without changes', async () => {
        const { user } = setup();
        const list = await openList(user);
        const edit = () => within(list).getByRole('button', { name: 'Edit the annotation: Rectangle · Page 2' });
        const move = () => within(list).getByRole('button', { name: 'Change the place: Rectangle · Page 2' });
        await user.click(edit());
        await user.click(move());
        expect(within(list).queryByRole('textbox')).toBeNull();
        expect(document.activeElement).toBe(surface(2));
        await user.keyboard('{Escape}');
        expect(document.activeElement).toBe(edit());

        await user.click(edit());
        await user.keyboard(' Ask.');
        await user.click(move());
        expect(document.activeElement).toBe(surface(2));
        await user.keyboard('{Escape}');
        expect(within(list).getByRole<HTMLTextAreaElement>('textbox').value).toBe('Why this price? Ask.');
        expect(document.activeElement).toBe(move());
    });

    it('stops changing the place of an annotation that is gone', async () => {
        const { user, annotations, show } = setup();
        const list = await openList(user);
        await user.click(within(list).getByRole('button', { name: 'Edit the annotation: Rectangle · Page 2' }));
        await user.click(within(list).getByRole('button', { name: 'Change the place: Rectangle · Page 2' }));
        expect(document.activeElement).toBe(surface(2));
        show({ ...annotations, items: items.slice(1) });
        expect(screen.queryByRole('application')).toBeNull();
    });

    it('keeps the confirmation of another deletion open when one ends', async () => {
        const deleting = Promise.withResolvers<void>();
        const others = items.map((item) => ({ ...item, canDelete: true }));
        const { user } = setup({ items: others, onDelete: vi.fn(() => deleting.promise) });
        const list = await openList(user);
        const remove = (name: string) =>
            user.click(within(list).getByRole('button', { name: `Delete the annotation: ${name}` }));
        await remove('Rectangle · Page 2');
        await user.click(screen.getByRole('button', { name: 'Confirm' }));
        await user.click(screen.getByRole('button', { name: 'Cancel' }));
        await remove('Highlight · Page 1');
        await act(async () => deleting.resolve());
        expect(screen.getByRole('button', { name: 'Confirm' })).toBeTruthy();
    });

    it('reads out where the crosshair is', async () => {
        const { user } = setup();
        await user.click(tool('Rectangle'));
        await user.keyboard('{ArrowRight}');
        expect(screen.getByText('50% from the left, 50% from the top')).toBeTruthy();
        await user.keyboard('{ArrowRight}{ArrowRight}{ArrowRight}{ArrowDown}');
        expect(screen.getByText('60% from the left, 53% from the top')).toBeTruthy();
    });

    it('takes no more input while a text is saved', async () => {
        const saving = Promise.withResolvers<void>();
        const { user } = setup({ onChange: vi.fn(() => saving.promise) });
        const field = await edit(user, await openList(user));
        await user.click(screen.getByRole('button', { name: 'Save' }));
        expect(field).toHaveProperty('readOnly', true);
        expect(screen.getByRole('radio', { name: 'Blue' }).closest('fieldset')).toHaveProperty('disabled', true);
        expect(screen.getByRole('button', { name: 'Cancel' })).toHaveProperty('disabled', true);
        fireEvent.keyDown(field, { key: 'Escape' });
        expect(field.isConnected).toBe(true);
        const elsewhere = screen.getByRole('button', { name: '4 annotations' });
        elsewhere.focus();
        await act(async () => saving.resolve());
        expect(field.isConnected).toBe(false);
        expect(document.activeElement).toBe(elsewhere);
    });

    it('shows the text that someone else saved meanwhile', async () => {
        const { user, annotations, show } = setup();
        const field = await edit(user, await openList(user));
        await user.keyboard(' Ask.');
        expect(screen.queryByRole('alert')).toBeNull();
        show({ ...annotations, items: [{ ...items[0], text: 'Agreed with Legal' }, ...items.slice(1)] });
        expect(screen.getByRole('alert').textContent).toContain('Agreed with Legal');
        expect(field).toHaveProperty('value', 'Why this price? Ask.');
    });

    it('brings an annotation into view each time it is chosen in the list', async () => {
        const { user } = setup();
        const list = await openList(user);
        const scroll = vi.mocked(Element.prototype.scrollIntoView);
        const revealed = () => scroll.mock.contexts.filter((element) => element instanceof SVGElement).length;
        await user.click(within(list).getByRole('button', { name: 'Rectangle · Page 2' }));
        expect(revealed()).toBe(1);
        await user.click(within(list).getByRole('button', { name: 'Rectangle · Page 2' }));
        expect(revealed()).toBe(2);
    });

    it('has no tool for a reader', () => {
        setup({ canAdd: false });
        expect(screen.queryByRole('button', { name: 'Highlight' })).toBeNull();
        expect(screen.getByRole('button', { name: '4 annotations' })).toBeTruthy();
    });

    const replies = [
        { id: 'r1', text: 'It is the old price', author: 'user:2' },
        { id: 'r2', text: 'Thanks', author: 'user:1', canEdit: true, canDelete: true },
    ];
    const talked = (given: Partial<PdfAnnotation> = {}) => [
        { ...items[0], canReply: true, replies, ...given },
        ...items.slice(1),
    ];
    function setupReplies(given: Partial<PdfAnnotations> = {}) {
        const callbacks = {
            onReply: vi.fn(async () => {}),
            onChangeReply: vi.fn(async () => {}),
            onDeleteReply: vi.fn(async () => {}),
            onResolve: vi.fn(async () => {}),
        };
        return { ...setup({ items: talked(), ...callbacks, ...given }), ...callbacks };
    }
    const action = (name: string) => screen.queryByRole('button', { name: `${name}: Rectangle · Page 2` });
    const press = async (user: ReturnType<typeof userEvent.setup>, name: string) => {
        const button = action(name);
        if (!button) throw new Error(`No button "${name}"`);
        await user.click(button);
        return button;
    };

    it('writes, changes and deletes a reply', async () => {
        const { user, annotations, onReply, onChangeReply, onDeleteReply } = setupReplies();
        const list = await openList(user);
        const shown = within(list).getByRole('list', { name: 'Replies: Rectangle · Page 2' });
        expect(within(shown).getAllByRole('listitem')).toHaveLength(2);
        // The one of someone else.
        expect(action('Edit the reply 1')).toBeNull();
        expect(action('Delete the reply 1')).toBeNull();

        await press(user, 'Reply');
        expect(annotations.onEditingChange).toHaveBeenLastCalledWith(true);
        // Nothing is written yet: another form takes its place.
        await press(user, 'Edit the reply 2');
        expect(within(list).getByRole<HTMLTextAreaElement>('textbox').value).toBe('Thanks');
        await user.keyboard('{Escape}');
        await press(user, 'Reply');
        expect(within(list).getByRole<HTMLTextAreaElement>('textbox').value).toBe('');
        expect(screen.queryByRole('radio')).toBeNull();
        await user.keyboard('  ');
        expect(tool('Note')).toHaveProperty('disabled', true);
        expect(action('Edit the reply 2')).toHaveProperty('disabled', true);
        expect(tool('Save')).toHaveProperty('disabled', true);
        await user.keyboard('Agreed');
        await user.click(tool('Save'));
        expect(onReply).toHaveBeenCalledExactlyOnceWith(talked()[0], 'Agreed', []);
        await waitFor(() => expect(document.activeElement).toBe(action('Reply')));
        expect(annotations.onEditingChange).toHaveBeenLastCalledWith(false);

        await press(user, 'Edit the reply 2');
        await user.keyboard(' a lot{Escape}');
        expect(onChangeReply).not.toHaveBeenCalled();
        expect(document.activeElement).toBe(action('Edit the reply 2'));
        await press(user, 'Edit the reply 2');
        await user.keyboard('!');
        await user.click(tool('Save'));
        expect(onChangeReply).toHaveBeenCalledExactlyOnceWith(talked()[0], replies[1], 'Thanks!', []);

        await press(user, 'Delete the reply 2');
        expect(screen.getByText('This reply will be deleted for everyone.')).toBeTruthy();
        await user.click(tool('Confirm'));
        await waitFor(() => expect(onDeleteReply).toHaveBeenCalledExactlyOnceWith(talked()[0], replies[1]));
        expect(annotations.onDelete).not.toHaveBeenCalled();
    });

    it('keeps a reply that was not saved, also when the annotation is resolved meanwhile', async () => {
        const { user, annotations, show } = setupReplies({
            onReply: vi.fn(async () => {
                throw new Error('It was resolved');
            }),
        });
        const list = await openList(user);
        await press(user, 'Reply');
        await user.keyboard('Wait');
        await user.click(tool('Save'));
        await screen.findByText('It was resolved');
        show({ ...annotations, items: talked({ isResolved: true }) });
        const field = screen.getByRole('textbox', { name: 'Write a reply' });
        expect(field).toHaveProperty('value', 'Wait');
        const reopen = await press(user, 'Reopen');
        show({ ...annotations, items: talked() });
        expect(document.activeElement).toBe(reopen);
        show({ ...annotations, items: talked({ isResolved: true }) });
        await user.click(tool('Cancel'));
        expect(field.isConnected).toBe(false);
        expect(action('Reopen')).toBeNull();
        expect(document.activeElement).toBe(list);
    });

    it('keeps the text of a reply that someone deletes meanwhile, and does not resolve over it', async () => {
        const { user, annotations, show, onResolve } = setupReplies();
        const list = await openList(user);
        await press(user, 'Edit the reply 2');
        await user.keyboard(' a lot');
        const field = screen.getByRole('textbox', { name: 'Write a reply' });
        const resolve = await press(user, 'Resolve');
        expect(resolve.getAttribute('aria-disabled')).toBe('true');
        expect(onResolve).not.toHaveBeenCalled();
        show({ ...annotations, items: talked({ replies: [] }) });
        expect(field).toHaveProperty('value', 'Thanks a lot');
        expect(field.isConnected).toBe(true);
        field.focus();
        await user.keyboard('{Escape}');
        expect(within(list).queryByText('Thanks')).toBeNull();
        expect(document.activeElement).toBe(list);
        expect(resolve.getAttribute('aria-disabled')).toBe('false');
    });

    it('does not save the text of a draft reply for everyone when it was published meanwhile', async () => {
        const { user, annotations, show, onChangeReply } = setupReplies({
            items: talked({ replies: [replies[0], { ...replies[1], isDraft: true }] }),
        });
        await openList(user);
        await press(user, 'Edit the reply 2');
        await user.keyboard(' a lot');
        show({ ...annotations, items: talked() });
        await press(user, 'Edit the reply 2');
        await user.click(tool('Save'));
        expect(await screen.findByText(/This draft was published meanwhile/)).toBeTruthy();
        expect(onChangeReply).not.toHaveBeenCalled();
        expect(screen.getByRole('textbox', { name: 'Write a reply' })).toHaveProperty('value', 'Thanks a lot');
        // Unless the user edits what they published.
        await user.keyboard('{Escape}');
        await press(user, 'Edit the reply 2');
        await user.keyboard('!');
        await user.click(tool('Save'));
        expect(onChangeReply).toHaveBeenCalledOnce();
    });

    it('ends the change of a reply that the user deletes', async () => {
        const { user, annotations, show } = setupReplies();
        await openList(user);
        await press(user, 'Edit the reply 2');
        await press(user, 'Delete the reply 2');
        await user.click(tool('Confirm'));
        await waitFor(() => expect(annotations.onEditingChange).toHaveBeenLastCalledWith(false));
        show({ ...annotations, items: talked({ replies: [], isResolved: true }) });
        expect(action('Reopen')).toBeNull();
    });

    it('adds drafts when the user asks for it, and publishes one', async () => {
        const onPublish = vi.fn(async () => {});
        const { user, annotations, show } = setup({ onPublish, onReply: vi.fn(), onImport: vi.fn() });
        const list = await openList(user);
        await user.click(within(list).getByRole('button', { name: 'Add as drafts' }));
        expect(within(list).getByRole('button', { name: 'Import annotations. Everyone sees them' })).toBeTruthy();
        await user.click(tool('Rectangle'));
        fireEvent.click(surface(1), { clientX: 10, clientY: 10 });
        fireEvent.click(surface(1), { clientX: 90, clientY: 90 });
        await waitFor(() => expect(annotations.onCreate).toHaveBeenCalledOnce());
        expect(annotations.onCreate).toHaveBeenCalledWith(expect.objectContaining({ isDraft: true }));

        const draft: PdfAnnotation = { ...items[0], canEdit: true, isDraft: true };
        show({ ...annotations, items: [draft] });
        expect(within(list).getByText('Draft: only you see it')).toBeTruthy();
        await user.click(within(list).getByRole('button', { name: /^Publish: / }));
        expect(onPublish).toHaveBeenCalledWith(draft);
        show({ ...annotations, items: [{ ...draft, isDraft: false, canReply: true }] });
        // The button that had the focus is gone.
        expect(document.activeElement).toBe(within(list).getByRole('button', { name: /^Edit the annotation: / }));
    });

    it('imports a file, and says what came of it', async () => {
        const onImport = vi
            .fn<NonNullable<PdfAnnotations['onImport']>>()
            .mockRejectedValueOnce(new Error('This is not an XFDF file'))
            .mockResolvedValueOnce({ added: 2, existing: 1, refused: 3 })
            .mockResolvedValueOnce({ added: 4, existing: 0, refused: 5, failure: new Error('Unavailable') });
        const { user, view } = setup({ onImport });
        const list = await openList(user);
        const input = view.container.querySelector('input[type="file"]') as HTMLInputElement;
        const choose = vi.spyOn(input, 'click');
        const button = within(list).getByRole('button', { name: 'Import annotations' });
        // How many pages the PDF has is not known yet.
        await user.click(button);
        expect(choose).not.toHaveBeenCalled();
        act(() => pdf.onRead(3));
        await user.click(button);
        expect(choose).toHaveBeenCalledOnce();

        const file = new File(['<xfdf/>'], 'notes.xfdf');
        await user.upload(input, file);
        expect(onImport).toHaveBeenCalledWith(file, 3);
        expect(await screen.findByText('The annotations were not imported')).toBeTruthy();
        expect(screen.getByText('This is not an XFDF file')).toBeTruthy();
        // The same one again.
        await user.upload(input, file);
        expect(await screen.findByText('2 annotations imported')).toBeTruthy();
        expect(screen.getByText('Already in the document: 1. Not imported: 3.')).toBeTruthy();
        await user.upload(input, file);
        expect(await screen.findByText('4 annotations imported')).toBeTruthy();
        expect(screen.getByText('Not imported: 5. Unavailable')).toBeTruthy();
    });

    it('exports what there is, and lets a reader import nothing', async () => {
        const [onExport, onImport] = [vi.fn(async () => {}), vi.fn()];
        const { user, annotations, show } = setup({ onExport, onImport, canAdd: false });
        const list = await openList(user);
        expect(within(list).queryByRole('button', { name: 'Import annotations' })).toBeNull();
        await user.click(within(list).getByRole('button', { name: 'Export annotations' }));
        expect(onExport).toHaveBeenCalledOnce();
        show({ ...annotations, items: [] });
        expect(within(list).queryByRole('button', { name: 'Export annotations' })).toBeNull();
    });

    it('shows who wrote what was imported, and who imported it', async () => {
        const importedFrom = { author: 'Zoë', createdAt: '2020-01-01T12:00:00.000Z' };
        const reply = { id: 'r', text: 'Agreed', author: 'user:1', importedFrom: {} };
        const { user } = setup({ items: [{ ...items[0], importedFrom, replies: [reply] }, ...items.slice(1)] });
        const list = await openList(user);
        const lineOf = (name: string) => within(list).getByText(name).parentElement?.textContent;
        expect(lineOf('Zoë')).toMatch(/^Zoë.*20.*Imported byuser:1$/);
        expect(lineOf('Unknown author')).toBe('Unknown authorImported byuser:1');
    });

    it('shows the background of a text box', () => {
        const shape: PdfAnnotation['shape'] = { type: 'freetext', rect: [10, 10, 90, 50] };
        const { view } = setup({ items: [{ id: 't', page: 1, shape, color: '#ffffff', fill: '#000000', text: 'A' }] });
        expect(view.container.querySelector('rect[fill="#000000"]')).toBeTruthy();
    });

    it('reads out the same message again', async () => {
        const { user } = setupReplies();
        await openList(user);
        await press(user, 'Resolve');
        const first = await screen.findByText('Annotation resolved');
        await press(user, 'Resolve');
        await waitFor(() => expect(first.isConnected).toBe(false));
        expect(screen.getByText('Annotation resolved')).toBeTruthy();
    });

    it('shows who reopened an annotation, until it is resolved again', async () => {
        const { user, annotations, show } = setupReplies();
        const list = await openList(user);
        const reopened = { reopenedBy: 'agent:a:p:1:user:7', reopenedAt: '2026-12-31T13:00:00Z' };
        show({ ...annotations, items: talked(reopened) });
        expect(within(list).getByText('Reopened').nextElementSibling?.textContent).toBe(reopened.reopenedBy);
        show({ ...annotations, items: talked({ ...reopened, isResolved: true }) });
        await user.click(screen.getByRole('button', { name: 'Show resolved (1)' }));
        expect(within(list).queryByText('Reopened')).toBeNull();
    });

    it('shows a resolved annotation only when the user asks for it', async () => {
        const { user, annotations, show, view, onResolve } = setupReplies();
        const list = await openList(user);
        const drawn = () => view.container.querySelectorAll('rect[stroke="#123456"]').length;
        await press(user, 'Resolve');
        expect(onResolve).toHaveBeenCalledExactlyOnceWith(talked()[0], true);
        show({ ...annotations, items: talked({ isResolved: true, resolvedBy: 'user:7' }) });
        expect(action('Reopen')).toBeNull();
        expect(drawn()).toBe(0);
        expect(document.activeElement).toBe(list);
        expect(screen.getByRole('button', { name: '3 annotations' })).toBeTruthy();

        const toggle = screen.getByRole('button', { name: 'Show resolved (1)', pressed: false });
        await user.click(toggle);
        expect(drawn()).toBe(1);
        expect(within(list).getByText('user:7')).toBeTruthy();
        expect(action('Reply')).toBeNull();
        await press(user, 'Reopen');
        expect(onResolve).toHaveBeenLastCalledWith(expect.objectContaining({ isResolved: true }), false);
        await user.click(toggle);
        expect(drawn()).toBe(0);
        show({ ...annotations, items: [talked({ isResolved: true })[0]] });
        expect(within(list).getByText('No open annotations')).toBeTruthy();
    });

    describe('filters', () => {
        const names = (list: HTMLElement) =>
            within(list)
                .queryAllByRole('button', { name: /^(Rectangle|Highlight) · Page/ })
                .map(({ textContent }) => textContent);
        const field = () => screen.getByRole('searchbox', { name: 'Find in the comments' });
        const people = () => screen.getByRole('button', { name: 'People' });

        it('finds annotations by the text of a comment or of a reply, on their page too', async () => {
            const replies = [{ id: 'r1', text: 'Voir l’Échéance', author: 'user:2' }];
            const { user, view } = setup({ items: [{ ...items[0], replies }, ...items.slice(1)] });
            const list = await openList(user);
            const marked = () => view.container.querySelectorAll('rect[stroke="#123456"]').length;
            await user.type(field(), 'PRICE');
            expect(names(list)).toEqual(['Rectangle · Page 2']);
            expect(within(list).getByText('1 of 4')).toBeTruthy();
            await user.clear(field());
            await user.type(field(), 'echeance');
            expect(names(list)).toEqual(['Rectangle · Page 2']);
            expect(marked()).toBe(1);
            await user.type(field(), 'x');
            expect(names(list)).toEqual([]);
            expect(marked()).toBe(0);
            await user.click(within(list).getByRole('button', { name: 'Clear filters' }));
            expect(names(list)).toHaveLength(2);
            expect(document.activeElement).toBe(field());
        });

        it('finds what some people wrote, with the text in the same comment', async () => {
            const replies = [{ id: 'r1', text: 'Agreed', author: 'user:2' }];
            const { user } = setup({ items: [{ ...items[0], replies }, ...items.slice(1)] });
            const list = await openList(user);
            await user.click(people());
            await user.click(screen.getByRole('option', { name: 'Name of user:2' }));
            await user.keyboard('{Escape}');
            expect(names(list)).toEqual(['Highlight · Page 1', 'Rectangle · Page 2']);
            await user.type(field(), 'price');
            expect(names(list)).toEqual([]);
            await user.clear(field());
            await user.type(field(), 'agreed');
            expect(names(list)).toEqual(['Rectangle · Page 2']);
        });

        it('keeps what the user works on in sight until the filter changes', async () => {
            const { user, annotations, show } = setup();
            const list = await openList(user);
            await user.type(field(), 'price');
            await edit(user, list);
            show({ ...annotations, items: [{ ...items[0], text: 'Done' }, ...items.slice(1)] });
            await user.click(within(list).getByRole('button', { name: 'Cancel' }));
            expect(names(list)).toEqual(['Rectangle · Page 2']);
            await user.type(field(), 's');
            expect(names(list)).toEqual([]);
        });

        it('says on the button of the list that the page does not show all, and keeps the filter once it is used', async () => {
            const { user, annotations, show } = setup();
            const list = await openList(user);
            await user.type(field(), 'price');
            expect(tool('Annotations: 1 of 4').textContent).toBe('1 of 4');
            show({ ...annotations, items: items.slice(0, 1) });
            await user.click(within(list).getByRole('button', { name: 'Clear filters' }));
            expect(document.activeElement).toBe(field());
            tool('1 annotation');
        });

        it('keeps what was being changed when the filter did', async () => {
            const { user, annotations, show } = setup();
            const list = await openList(user);
            await edit(user, list);
            await user.type(field(), 'nothing');
            show({ ...annotations, items: [{ ...items[0], text: 'Done' }, ...items.slice(1)] });
            await user.click(within(list).getByRole('button', { name: 'Cancel' }));
            expect(names(list)).toEqual(['Rectangle · Page 2']);
        });

        it('shows the annotation of a link that the filter leaves out', async () => {
            const { user, annotations, show } = setup();
            const list = await openList(user);
            await user.type(field(), 'price');
            show({ ...annotations, opened: { id: 'a1' } });
            expect(names(list)).toEqual(['Highlight · Page 1', 'Rectangle · Page 2']);
        });
    });

    it('says how many replies are deleted with an annotation', async () => {
        const { user, annotations, show } = setupReplies();
        await openList(user);
        await press(user, 'Delete the annotation');
        expect(screen.getByText('This annotation and its 2 replies will be deleted for everyone.')).toBeTruthy();
        // Also when it leaves the list meanwhile.
        show({ ...annotations, items: talked({ isResolved: true }) });
        expect(screen.getByText('This annotation and its 2 replies will be deleted for everyone.')).toBeTruthy();
    });

    it('has no action for replies where the user or the host cannot save them', async () => {
        const { user, annotations, show } = setupReplies({ items: talked({ canReply: false }) });
        const list = await openList(user);
        expect(within(list).getByText('Thanks')).toBeTruthy();
        for (const name of ['Reply', 'Resolve']) expect(action(name)).toBeNull();
        const { onReply: _reply, onResolve: _resolve, onChangeReply: _change, ...host } = annotations as PdfAnnotations;
        show({ ...host, items: talked() });
        for (const name of ['Reply', 'Resolve', 'Edit the reply 2']) expect(action(name)).toBeNull();
    });

    const ann = { user: 'u1', name: 'Ann Lee', email: 'ann@example.com' };
    const bob = { user: 'u2', name: 'Bob' };
    const field = () => screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Write a reply' });
    const options = () => screen.queryAllByRole('option').map(({ lastElementChild }) => lastElementChild?.textContent);

    it('mentions the person who is chosen with the keyboard, and shows the name', async () => {
        const onFindPeople = vi.fn(async (query: string) =>
            [ann, bob].filter(({ name }) => name.toLowerCase().includes(query.toLowerCase())),
        );
        const { user, annotations, onReply, show } = setupReplies({ onFindPeople });
        const list = await openList(user);
        await press(user, 'Reply');
        await user.keyboard('write to me@example.com, @');
        await waitFor(() => expect(options()).toEqual(['Ann Leeann@example.com', 'Bob']));
        expect(onFindPeople).toHaveBeenCalledExactlyOnceWith('', expect.any(AbortSignal));
        expect(document.activeElement).toBe(field());
        await user.keyboard('{ArrowDown}');
        const active = field().getAttribute('aria-activedescendant');
        expect(document.getElementById(active ?? '')?.lastElementChild?.textContent).toBe('Bob');
        await user.keyboard('ann');
        await waitFor(() => expect(options()).toEqual(['Ann Leeann@example.com']));
        await user.keyboard('{Enter}');
        expect(field().value).toBe('write to me@example.com, @Ann Lee ');
        expect(options()).toEqual([]);
        await user.keyboard('please{Enter}check');
        expect(options()).toEqual([]);
        await user.click(tool('Save'));
        const text = 'write to me@example.com, @Ann Lee please\ncheck';
        const mentions = [{ user: 'u1', name: 'Ann Lee' }];
        expect(onReply).toHaveBeenCalledExactlyOnceWith(talked()[0], text, mentions);

        show({ ...annotations, items: talked({ replies: [{ id: 'r3', text, mentions }] }) });
        expect(within(list).getByText('@Ann Lee').className).toContain('text-info');
    });

    it('closes the list with Escape before the form, and says when nobody is found', async () => {
        const onFindPeople = vi.fn(async (query: string) => (query === 'x' ? [] : [bob]));
        const { user } = setupReplies({ onFindPeople });
        await openList(user);
        await press(user, 'Reply');
        await user.keyboard('@');
        await waitFor(() => expect(options()).toEqual(['Bob']));
        await user.keyboard('{Escape}b');
        expect(options()).toEqual([]);
        expect(field().value).toBe('@b');
        // Another one at the same place.
        await user.keyboard('{Backspace}{Backspace}@');
        await waitFor(() => expect(options()).toEqual(['Bob']));
        await user.keyboard('{Escape}b');
        await user.keyboard(' @x');
        await screen.findByText('No one was found who can open this document');
        // More letters can find someone who was not among the first ones that were checked.
        await user.keyboard('y');
        await waitFor(() => expect(options()).toEqual(['Bob']));
        await user.keyboard('{Escape}');
        expect(field().value).toBe('@b @xy');
        await user.keyboard('{Escape}');
        expect(screen.queryByRole('textbox', { name: 'Write a reply' })).toBeNull();
    });

    it('keeps a person who is chosen for a name that was there before', async () => {
        const named = replies.map((reply) => ({ ...reply, text: '@Bob' }));
        const { user } = setupReplies({ onFindPeople: async () => [bob], items: talked({ replies: named }) });
        await openList(user);
        await press(user, 'Edit the reply 2');
        expect(tool('Note')).toHaveProperty('disabled', false);
        await user.keyboard('{Backspace}');
        await waitFor(() => expect(options()).toEqual(['Bob']));
        await user.keyboard('{Enter}{Backspace}');
        expect(field()).toHaveProperty('value', '@Bob');
        expect(tool('Note')).toHaveProperty('disabled', true);
    });

    it('offers the people again when the user comes back to an unfinished name', async () => {
        const { user } = setupReplies({ onFindPeople: async () => [bob] });
        await openList(user);
        await press(user, 'Reply');
        await user.keyboard('@');
        await waitFor(() => expect(options()).toEqual(['Bob']));
        await user.click(document.body);
        expect(options()).toEqual([]);
        await user.click(field());
        await waitFor(() => expect(options()).toEqual(['Bob']));
        await user.keyboard('{Enter}');
        expect(field().value).toBe('@Bob ');
        await user.click(document.body);
        await user.click(field());
        expect(options()).toEqual([]);
    });

    it('chooses a person with a click, and drops a mention whose name is removed', async () => {
        const { user, onReply } = setupReplies({ onFindPeople: async () => [ann, bob] });
        await openList(user);
        await press(user, 'Reply');
        await user.keyboard('@');
        await user.click(await screen.findByRole('option', { name: 'Bob' }));
        expect(document.activeElement).toBe(field());
        await user.keyboard('{Backspace}{Backspace}{Backspace}{Backspace}{Backspace}all');
        await user.click(tool('Save'));
        expect(onReply).toHaveBeenCalledExactlyOnceWith(talked()[0], 'all', []);
    });

    it('says that the people could not be loaded', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        const { user } = setupReplies({ onFindPeople: () => Promise.reject(new Error('Unavailable')) });
        await openList(user);
        await press(user, 'Reply');
        await user.keyboard('@a');
        await screen.findByText('The people could not be loaded');
    });

    describe('assignment', () => {
        const findPeople = () =>
            vi.fn(async (query: string) =>
                [ann, bob].filter(({ name }) => name.toLowerCase().includes(query.toLowerCase())),
            );
        const names = () => screen.queryAllByRole('option').map(({ textContent }) => textContent);
        /** As the user with the ID `me`. */
        function setupAssign(given: Partial<PdfAnnotations> = {}) {
            const session = { user: { user_id: 'me' } } as UserSession;
            const onAssign = vi.fn(async () => {});
            const wrapper = ({ children }: { children: ReactNode }) => (
                <UserSessionContext.Provider value={session}>{children}</UserSessionContext.Provider>
            );
            const all = { items: talked(), onAssign, onFindPeople: findPeople(), ...given };
            return { ...setup(all, vi.fn(), wrapper), onAssign };
        }

        it('asks the person who is found by name, and says who it is', async () => {
            const { user, annotations, onAssign, show } = setupAssign();
            const list = await openList(user);
            const button = await press(user, 'Assign');
            const search = await screen.findByRole('combobox', { name: 'Find a person' });
            await waitFor(() => expect(names()).toEqual(['Assign to me', 'ALAnn Leeann@example.com', 'BoBob']));
            await user.type(search, 'bo');
            await waitFor(() => expect(names()).toEqual(['BoBob']));
            await user.keyboard('{Enter}');
            expect(onAssign).toHaveBeenCalledExactlyOnceWith(talked()[0], 'u2');
            expect(screen.queryByRole('combobox')).toBeNull();
            expect(document.activeElement).toBe(button);
            expect(await screen.findByText('Annotation assigned')).toBeTruthy();

            show({ ...annotations, items: talked({ assignee: 'user:u2' }) });
            expect(within(list).getByText('Assigned to').nextElementSibling?.textContent).toBe('user:u2');
            await press(user, 'Assign');
            await waitFor(() =>
                expect(names()).toEqual(['Remove the assignment', 'Assign to me', 'ALAnn Leeann@example.com']),
            );
            await user.click(screen.getByRole('option', { name: 'Remove the assignment' }));
            expect(onAssign).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'a2' }), undefined);
            expect(await screen.findByText('Annotation no longer assigned')).toBeTruthy();
        });

        it('offers the user themself, but not for what they have already', async () => {
            const { user, annotations, onAssign, show } = setupAssign();
            await openList(user);
            await press(user, 'Assign');
            await user.click(await screen.findByRole('option', { name: 'Assign to me' }));
            expect(onAssign).toHaveBeenCalledExactlyOnceWith(talked()[0], 'me');
            show({ ...annotations, items: talked({ assignee: 'user:me' }) });
            await press(user, 'Assign');
            await waitFor(() => expect(names()).toHaveLength(3));
            expect(screen.queryByRole('option', { name: 'Assign to me' })).toBeNull();
        });

        it('says when nobody is found, when the people cannot be loaded, and when it is not saved', async () => {
            const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
            const onFindPeople = findPeople();
            const onAssign = vi.fn(async () => {
                throw new Error('This person cannot open the document');
            });
            const { user } = setupAssign({ onFindPeople, onAssign });
            await openList(user);
            await press(user, 'Assign');
            const search = await screen.findByRole('combobox');
            await user.type(search, 'zoe');
            expect(await screen.findByText('No one was found who can open this document')).toBeTruthy();
            onFindPeople.mockRejectedValueOnce(new Error('offline'));
            await user.type(search, 'x');
            expect(await screen.findByText('The people could not be loaded')).toBeTruthy();
            await user.clear(search);
            await user.click(await screen.findByRole('option', { name: /Bob/ }));
            expect(await screen.findByText('This person cannot open the document')).toBeTruthy();
            expect(logged).toHaveBeenCalled();
        });

        it('shows who assigned it, when it was someone else', async () => {
            const agent = 'agent:a:p:1:user:u1';
            const { user, annotations, show } = setupAssign({
                items: talked({ assignee: 'user:u2', assignedBy: 'user:u2' }),
            });
            const list = await openList(user);
            expect(within(list).getByText('Assigned to')).toBeTruthy();
            expect(within(list).queryByText('by')).toBeNull();
            show({ ...annotations, items: talked({ assignee: 'user:u2', assignedBy: agent }) });
            expect(within(list).getByText('by').nextElementSibling?.textContent).toBe(agent);
        });

        it('cannot be changed once it is resolved, nor where the user or the host cannot', async () => {
            const { user, annotations, show } = setupAssign({ items: talked({ assignee: 'user:u2' }) });
            await openList(user);
            expect(action('Assign')).toBeTruthy();
            for (const given of [
                { items: talked({ canReply: false }) },
                { onAssign: undefined },
                { onFindPeople: undefined },
            ]) {
                show({ ...annotations, ...given });
                expect(action('Assign')).toBeNull();
            }
            show({ ...annotations, items: talked({ assignee: 'user:u2', isResolved: true }) });
            await user.click(screen.getByRole('button', { name: 'Show resolved (1)' }));
            expect(screen.getByText('Assigned to')).toBeTruthy();
            expect(action('Assign')).toBeNull();
        });

        it('shows only what is assigned to the user, until they ask for the rest', async () => {
            const { user, annotations, show } = setupAssign({ items: talked({ assignee: 'user:me' }) });
            const list = await openList(user);
            const shown = () =>
                within(list)
                    .queryAllByRole('button', { name: /^(Rectangle|Highlight) · Page/ })
                    .map(({ textContent }) => textContent);
            expect(shown()).toHaveLength(2);
            await user.click(within(list).getByRole('button', { name: 'Assigned to me (1)' }));
            expect(shown()).toEqual(['Rectangle · Page 2']);
            // It is still there to take the filter away.
            show({ ...annotations, items });
            const toggle = within(list).getByRole('button', { name: 'Assigned to me (0)' });
            expect(toggle.getAttribute('aria-pressed')).toBe('true');
            await user.click(toggle);
            expect(shown()).toHaveLength(2);
            expect(screen.queryByRole('button', { name: /Assigned to me/ })).toBeNull();
            expect(document.activeElement).toBe(list);
        });
    });

    it('reports what is read, up to the last comment on the screen', async () => {
        vi.stubGlobal(
            'IntersectionObserver',
            class {
                constructor(private readonly callback: (entries: object[]) => void) {}
                observe() {
                    this.callback([{ isIntersecting: true }]);
                }
                disconnect() {}
            },
        );
        const register = vi.fn();
        const read = [
            { ...replies[0], createdAt: '2026-12-31T10:00:00Z', updatedAt: '2026-12-31T12:00:00Z' },
            { ...replies[1], createdAt: '2026-12-31T11:00:00Z' },
        ];
        const given = { items: talked({ updatedAt: '2026-12-31T09:00:00Z', replies: read }) };
        const { user, annotations, show } = setup(given, register);
        expect(register).not.toHaveBeenCalled();
        await openList(user);
        const occurrence = { type: 'annotation', id: 'a2', as_of: '2026-12-31T12:00:00.000Z' };
        expect(register).toHaveBeenCalledWith(occurrence, true);
        const assignedAt = '2026-12-31T13:00:00Z';
        show({ ...annotations, items: [{ ...items[0], assignee: 'user:u2', assignedAt }, ...items.slice(1)] });
        expect(register).toHaveBeenCalledWith({ ...occurrence, as_of: '2026-12-31T13:00:00.000Z' }, true);
    });

    it('opens the annotation of a link, also a resolved one that is loaded later', async () => {
        const opened = { id: 'a2' };
        const { annotations, onChange, show, user } = setupReplies({ items: [], opened });
        expect(screen.queryByRole('region', { name: 'Annotations' })).toBeNull();
        show({ ...annotations, items: talked({ isResolved: true }) });
        const list = screen.getByRole('region', { name: 'Annotations' });
        const item = within(list).getByRole('button', { name: 'Rectangle · Page 2' });
        expect(item.getAttribute('aria-current')).toBe('true');
        expect(onChange).toHaveBeenCalledExactlyOnceWith(2);
        // Once for each link that the user follows.
        await user.click(screen.getByRole('button', { name: '4 annotations' }));
        show({ ...annotations, items: talked({ isResolved: true }) });
        expect(screen.queryByRole('region', { name: 'Annotations' })).toBeNull();
        show({ ...annotations, items: talked({ isResolved: true }), opened: { id: 'a2' } });
        expect(screen.getByRole('region', { name: 'Annotations' })).toBeTruthy();
    });

    it('opens an annotation without a list when the host wants none', () => {
        const { onChange } = setupReplies({ opened: { id: 'a2' }, withoutList: true });
        expect(onChange).toHaveBeenCalledExactlyOnceWith(2);
        expect(screen.queryByRole('region', { name: 'Annotations' })).toBeNull();
        expect(screen.queryByRole('button', { name: '4 annotations' })).toBeNull();
    });

    it('shows the annotations and their tools when the user or a link asks for them', async () => {
        const visibility = (isShown: boolean) => ({ isShown, onChange: vi.fn() });
        const hidden = visibility(false);
        const { annotations, show, user, view } = setupReplies({ visibility: hidden });
        const drawn = () => view.container.querySelectorAll('rect[stroke="#123456"]').length;
        const isThere = () => [drawn() > 0, screen.queryByRole('button', { name: 'Rectangle' }) !== null];
        expect(isThere()).toEqual([false, false]);
        expect(screen.queryByRole('button', { name: '4 annotations' })).toBeNull();
        await user.click(screen.getByRole('button', { name: 'Show annotations: 4', pressed: false }));
        expect(hidden.onChange).toHaveBeenCalledExactlyOnceWith(true);

        const shown = visibility(true);
        show({ ...annotations, visibility: shown });
        expect(isThere()).toEqual([true, true]);
        // The list opens with them, and the user can close it.
        expect(screen.getByRole('region', { name: 'Annotations' })).toBeTruthy();
        await user.click(screen.getByRole('button', { name: '4 annotations' }));
        expect(screen.queryByRole('region', { name: 'Annotations' })).toBeNull();
        await user.click(tool('Rectangle'));
        await user.click(screen.getByRole('button', { name: 'Show annotations', pressed: true }));
        expect(shown.onChange).toHaveBeenCalledExactlyOnceWith(false);
        show({ ...annotations, visibility: hidden });
        expect(screen.queryByRole('application')).toBeNull();
        expect(screen.queryByRole('region', { name: 'Annotations' })).toBeNull();
        expect(annotations.onEditingChange).toHaveBeenLastCalledWith(false);

        show({ ...annotations, visibility: hidden, opened: { id: 'a2' } });
        expect(hidden.onChange).toHaveBeenCalledTimes(2);
        show({ ...annotations, visibility: shown, opened: { id: 'a2' } });
        const list = screen.getByRole('region', { name: 'Annotations' });
        expect(within(list).getByRole('button', { name: 'Rectangle · Page 2' }).getAttribute('aria-current')).toBe(
            'true',
        );
    });

    it('tells the host once the user sees redaction marks', () => {
        const onMarksShown = vi.fn();
        const redactions = { canAdd: true, onMarksShown };
        const visibility = (isShown: boolean) => ({ isShown, onChange: vi.fn() });
        const { annotations, show } = setupReplies({ redactions, visibility: visibility(true) });
        expect(onMarksShown).not.toHaveBeenCalled();
        const mark: PdfAnnotation = {
            id: 'r1',
            page: 1,
            shape: { type: 'redact-area', rect: [0, 0, 9, 9] },
            redaction: { status: 'proposed' },
        };
        const items = [...annotations.items, mark];
        show({ ...annotations, items, visibility: visibility(false) });
        expect(onMarksShown).not.toHaveBeenCalled();
        show({ ...annotations, items, visibility: visibility(true) });
        show({ ...annotations, items: [...items], visibility: visibility(true) });
        expect(onMarksShown).toHaveBeenCalledOnce();
    });

    it('tells what an annotation says while the mouse rests on it', async () => {
        const replies = [{ id: 'r1', text: 'Agreed' }];
        const beside: PdfAnnotation = {
            ...items[0],
            id: 'b2',
            text: 'Beside',
            shape: { type: 'square', rect: [240, 100, 280, 200] },
        };
        const { user } = setup({ items: [{ ...items[0], replies }, ...items.slice(1), beside] });
        const page = screen.getByTestId('page-2');
        const move = (x: number, y: number, init = {}) =>
            fireEvent.pointerMove(page, { pointerType: 'mouse', buttons: 0, clientX: x, clientY: y, ...init });
        const card = () => screen.queryByRole('tooltip');
        const wait = (ms: number) => act(() => new Promise((resolve) => setTimeout(resolve, ms)));

        // Neither a finger nor a pressed mouse, nor a place without an annotation.
        move(150, 250, { pointerType: 'touch' });
        move(150, 250, { buttons: 1 });
        move(10, 10);
        await wait(350);
        expect(card()).toBeNull();

        move(150, 250);
        expect(card()).toBeNull();
        const shown = await screen.findByRole('tooltip');
        for (const text of ['Rectangle · Page 2', 'Name of user:1', 'Why this price?', '1 reply'])
            expect(shown.textContent).toContain(text);
        expect(shown.contains(document.activeElement)).toBe(false);

        // The pointer can go to the card, however slowly, and the card closes once it left both.
        shown.getBoundingClientRect = () => new DOMRect(100, 200, 100, 30);
        move(150, 240);
        await wait(250);
        fireEvent.pointerMove(shown, { pointerType: 'mouse', clientX: 150, clientY: 210 });
        await wait(250);
        expect(card()).not.toBeNull();
        // Another one that the pointer only crossed does not open.
        move(260, 250);
        move(150, 250);
        await wait(350);
        expect(card()?.textContent).toContain('Why this price?');
        // One that it rests on does, also beside the way to the card.
        shown.getBoundingClientRect = () => new DOMRect(100, 200, 180, 30);
        move(260, 245);
        await waitFor(() => expect(card()?.textContent).toContain('Beside'));
        // Escape also stops the next one from opening.
        move(150, 250);
        await user.keyboard('{Escape}');
        await wait(350);
        expect(card()).toBeNull();
        move(10, 10);
        move(150, 250);
        await screen.findByRole('tooltip');
        fireEvent.pointerMove(document.body, { pointerType: 'mouse', clientX: 10, clientY: 10 });
        await waitFor(() => expect(card()).toBeNull());
        move(10, 10);
        // It does not stay where its page was.
        move(150, 250);
        await screen.findByRole('tooltip');
        fireEvent.scroll(screen.getByRole('button', { name: 'Zoom in' }));
        expect(card()).not.toBeNull();
        fireEvent.scroll(document);
        expect(card()).toBeNull();
        move(10, 10);

        // Once per visit: Escape closes it until the pointer comes back.
        move(150, 250);
        await screen.findByRole('tooltip');
        await user.keyboard('{Escape}');
        expect(card()).toBeNull();
        move(151, 251);
        await wait(350);
        expect(card()).toBeNull();
        move(10, 10);
        move(150, 250);
        // Gone before it opens, also after Escape closed the last one
        move(10, 10);
        await wait(350);
        expect(card()).toBeNull();

        // The list, which opens with a click, has the same.
        fireEvent.pointerDown(page, { pointerType: 'mouse', clientX: 150, clientY: 250 });
        fireEvent.click(page, { clientX: 150, clientY: 250, detail: 1 });
        await screen.findByRole('region', { name: 'Annotations' });
        move(10, 10);
        move(150, 250);
        await wait(350);
        expect(card()).toBeNull();
    });

    it('keeps what is being written when Escape closes the card of another annotation', async () => {
        const { user } = setup();
        const page = screen.getByTestId('page-2');
        await openList(user);
        await user.click(screen.getByRole('button', { name: 'Edit the annotation: Annotation · Page 1' }));
        const field = await screen.findByRole('textbox', { name: 'Add a comment' });
        await user.type(field, 'Half a');
        fireEvent.pointerMove(page, { pointerType: 'mouse', buttons: 0, clientX: 150, clientY: 250 });
        const card = await screen.findByRole('tooltip');
        // A press on the card leaves the focus in the field.
        expect(fireEvent.mouseDown(card)).toBe(false);
        await user.keyboard('{Escape}');
        expect(screen.queryByRole('tooltip')).toBeNull();
        expect((field as HTMLTextAreaElement).value).toBe('Half a');
        expect(field.isConnected).toBe(true);
        await user.keyboard('{Escape}');
        expect(field.isConnected).toBe(false);
    });

    it('draws its header in the row that the host gives, from where Escape stops a tool too', async () => {
        const row = document.createElement('div');
        document.body.append(row);
        try {
            const { user, view } = setup({}, undefined, undefined, row);
            expect(within(view.container).queryByRole('button', { name: 'Zoom in' })).toBeNull();
            await user.click(tool('Rectangle'));
            within(row).getByRole('button', { name: 'Zoom in' }).focus();
            await user.keyboard('{Escape}');
            expect(screen.queryByRole('application')).toBeNull();
        } finally {
            row.remove();
        }
    });

    describe('redaction marks', () => {
        const place = { page: 1, author: 'user:1', canEdit: true, canDelete: true };
        const marks: PdfAnnotation[] = [
            {
                ...place,
                id: 'm1',
                shape: { type: 'redact-area', rect: [100, 200, 200, 300] },
                reason: 'personal-data',
                text: 'A home address',
                redaction: { status: 'proposed', canDecide: true },
            },
            {
                ...place,
                id: 'm2',
                shape: { type: 'redact-text', quads: [[10, 390, 60, 390, 60, 370, 10, 370]] },
                canEdit: false,
                canDelete: false,
                redaction: { status: 'accepted', decidedBy: 'user:2', canDecide: true },
            },
        ];
        function setupMarks(given: Partial<PdfAnnotations> = {}) {
            const onDecide = vi.fn(async () => {});
            const redactions = { canAdd: true, onDecide, maxReasonLength: 100, reasons: ['personal-data', 'secret'] };
            const all = setup({ items: [...items, ...marks], redactions, ...given });
            return { ...all, onDecide };
        }
        const marksList = () => screen.getByRole('region', { name: 'Redaction' });
        const openMarks = async (user: ReturnType<typeof userEvent.setup>) => {
            await user.click(tool('6 annotations'));
            await user.click(tool('Redaction'));
            return marksList();
        };

        it('marks an area with the reason of the list, which says that nothing is removed', async () => {
            const { user, annotations } = setupMarks({ onPublish: async () => {} });
            await user.click(tool('Mark an area to redact'));
            within(marksList()).getByText('These marks remove nothing.');
            await user.type(screen.getByRole('textbox', { name: 'Reason for new marks' }), 'trade');
            fireEvent.click(surface(1), { clientX: 50, clientY: 60 });
            fireEvent.click(surface(1), { clientX: 100, clientY: 100 });
            await waitFor(() =>
                expect(annotations.onCreate).toHaveBeenCalledExactlyOnceWith({
                    page: 1,
                    shape: { type: 'redact-area', rect: [50, 300, 100, 340] },
                    reason: 'trade',
                }),
            );
            // For the next one.
            expect(tool('Mark an area to redact').getAttribute('aria-pressed')).toBe('true');
        });

        it('marks all of the page on the screen, with one of the reasons', async () => {
            const { user, annotations } = setupMarks();
            expect(screen.queryByRole('button', { name: 'Mark all of page 1' })).toBeNull();
            await user.click(tool('Mark an area to redact'));
            await user.click(tool('Use the reason secret'));
            await user.click(tool('Mark all of page 1'));
            expect(annotations.onCreate).toHaveBeenCalledExactlyOnceWith({
                page: 1,
                shape: { type: 'redact-area', rect: [0, 0, 300, 400] },
                reason: 'secret',
            });
        });

        it('gives a mark the reason of the open search form, and none that is not displayed', async () => {
            const { user, annotations } = setupMarks({
                redactions: { canAdd: true, searches: { patterns: ['email'], onStart: vi.fn(async () => {}) } },
            });
            // Text that is selected before the tool is chosen is marked at once.
            const markText = () => {
                const range = document.createRange();
                range.selectNodeContents(line);
                document.getSelection()?.removeAllRanges();
                document.getSelection()?.addRange(range);
                fireEvent.click(tool('Mark text to redact'));
            };
            const line = screen.getByTestId('page-1').appendChild(document.createElement('span'));
            line.textContent = 'Ada';
            Range.prototype.getClientRects = () => [new DOMRect(10, 10, 50, 20)] as unknown as DOMRectList;
            onTestFinished(() => void Reflect.deleteProperty(Range.prototype, 'getClientRects'));
            const list = within(await openMarks(user));
            const open = list.getByRole('button', { name: 'Find what to redact' });
            await user.click(open);
            await user.type(list.getByRole('textbox', { name: 'Reason for new marks' }), 'secret');
            markText();
            expect(annotations.onCreate).toHaveBeenLastCalledWith(expect.objectContaining({ reason: 'secret' }));
            await user.click(open);
            markText();
            expect(annotations.onCreate).toHaveBeenCalledTimes(2);
            expect(annotations.onCreate).toHaveBeenLastCalledWith(expect.objectContaining({ reason: undefined }));
        });

        it('shows no empty list of annotations where only marks are possible', async () => {
            const { user, annotations, show } = setupMarks({ items: marks, canAdd: false });
            await user.click(tool('2 annotations'));
            expect(marksList()).toBeTruthy();
            expect(screen.queryByRole('button', { name: 'Annotations', pressed: false })).toBeNull();
            // Someone else wrote one meanwhile: the list that the user works in stays.
            show({ ...annotations, items: [...items, ...marks] });
            expect(screen.getByRole('button', { name: 'Redaction', pressed: true })).toBeTruthy();
        });

        it('shows the annotations once they are loaded to someone who can add one', async () => {
            const { user, annotations, show } = setupMarks({ items: marks, canAdd: false });
            await user.click(tool('2 annotations'));
            show({ ...annotations, canAdd: true, items: [...items, ...marks] });
            expect(screen.getByRole('button', { name: 'Annotations', pressed: true })).toBeTruthy();
        });

        it('accepts at once the marks that must go, and leaves those to weigh', async () => {
            const found = (id: string, level: 'must' | 'judgement', status: 'proposed' | 'rejected' = 'proposed') => ({
                ...marks[0],
                id,
                redaction: { status, canDecide: true, foundBy: { term: id, level } },
            });
            const first = found('f1', 'must');
            const second = found('f2', 'must');
            const { user, onDecide } = setupMarks({
                items: [...items, marks[0], first, found('f3', 'judgement'), found('f4', 'must', 'rejected'), second],
            });
            await user.click(tool('9 annotations'));
            await user.click(tool('Redaction'));
            await user.click(within(marksList()).getByRole('button', { name: 'Accept all that must go (2)' }));
            expect(onDecide).toHaveBeenCalledExactlyOnceWith([first, second], 'accepted');
        });

        it('finds marks by what they have and by who added them, and accepts only what is found', async () => {
            const found = (id: string, term: string): PdfAnnotation => ({
                ...marks[0],
                id,
                reason: undefined,
                text: undefined,
                redaction: { status: 'proposed', canDecide: true, foundBy: { term, level: 'must', group: id } },
            });
            const { user, view, onDecide } = setupMarks({ items: [...marks, found('f1', 'Zoé'), found('f2', 'Ann')] });
            await user.click(tool('4 annotations'));
            await user.click(tool('Redaction'));
            const list = marksList();
            const drawn = () => view.container.querySelectorAll('svg rect').length;
            const all = drawn();
            const items = () => within(list).queryAllByRole('button', { name: /^(Area|Text) to redact · Page/ }).length;
            await user.click(screen.getByRole('button', { name: 'People' }));
            await user.click(screen.getByRole('option', { name: 'Found by AI' }));
            await user.keyboard('{Escape}');
            expect(items()).toBe(2);
            const field = screen.getByRole('searchbox', { name: 'Find a reason or a word' });
            await user.type(field, 'zoe');
            expect(items()).toBe(1);
            // They stay on their page: what is to be removed must not look as if it were kept.
            expect(drawn()).toBe(all);
            await user.click(within(list).getByRole('button', { name: 'Accept all that must go (1)' }));
            expect(onDecide).toHaveBeenCalledExactlyOnceWith([expect.objectContaining({ id: 'f1' })], 'accepted');
        });

        it('keeps a mark that is added in sight, and accepts none that the status leaves out', async () => {
            const must: PdfAnnotation = {
                ...marks[0],
                id: 'f1',
                reason: undefined,
                redaction: { status: 'proposed', canDecide: true, foundBy: { term: 'Zoe', level: 'must' } },
            };
            const given = [...items, ...marks, must];
            const { user, annotations, show } = setupMarks({ items: given, onCreate: vi.fn(async () => 'new') });
            await user.click(tool('7 annotations'));
            await user.click(tool('Redaction'));
            const list = marksList();
            const names = () => within(list).queryAllByRole('button', { name: /^(Area|Text) to redact · Page/ });
            await user.type(screen.getByRole('searchbox', { name: 'Find a reason or a word' }), 'zoe');
            await user.click(tool('Mark an area to redact'));
            await user.click(tool('Mark all of page 1'));
            show({ ...annotations, items: [...given, { ...marks[0], id: 'new', reason: 'secret', text: undefined }] });
            expect(names()).toHaveLength(2);
            await user.type(screen.getByRole('searchbox', { name: 'Find a reason or a word' }), '{Backspace}');
            expect(names()).toHaveLength(1);
            await user.click(within(list).getByRole('button', { name: 'Clear filters' }));
            await user.click(within(list).getByRole('button', { name: /^Accepted/ }));
            expect(within(list).queryByRole('button', { name: /^Accept all that must go/ })).toBeNull();
        });

        it('tells how many pages are left to open, goes to the next one, and gives the log', async () => {
            const { user, annotations, onChange, show } = setupMarks();
            const onDownloadLog = vi.fn(async () => {});
            const redactions = { canAdd: true, pagesSeen: [1], onDownloadLog };
            show({ ...annotations, redactions });
            const list = await openMarks(user);
            act(() => pdf.onRead(2));
            within(list).getByText('Pages you have not opened: 1');
            await user.click(within(list).getByRole('button', { name: 'Pages you have not opened: 1' }));
            await screen.findByText(/^A page counts after about a second/);
            await user.keyboard('{Escape}');
            await user.click(within(list).getByRole('button', { name: 'Go to the next one' }));
            expect(onChange).toHaveBeenLastCalledWith(2);
            await user.click(within(list).getByRole('button', { name: 'More actions' }));
            await user.click(await screen.findByRole('menuitem', { name: 'Download the redaction log' }));
            expect(onDownloadLog).toHaveBeenCalledOnce();
            show({ ...annotations, redactions: { ...redactions, pagesSeen: [1, 2] } });
            within(list).getByText('You have opened every page.');
        });

        it('offers no new mark while one gets another place', async () => {
            const { user } = setupMarks();
            const list = await openMarks(user);
            await user.click(
                within(list).getByRole('button', { name: 'Edit the redaction mark: Area to redact · Page 1' }),
            );
            await user.click(within(list).getByRole('button', { name: /^Change the place/ }));
            expect(screen.queryByRole('button', { name: 'Mark all of page 1' })).toBeNull();
            surface(1);
        });

        it('shows the form of a new note, whichever list is open', async () => {
            const { user } = setupMarks();
            await openMarks(user);
            await user.click(tool('Note'));
            fireEvent.click(surface(1), { clientX: 50, clientY: 60 });
            const list = screen.getByRole('region', { name: 'Annotations' });
            expect(within(list).getByRole('textbox')).toBe(document.activeElement);
        });

        it('keeps the focus on a reason that is chosen, and on a mark that is rejected', async () => {
            const { user, annotations, show } = setupMarks();
            const list = await openMarks(user);
            await user.click(tool('Mark an area to redact'));
            const reason = tool('Use the reason secret');
            await user.click(reason);
            expect(document.activeElement).toBe(reason);
            expect(reason.getAttribute('aria-pressed')).toBe('true');

            const rejected = { ...marks[0], redaction: { status: 'rejected' as const, canDecide: true } };
            const onDecide = async () => act(() => show({ ...annotations, items: [...items, rejected, marks[1]] }));
            show({ ...annotations, redactions: { canAdd: true, onDecide } });
            await user.click(within(list).getByRole('button', { name: 'Reject: Area to redact · Page 1' }));
            const takeBack = await within(list).findByRole('button', {
                name: 'Take the decision back: Area to redact · Page 1',
            });
            await waitFor(() => expect(document.activeElement).toBe(takeBack));
        });

        it('does not replace what someone else changed in the field that the user left alone', async () => {
            const { user, annotations, show } = setupMarks();
            const list = await openMarks(user);
            await user.click(
                within(list).getByRole('button', { name: 'Edit the redaction mark: Area to redact · Page 1' }),
            );
            await user.type(within(list).getByRole('textbox', { name: 'Justification' }), ' in full');
            const changed = { ...marks[0], reason: 'secret' };
            show({ ...annotations, items: [...items, changed, marks[1]] });
            expect(within(list).queryByRole('alert')).toBeNull();
            await user.click(screen.getByRole('button', { name: 'Save' }));
            expect(annotations.onChange).toHaveBeenCalledExactlyOnceWith(changed, {
                text: 'A home address in full',
                reason: 'secret',
            });
        });

        it('shows the reason that someone else saved, before it is replaced', async () => {
            const { user, annotations, show } = setupMarks();
            const list = await openMarks(user);
            await user.click(
                within(list).getByRole('button', { name: 'Edit the redaction mark: Area to redact · Page 1' }),
            );
            await user.type(within(list).getByRole('textbox', { name: 'Reason' }), '!');
            show({ ...annotations, items: [...items, { ...marks[0], reason: 'court order' }, marks[1]] });
            within(within(list).getByRole('alert')).getByText('court order');
        });

        it('keeps what is written on a mark that someone deletes, until the form is closed', async () => {
            const { user, annotations, show } = setupMarks();
            const list = await openMarks(user);
            const edit = { name: 'Edit the redaction mark: Area to redact · Page 1' };
            await user.click(within(list).getByRole('button', edit));
            const field = within(list).getByRole<HTMLTextAreaElement>('textbox', { name: 'Justification' });
            await user.type(field, ' in full');
            show({ ...annotations, items: [...items, marks[1]] });
            expect(field.isConnected && field.value).toBe('A home address in full');
            await user.click(screen.getByRole('button', { name: 'Cancel' }));
            expect(within(list).getAllByRole('listitem')).toHaveLength(1);
        });

        it('keeps the form of a deleted mark while its text is written again, then gives the focus to the list', async () => {
            const { user, annotations, show } = setupMarks();
            const first = { ...marks[0], text: undefined };
            show({ ...annotations, items: [first, marks[1]] });
            await user.click(tool('2 annotations'));
            await user.click(tool('Redaction'));
            await user.click(tool('Mark an area to redact'));
            const list = marksList();
            const edit = { name: 'Edit the redaction mark: Area to redact · Page 1' };
            await user.click(within(list).getByRole('button', edit));
            const field = within(list).getByRole<HTMLTextAreaElement>('textbox', { name: 'Justification' });
            await user.type(field, 'A');
            show({ ...annotations, items: [marks[1]] });
            await user.clear(field);
            expect(field.isConnected).toBe(true);
            await user.type(field, 'B');
            await user.click(screen.getByRole('button', { name: 'Cancel' }));
            expect(within(list).getAllByRole('listitem')).toHaveLength(1);
            await waitFor(() => expect(document.activeElement).toBe(list));
        });

        it('keeps the form of a deleted mark when someone had saved the reason that the user goes back to', async () => {
            const { user, annotations, show } = setupMarks();
            const list = await openMarks(user);
            await user.click(
                within(list).getByRole('button', { name: 'Edit the redaction mark: Area to redact · Page 1' }),
            );
            show({ ...annotations, items: [...items, { ...marks[0], reason: 'secret' }, marks[1]] });
            await user.click(within(list).getByRole('button', { name: 'Use the reason personal-data' }));
            show({ ...annotations, items: [...items, marks[1]] });
            expect(within(list).getByRole<HTMLInputElement>('textbox', { name: 'Reason' }).value).toBe('personal-data');
        });

        it('compares what is written with what is saved now', async () => {
            const { user, annotations, show } = setupMarks();
            const list = await openMarks(user);
            await user.click(
                within(list).getByRole('button', { name: 'Edit the redaction mark: Area to redact · Page 1' }),
            );
            const changed = { ...marks[0], reason: 'secret' };
            show({ ...annotations, items: [...items, changed, marks[1]] });
            // Back to the one that the form opened with: this is a change, and replaces nothing that was not seen.
            await user.click(within(list).getByRole('button', { name: 'Use the reason personal-data' }));
            expect(within(list).queryByRole('alert')).toBeNull();
            await user.click(within(list).getByRole('button', { name: /^Change the place/ }));
            expect(within(list).getByRole<HTMLInputElement>('textbox', { name: 'Reason' }).value).toBe('personal-data');
        });

        it('gives the focus to the list when a filter leaves out the mark that is decided, also with a tool on', async () => {
            const { user, annotations, show } = setupMarks();
            const second = { ...marks[0], id: 'm3', page: 2 };
            const rejected = { ...marks[0], redaction: { status: 'rejected' as const, canDecide: true } };
            const onDecide = async () => {
                // As an answer of the server, later.
                await new Promise((resolve) => setTimeout(resolve));
                act(() => show({ ...annotations, items: [rejected, second, marks[1]] }));
            };
            const redactions = { canAdd: true, onDecide };
            show({ ...annotations, items: [marks[0], second, marks[1]], redactions });
            await user.click(tool('Mark an area to redact'));
            const list = marksList();
            await user.click(within(list).getByRole('button', { name: 'To decide (2)' }));
            await user.click(within(list).getByRole('button', { name: 'Reject: Area to redact · Page 1' }));
            await waitFor(() => expect(within(list).getAllByRole('listitem')).toHaveLength(1));
            await waitFor(() => expect(document.activeElement).toBe(list));
        });

        it('marks a page once for a double click', async () => {
            const { user, annotations } = setupMarks();
            await user.click(tool('Mark an area to redact'));
            await user.dblClick(tool('Mark all of page 1'));
            expect(annotations.onCreate).toHaveBeenCalledOnce();
        });

        it('sends the mark that the user started to resize, and not one that came meanwhile', async () => {
            const { user, annotations, show, view } = setupMarks();
            await openMarks(user);
            fireEvent.click(tool('Area to redact · Page 1'));
            const handle = view.container.querySelector('[data-drag="resize"]');
            if (!handle) throw new Error('It has no handle');
            fireEvent.pointerDown(handle, { button: 0, pointerId: 1, clientX: 100, clientY: 100 });
            fireEvent.pointerMove(handle, { pointerId: 1, clientX: 80, clientY: 80 });
            show({ ...annotations, items: [...items, { ...marks[0] }, marks[1]] });
            fireEvent.pointerUp(handle, { pointerId: 1, clientX: 80, clientY: 80 });
            expect(vi.mocked(annotations.onChange).mock.calls[0][0]).toBe(marks[0]);
        });

        const searchDone: PdfRedactionSearch = {
            id: 's1',
            status: 'done',
            pagesRead: 3,
            pageCount: 3,
            added: 2,
            alreadyMarked: 1,
            pagesToCheck: [
                { page: 2, why: 'no_text' },
                { page: 3, why: 'uncertain_text' },
            ],
        };
        const withSearches = (searches: Partial<PdfRedactionSearches>): Partial<PdfAnnotations> => ({
            redactions: { canAdd: true, searches: { patterns: ['email', 'iban'], ...searches } },
        });

        it('starts a search for words and patterns, with the reason of new marks', async () => {
            const onStart = vi.fn(async () => {});
            const { user } = setupMarks(withSearches({ onStart, maxTerms: 2, maxTermLength: 20 }));
            const list = within(await openMarks(user));
            const open = list.getByRole('button', { name: 'Find what to redact' });
            await user.click(open);
            await user.type(list.getByRole('textbox', { name: 'Reason for new marks' }), 'secret');
            const search = list.getByRole('button', { name: 'Search' });
            // There is nothing to look for yet.
            await user.click(search);
            expect(onStart).not.toHaveBeenCalled();
            const terms = list.getByRole('textbox', { name: 'Words or names to find, one per line' });
            await user.type(terms, ' Jane Doe {Enter}{Enter}Jane Doe{Enter}Acme{Enter}Third');
            list.getByText('At most 2 lines of 20 characters');
            await user.click(search);
            expect(onStart).not.toHaveBeenCalled();
            await user.type(terms, '{Backspace>6/}');
            await user.click(list.getByRole('checkbox', { name: 'IBANs' }));
            await user.click(search);
            expect(onStart).toHaveBeenCalledExactlyOnceWith({
                terms: ['Jane Doe', 'Acme'],
                patterns: ['iban'],
                reason: 'secret',
            });
            await waitFor(() => expect(document.activeElement).toBe(open));
            expect(list.queryByRole('checkbox')).toBeNull();
        });

        it('tells a model what to find, where the host allows it', async () => {
            const onStart = vi.fn(async () => {});
            const { user } = setupMarks(withSearches({ onStart, maxInstructionLength: 10 }));
            const list = within(await openMarks(user));
            await user.click(list.getByRole('button', { name: 'Find what to redact' }));
            const instruction = list.getByRole('textbox', { name: 'Describe what else to find' });
            await user.type(instruction, '  ');
            await user.click(list.getByRole('button', { name: 'Search' }));
            expect(onStart).not.toHaveBeenCalled();
            await user.type(instruction, 'Names and more');
            await user.click(list.getByRole('button', { name: 'Search' }));
            expect(onStart).toHaveBeenCalledExactlyOnceWith(
                expect.objectContaining({ terms: [], patterns: [], instruction: 'Names an' }),
            );
        });

        it('follows a policy of the host, and opens where they are changed', async () => {
            const onStart = vi.fn(async () => {});
            const onManagePolicies = vi.fn();
            const policies = [
                { id: 'p1', name: 'Personal data' },
                { id: 'p2', name: 'Legal privilege' },
            ];
            const given = { onStart, onManagePolicies, policies };
            const { user, annotations, show } = setupMarks(withSearches(given));
            const list = within(await openMarks(user));
            await user.click(list.getByRole('button', { name: 'More actions' }));
            await user.click(await screen.findByRole('menuitem', { name: 'Manage policies' }));
            expect(onManagePolicies).toHaveBeenCalledOnce();
            await user.click(list.getByRole('button', { name: 'Find what to redact' }));

            const choose = async (name: string) => {
                await user.click(list.getByRole('button', { name: 'Policy' }));
                await user.click(await screen.findByRole('option', { name }));
            };
            // Escape closes the list of the policies, and not the form.
            await user.click(list.getByRole('button', { name: 'Policy' }));
            await screen.findByRole('option', { name: 'Personal data' });
            await user.keyboard('{Escape}');
            await waitFor(() => expect(screen.queryByRole('option')).toBeNull());
            await choose('Legal privilege');
            // It is gone: the user has to know before anything is searched without it.
            show({ ...annotations, ...withSearches({ ...given, policies: [] }) });
            await user.type(list.getByRole('textbox', { name: /^Words/ }), 'Jane');
            await user.click(list.getByRole('button', { name: 'Search' }));
            expect(onStart).not.toHaveBeenCalled();
            list.getByText(/^This policy was changed or deleted/);
            show({ ...annotations, ...withSearches({ ...given, policies: policies.slice(0, 1) }) });
            await choose('Personal data');
            await user.click(list.getByRole('button', { name: 'Search' }));
            expect(onStart).toHaveBeenCalledExactlyOnceWith(
                expect.objectContaining({ terms: ['Jane'], patterns: [], policy: 'p1' }),
            );
            show({ ...annotations, ...withSearches({ latest: { ...searchDone, policy: 'Personal data' } }) });
            list.getByText('Policy: Personal data');
        });

        it('says that a search is incomplete, and when it looks for the names again', async () => {
            const pagesToCheck = [{ page: 2, why: 'not_judged' as const }];
            const latest: PdfRedactionSearch = { ...searchDone, status: 'running', pagesRechecked: 1, pagesToCheck };
            const { user, annotations, show } = setupMarks(withSearches({ latest }));
            const list = within(await openMarks(user));
            expect(list.getAllByRole('status')[0].textContent).toBe('Looking for the names found…');
            list.getByText('1 of 3 pages read');
            show({ ...annotations, ...withSearches({ latest: { ...latest, status: 'done' } }) });
            expect(list.getAllByRole('status')[0].textContent).toBe('The search has ended, but it is incomplete');
            within(list.getByRole('group', { name: 'Pages that the AI did not judge' })).getByText('Page 2');
        });

        it('keeps what was written when a search does not start', async () => {
            const onStart = vi.fn(async () => {
                throw new Error('Another one is running');
            });
            const { user } = setupMarks(withSearches({ onStart }));
            const list = within(await openMarks(user));
            await user.click(list.getByRole('button', { name: 'Find what to redact' }));
            const terms = list.getByRole('textbox', { name: 'Words or names to find, one per line' });
            await user.type(terms, 'Acme');
            await user.click(list.getByRole('button', { name: 'Search' }));
            await screen.findByText('Another one is running');
            expect((terms as HTMLTextAreaElement).value).toBe('Acme');
        });

        it('shows how far a search is, and stops it', async () => {
            const onStop = vi.fn(async () => {});
            const latest: PdfRedactionSearch = { ...searchDone, status: 'running', pagesRead: 1, canStop: true };
            const { user, annotations, show } = setupMarks(withSearches({ onStop, onStart: async () => {} }));
            const list = within(await openMarks(user));
            // What is read aloud is a change of this text.
            const status = list.getAllByRole('status')[0];
            expect(status.textContent).toBe('');
            show({ ...annotations, ...withSearches({ latest, onStop }) });
            expect(list.getAllByRole('status')[0]).toBe(status);
            expect(status.textContent).toBe('Searching…');
            list.getByText('1 of 3 pages read');
            await user.click(list.getByRole('button', { name: 'Stop the search' }));
            expect(onStop).toHaveBeenCalledExactlyOnceWith(latest);
            // The button had the focus.
            show({ ...annotations, ...withSearches({ latest: { ...latest, status: 'cancelled' }, onStop }) });
            expect(document.activeElement).toBe(status);
        });

        it('leaves the focus where it is when a search ends', async () => {
            const latest: PdfRedactionSearch = { ...searchDone, status: 'running', canStop: true };
            const onStop = async () => {};
            const { user, annotations, show } = setupMarks(withSearches({ latest, onStop }));
            await openMarks(user);
            const before = document.activeElement;
            show({ ...annotations, ...withSearches({ latest: searchDone, onStop }) });
            expect(document.activeElement).toBe(before);
        });

        it('says how a search ended, and which pages someone must look at', async () => {
            const { user, annotations, show } = setupMarks(withSearches({ latest: searchDone }));
            const list = within(await openMarks(user));
            expect(list.getAllByRole('status')[0].textContent).toBe('The search has ended');
            list.getByText('New marks: 2 · Already marked: 1');
            list.getByText('A search can miss some. Read the document too.');
            const group = (name: string) => within(list.getByRole('group', { name }));
            group('Pages without text').getByRole('button', { name: 'Page 2' });
            group('Pages whose text is uncertain').getByRole('button', { name: 'Page 3' });

            const failed = { ...searchDone, status: 'failed' as const, failure: 'too_many' as const };
            show({ ...annotations, ...withSearches({ latest: { ...failed, isOnEarlierFile: true } }) });
            expect(list.getAllByRole('status')[0].textContent).toBe(
                'The search stopped: it found too much. Look for less.',
            );
            expect(list.queryByRole('group', { name: 'Pages without text' })).toBeNull();
            list.getByText('This search read an earlier file');
        });

        describe('with an agent', () => {
            const found = (id: string, term: string, status: PdfRedactionStatus = 'proposed'): PdfAnnotation => ({
                ...place,
                id,
                shape: { type: 'redact-area', rect: [0, 0, 10, 10] },
                redaction: { status, canDecide: true, foundBy: { term } },
            });
            const renderAssistant = vi.fn(({ page, selected, request }: PdfRedactionAssistantView) => (
                <p>{`Page ${page}, mark ${selected?.id ?? 'none'}, request ${request?.text ?? 'none'}`}</p>
            ));
            const openWith = async (marks: PdfAnnotation[]) => {
                const onDecide = vi.fn(async () => {});
                const redactions = { canAdd: true, onDecide, renderAssistant };
                const all = setupMarks({ items: marks, redactions });
                await all.user.click(tool(`${marks.length} annotation${marks.length > 1 ? 's' : ''}`));
                await all.user.click(tool('Redaction'));
                return { ...all, onDecide, redactions, list: within(marksList()) };
            };

            it('has the conversation in place of the form, in a view of its own', async () => {
                const onManagePolicies = vi.fn();
                const { redactions } = withSearches({ onStart: async () => {}, onManagePolicies });
                const { user, annotations, show } = setupMarks({
                    items: [],
                    redactions: { ...redactions, canAdd: true, renderAssistant },
                });
                await user.click(tool('0 annotations'));
                await user.click(tool('Redaction'));
                screen.getByText('Page 1, mark none, request none');
                await user.click(screen.getByRole('button', { name: 'More actions' }));
                await user.click(await screen.findByRole('menuitem', { name: 'Manage policies' }));
                expect(onManagePolicies).toHaveBeenCalledOnce();
                show({ ...annotations, items: [marks[0]] });
                expect(screen.queryByRole('button', { name: 'Redact with an agent' })).toBeNull();
                expect(screen.queryByRole('button', { name: 'Find what to redact' })).toBeNull();
                show({ ...annotations, items: [] });
                await user.click(screen.getByRole('button', { name: 'Redact with an agent' }));
                expect(tool('Agent').getAttribute('aria-pressed')).toBe('true');
                // The button that was used is hidden.
                expect(document.activeElement).toBe(tool('Agent'));
            });

            it('keeps what the user writes to the agent when the first mark comes, and when the last one goes', async () => {
                const chat = () => <input aria-label="Message" />;
                const { user, annotations, show } = setupMarks({
                    items: [],
                    redactions: { canAdd: true, renderAssistant: chat },
                });
                await user.click(tool('0 annotations'));
                await user.click(tool('Redaction'));
                const message = screen.getByRole<HTMLInputElement>('textbox', { name: 'Message' });
                await user.type(message, 'The names');
                for (const items of [[marks[0]], []]) {
                    show({ ...annotations, items });
                    expect(screen.getByRole('textbox', { name: 'Message' })).toBe(message);
                    expect(message.value).toBe('The names');
                }
            });

            it('shows the conversation, which knows the page and the selected mark, and keeps it hidden', async () => {
                const { user, list } = await openWith([marks[0]]);
                const chat = screen.getByRole('region', { name: 'Redact with an agent' });
                const isHidden = () => chat.classList.contains('hidden');
                // Hidden, and there: it has what the user writes, and hears what the agent changes.
                within(chat).getByText('Page 1, mark none, request none');
                expect(isHidden()).toBe(true);
                expect(renderAssistant.mock.lastCall?.[0].isShown).toBe(false);
                await user.click(tool('Agent'));
                expect(isHidden()).toBe(false);
                expect(renderAssistant.mock.lastCall?.[0].isShown).toBe(true);
                expect(marksList().classList.contains('hidden')).toBe(true);
                await user.click(tool('Redaction'));
                expect(isHidden()).toBe(true);
                await user.click(list.getByRole('button', { name: /^Go to the redaction mark/ }));
                screen.getByText('Page 1, mark m1, request none');
                await user.click(tool('1 annotation'));
                screen.getByText('Page 1, mark m1, request none');
            });

            it('shows a mark that is chosen on its page in the list, once the conversation is closed', async () => {
                const { user } = await openWith([marks[0]]);
                const at = { clientX: 150, clientY: 150 };
                const clickMark = () => {
                    fireEvent.pointerDown(screen.getByTestId('page-1'), at);
                    fireEvent.click(screen.getByTestId('page-1'), at);
                };
                await user.click(tool('Agent'));
                clickMark();
                screen.getByText('Page 1, mark m1, request none');
                expect(tool('Agent').getAttribute('aria-pressed')).toBe('true');
                await user.click(tool('1 annotation'));
                clickMark();
                await waitFor(() => expect(marksList().classList.contains('hidden')).toBe(false));
            });

            it('scrolls to the chosen mark each time that the list of marks is shown', async () => {
                const { user, list } = await openWith([marks[0]]);
                await user.click(list.getByRole('button', { name: /^Go to the redaction mark/ }));
                const scroll = vi.mocked(Element.prototype.scrollIntoView);
                const isListScrolled = () =>
                    scroll.mock.contexts.some((element) => marksList().contains(element as Node));
                scroll.mockClear();
                await user.click(tool('Annotations'));
                expect(isListScrolled()).toBe(false);
                await user.click(tool('Redaction'));
                expect(isListScrolled()).toBe(true);
            });

            it('keeps the focus in the panel when the row of its views goes away with the conversation', async () => {
                const redactions = { canAdd: false, renderAssistant };
                const { user, annotations, show } = setupMarks({ items: [marks[0]], canAdd: false, redactions });
                await user.click(tool('1 annotation'));
                await user.click(tool('Agent'));
                await user.click(tool('Redaction'));
                expect(document.activeElement).toBe(tool('Redaction'));
                show({ ...annotations, redactions: { ...redactions, renderAssistant: undefined } });
                expect(screen.queryByRole('button', { name: 'Redaction' })).toBeNull();
                expect(document.activeElement).not.toBe(document.body);
            });

            it('says how far a search is above the list and the conversation, not above the annotations', async () => {
                const { redactions } = withSearches({ latest: searchDone });
                const { user } = setupMarks({
                    items: [found('a1', 'Acme')],
                    redactions: { ...redactions, canAdd: true, renderAssistant },
                });
                await user.click(tool('1 annotation'));
                await user.click(tool('Redaction'));
                const states = () => screen.getAllByRole('status').filter(({ textContent }) => textContent);
                const [state] = states();
                expect(state.closest('.hidden')).toBeNull();
                await user.click(tool('Agent'));
                expect(states()).toEqual([state]);
                expect(state.closest('.hidden')).toBeNull();
                await user.click(tool('Annotations'));
                expect(state.closest('.hidden')).not.toBeNull();
            });

            it('tells it when it is out of sight, and forgets a request once it is gone', async () => {
                const acme = found('a1', 'Acme', 'rejected');
                const { user, annotations, show, onDecide, redactions, list } = await openWith([
                    found('a1', 'Acme'),
                    found('b1', 'Initech'),
                ]);
                onDecide.mockImplementationOnce(async () => {
                    act(() => show({ ...annotations, redactions, items: [acme, found('b1', 'Initech')] }));
                });
                await user.click(list.getAllByRole('button', { name: /^Reject:/ })[0]);
                await user.click(list.getByRole('button', { name: 'Ask the agent to withdraw similar marks' }));
                expect(renderAssistant.mock.lastCall?.[0]).toMatchObject({ isShown: true, request: expect.anything() });
                await user.click(tool('2 annotations'));
                expect(renderAssistant.mock.lastCall?.[0].isShown).toBe(false);
                await user.click(tool('2 annotations'));

                const without = { ...redactions, renderAssistant: undefined };
                show({ ...annotations, redactions: without, items: [acme, found('b1', 'Initech')] });
                expect(document.activeElement).not.toBe(document.body);
                show({ ...annotations, redactions, items: [acme, found('b1', 'Initech')] });
                await user.click(tool('Agent'));
                screen.getByText(/request none$/);
            });

            it('asks it to withdraw what is like the marks that the user rejected', async () => {
                const acme = found('a1', 'Acme');
                const { user, annotations, show, onDecide, redactions, list } = await openWith([
                    acme,
                    found('b1', 'Initech'),
                ]);
                const ask = { name: 'Ask the agent to withdraw similar marks' };
                expect(list.queryByRole('button', ask)).toBeNull();
                onDecide.mockImplementationOnce(async () => {
                    const items = [found('a1', 'Acme', 'rejected'), found('b1', 'Initech')];
                    act(() => show({ ...annotations, redactions, items }));
                });
                await user.click(list.getAllByRole('button', { name: /^Reject:/ })[0]);
                await user.click(list.getByRole('button', ask));
                screen.getByText(/request I rejected these marks: “Acme”\. Withdraw the other marks/);
                expect(tool('Agent').getAttribute('aria-pressed')).toBe('true');
                expect(list.queryByRole('button', ask)).toBeNull();
                expect(document.activeElement).not.toBe(document.body);
            });

            it('shows what it withdrew and why, and lets the user propose it again', async () => {
                const withdrawn = found('w1', 'Acme', 'withdrawn');
                const redaction = { status: 'withdrawn' as const, withdrawnBecause: 'Keep the companies' };
                const { user, onDecide, list } = await openWith([
                    { ...withdrawn, redaction: { ...withdrawn.redaction, ...redaction, canRestore: true } },
                    { ...found('w2', 'Initech'), redaction },
                ]);
                await user.click(list.getByRole('button', { name: 'Withdrawn (2)' }));
                expect(list.getAllByText('Keep the companies')).toHaveLength(2);
                await user.click(list.getByRole('button', { name: /^Propose again/ }));
                expect(onDecide).toHaveBeenCalledExactlyOnceWith([expect.objectContaining({ id: 'w1' })], 'proposed');
            });
        });

        describe('that a search found', () => {
            const foundMark = (id: string, term: string, status: PdfRedactionStatus = 'proposed'): PdfAnnotation => ({
                id,
                page: 1,
                shape: { type: 'redact-text', quads: [[10, 40, 60, 40, 60, 30, 10, 30]] },
                redaction: { status, canDecide: true, foundBy: { term } },
            });
            const jane = [foundMark('j1', 'Jane'), foundMark('j2', 'Jane'), foundMark('j3', 'Jane', 'rejected')];
            const acme = foundMark('a1', 'Acme');

            it('are in one group for a person, with the longest name, and say what has to be weighed', async () => {
                const foundBy = { level: 'judgement' as const, group: 's1:1-0' };
                const marks = ['J. Doe', 'Jane Doe', undefined].map((term, i) => ({
                    ...foundMark(`p${i}`, ''),
                    redaction: { status: 'proposed' as const, canDecide: true, foundBy: { ...foundBy, term } },
                }));
                const passage = {
                    ...foundMark('x', ''),
                    redaction: { status: 'proposed' as const, foundBy: { level: 'must' as const, group: 's1:1-1' } },
                };
                const { user } = setupMarks({ items: [...marks, passage] });
                await user.click(tool('4 annotations'));
                await user.click(tool('Redaction'));
                const list = within(marksList());
                list.getByRole('button', { name: 'Jane Doe (3)' });
                expect(list.getAllByText('To weigh: this may or may not have to go')).toHaveLength(1);
                list.getByText('Found by AI');
                list.getByRole('button', { name: 'Accept all (3): Jane Doe' });
            });

            it('are in one group for each word, which can be decided on together', async () => {
                const { user, annotations, show, onDecide } = setupMarks({ items: [...jane, acme] });
                await user.click(tool('4 annotations'));
                await user.click(tool('Redaction'));
                const list = within(marksList());
                list.getByText('Found: Acme');
                const group = list.getByRole('button', { name: 'Jane (3)' });
                expect(group.getAttribute('aria-expanded')).toBe('false');
                expect(list.queryByText('Found: Jane')).toBeNull();
                await user.click(group);
                expect(list.getAllByText('Found: Jane')).toHaveLength(3);

                // The one that was rejected stays as it is.
                const accept = list.getByRole('button', { name: 'Accept all (2): Jane' });
                onDecide.mockImplementationOnce(async () => {
                    const accepted = ['j1', 'j2'].map((id) => foundMark(id, 'Jane', 'accepted'));
                    act(() => show({ ...annotations, items: [...accepted, jane[2], acme] }));
                });
                await user.click(accept);
                expect(onDecide).toHaveBeenCalledExactlyOnceWith([jane[0], jane[1]], 'accepted');
                expect(list.queryByRole('button', { name: /^Accept all/ })).toBeNull();
                await waitFor(() => expect(document.activeElement).toBe(group));
            });

            it('keep what is being written on one when more are found, and when their group is closed', async () => {
                const editable = [jane[0], { ...jane[1] }, { ...jane[2] }].map((mark) => ({ ...mark, canEdit: true }));
                const { user, annotations, show } = setupMarks({ items: [editable[0]] });
                await user.click(tool('1 annotation'));
                await user.click(tool('Redaction'));
                const list = within(marksList());
                await user.click(list.getByRole('button', { name: /^Edit/ }));
                const text = list.getByRole('textbox', { name: 'Justification' });
                await user.type(text, 'Her name');
                // A search adds two others of the same word.
                act(() => show({ ...annotations, items: editable }));
                list.getByRole('button', { name: 'Jane (2)' });
                expect(list.getByRole('textbox', { name: 'Justification' })).toBe(text);
                expect((text as HTMLTextAreaElement).value).toBe('Her name');
                await user.click(list.getByRole('button', { name: 'Cancel' }));
                const group = list.getByRole('button', { name: 'Jane (3)' });

                await user.click(group);
                await user.click(list.getAllByRole('button', { name: /^Edit/ })[1]);
                await user.type(list.getByRole('textbox', { name: 'Justification' }), 'Again');
                await user.click(group);
                expect(group.getAttribute('aria-expanded')).toBe('true');
                expect(group.getAttribute('aria-disabled')).toBe('true');
                list.getByDisplayValue('Again');
            });

            it('are decided on only when they are shown', async () => {
                const { user, onDecide } = setupMarks({ items: [...jane, acme] });
                await user.click(tool('4 annotations'));
                await user.click(tool('Redaction'));
                const list = within(marksList());
                await user.click(list.getByRole('button', { name: 'Rejected (1)' }));
                list.getByRole('button', { name: 'Jane (1)' });
                expect(list.queryByRole('button', { name: /^Reject all/ })).toBeNull();
                await user.click(list.getByRole('button', { name: 'To decide (3)' }));
                await user.click(list.getByRole('button', { name: 'Reject all (2): Jane' }));
                expect(onDecide).toHaveBeenCalledExactlyOnceWith([jane[0], jane[1]], 'rejected');
            });
        });

        it('moves an annotation as it is when the user lets go', async () => {
            const square = (right: number): PdfAnnotation => ({
                id: 'mine',
                page: 1,
                shape: { type: 'square', rect: [50, 250, right, 300] },
                canEdit: true,
            });
            const { user, annotations, show, view } = setup({ items: [square(150)] });
            await user.click(screen.getByRole('button', { name: '1 annotation' }));
            fireEvent.click(tool('Rectangle · Page 1'));
            const mover = view.container.querySelector('[data-drag="move"]');
            if (!mover) throw new Error('It cannot be moved');
            fireEvent.pointerDown(mover, { button: 0, pointerId: 1, clientX: 60, clientY: 100 });
            fireEvent.pointerMove(mover, { pointerId: 1, clientX: 70, clientY: 100 });
            // Someone else makes it wider.
            const wider = square(200);
            show({ ...annotations, items: [wider] });
            fireEvent.pointerUp(mover, { pointerId: 1, clientX: 70, clientY: 100 });
            expect(annotations.onChange).toHaveBeenCalledExactlyOnceWith(wider, {
                shape: { type: 'square', rect: [60, 250, 210, 300] },
            });
        });

        it('marks a page once while the key is held down', async () => {
            const { user, annotations } = setupMarks({ onCreate: vi.fn(() => new Promise<string>(() => {})) });
            await user.click(tool('Mark an area to redact'));
            tool('Mark all of page 1').focus();
            await user.keyboard('{Enter>4/}');
            expect(annotations.onCreate).toHaveBeenCalledOnce();
        });

        it('has no file to save when there are only marks', () => {
            setupMarks({ items: marks, canAdd: false, onExport: async () => {} });
            fireEvent.click(tool('2 annotations'));
            expect(screen.queryByRole('button', { name: 'Export annotations' })).toBeNull();
        });

        it('lists them apart from the annotations, and by what was decided', async () => {
            const { user } = setupMarks();
            await user.click(tool('6 annotations'));
            const annotationList = screen.getByRole('region', { name: 'Annotations' });
            expect(within(annotationList).queryByText('personal-data')).toBeNull();
            await user.click(tool('Redaction'));
            const list = marksList();
            expect(within(list).getAllByRole('listitem')).toHaveLength(2);
            await user.click(within(list).getByRole('button', { name: 'Accepted (1)' }));
            expect(within(list).getAllByRole('listitem')).toHaveLength(1);
            within(list).getByText('user:2');
            // There is none to show.
            expect(within(list).queryByRole('button', { name: /^Rejected/ })).toBeNull();
        });

        it('accepts, rejects, and takes a decision back', async () => {
            const { user, onDecide } = setupMarks();
            const list = await openMarks(user);
            const press = (name: string) => user.click(within(list).getByRole('button', { name }));
            await press('Accept: Area to redact · Page 1');
            expect(onDecide).toHaveBeenLastCalledWith([marks[0]], 'accepted');
            await press('Reject: Area to redact · Page 1');
            expect(onDecide).toHaveBeenLastCalledWith([marks[0]], 'rejected');
            await press('Take the decision back: Text to redact · Page 1');
            expect(onDecide).toHaveBeenLastCalledWith([marks[1]], 'proposed');
        });

        it('changes the reason and the justification, and gives no color', async () => {
            const { user, annotations } = setupMarks();
            const list = await openMarks(user);
            await user.click(
                within(list).getByRole('button', { name: 'Edit the redaction mark: Area to redact · Page 1' }),
            );
            expect(screen.queryByRole('radio')).toBeNull();
            const reason = within(list).getByRole('textbox', { name: 'Reason' });
            await user.clear(reason);
            await user.type(reason, 'address');
            await user.click(screen.getByRole('button', { name: 'Save' }));
            expect(annotations.onChange).toHaveBeenCalledExactlyOnceWith(marks[0], {
                text: 'A home address',
                reason: 'address',
            });
        });

        it('shows the list that has what is clicked on the page', async () => {
            const { user } = setupMarks();
            await user.click(tool('6 annotations'));
            fireEvent.pointerDown(screen.getByTestId('page-1'), { clientX: 150, clientY: 150 });
            fireEvent.click(screen.getByTestId('page-1'), { clientX: 150, clientY: 150 });
            const item = within(marksList()).getByRole('button', { name: 'Area to redact · Page 1' });
            expect(item.getAttribute('aria-current')).toBe('true');
            fireEvent.pointerDown(screen.getByTestId('page-2'), { clientX: 150, clientY: 250 });
            fireEvent.click(screen.getByTestId('page-2'), { clientX: 150, clientY: 250 });
            expect(screen.getByRole('button', { name: 'Annotations' }).getAttribute('aria-pressed')).toBe('true');
        });

        it('has only the tools that the user has the right to, and none to decide without it', async () => {
            const readable = { ...marks[0], redaction: { status: 'proposed' as const } };
            const { user } = setupMarks({ canAdd: false, items: [readable] });
            expect(screen.queryByRole('button', { name: 'Rectangle' })).toBeNull();
            tool('Mark text to redact');
            await user.click(tool('1 annotation'));
            expect(within(marksList()).queryByRole('button', { name: /^Accept:/ })).toBeNull();
        });
    });
});
