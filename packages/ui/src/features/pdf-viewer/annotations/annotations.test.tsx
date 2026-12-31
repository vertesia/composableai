import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { PdfPageGeometry, PdfPoint, PdfRect } from '@vertesia/common';
import { ToastProvider } from '@vertesia/ui/core';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../../__tests__/test-utils.js';

// Two pages of 300 by 400 points, without the PDF.
vi.mock('../PdfPageRenderer', () => ({
    PdfThumbnailList: ({
        currentPage,
        renderThumbnail,
    }: {
        currentPage: number;
        renderThumbnail: (props: {
            pageNumber: number;
            isSelected: boolean;
            pageElement: ReactNode;
            pageHeight: number;
            geometry: PdfPageGeometry;
            onSelect: () => void;
        }) => ReactNode;
    }) =>
        [1, 2].map((pageNumber) =>
            renderThumbnail({
                pageNumber,
                isSelected: pageNumber === currentPage,
                pageElement: <div data-testid={`page-${pageNumber}`} className="textLayer" />,
                pageHeight: 400,
                geometry: GEOMETRY,
                onSelect: () => {},
            }),
        ),
}));
vi.mock('../../user/index.js', () => ({ UserInfo: ({ userRef }: { userRef: string }) => <span>{userRef}</span> }));

import { PdfPageSlider } from '../PdfPageSlider';
import type { PdfAnnotation, PdfAnnotations } from './types.js';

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
        vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(() => new DOMRect(0, 0, 300, 400));
        Element.prototype.scrollIntoView = vi.fn();
        Element.prototype.setPointerCapture = vi.fn();
        // Each character of a stamp is half as wide as the size of the text.
        const context = { measureText: (text: string) => ({ width: text.length * 50 }) };
        HTMLCanvasElement.prototype.getContext = vi.fn(() => context) as never;
    });
    afterEach(() => {
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
    });

    function setup(given: Partial<PdfAnnotations> = {}) {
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
            <ToastProvider>
                <PdfPageSlider
                    pdfUrl="blob:contract"
                    pageCount={2}
                    currentPage={1}
                    onChange={onChange}
                    annotations={shown}
                />
            </ToastProvider>
        );
        const view = renderWithProviders(viewer(annotations));
        const show = (shown: PdfAnnotations) => view.rerender(viewer(shown));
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
        const drawing = { page: 1, shape, color: '#e03131', text: 'Approved' };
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

    it('keeps the text of a note that was not saved', async () => {
        const onCreate = vi.fn().mockRejectedValueOnce(new Error('Too late')).mockResolvedValue('new');
        const { user } = setup({ onCreate });
        await user.click(tool('Note'));
        fireEvent.click(surface(1), { clientX: 100, clientY: 100 });
        const field = await screen.findByRole('textbox', { name: 'Text of the annotation' });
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

        // The user can only read the first one, and nobody can move what is not drawn.
        expect(within(list).queryByRole('button', { name: /: Highlight · Page 1/ })).toBeNull();
        expect(within(list).getAllByRole('button', { name: /^Change the place/ })).toHaveLength(1);
        await user.click(within(list).getByRole('button', { name: 'Rectangle · Page 2' }));
        expect(onChange).toHaveBeenCalledWith(2);
    });

    it('changes the text, the color and the place from the list', async () => {
        const { user, annotations } = setup();
        const list = await openList(user);
        await user.click(within(list).getByRole('button', { name: 'Edit the text and color: Rectangle · Page 2' }));
        await user.keyboard(' Ask.');
        await user.click(screen.getByRole('radio', { name: 'Green' }));
        await user.click(screen.getByRole('button', { name: 'Save' }));
        expect(annotations.onChange).toHaveBeenLastCalledWith(items[0], {
            text: 'Why this price? Ask.',
            color: '#51cf66',
        });
        await waitFor(() =>
            expect(document.activeElement).toBe(
                screen.getByRole('button', { name: /^Edit the text and color: Rectangle/ }),
            ),
        );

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

    it('deletes one after a confirmation', async () => {
        const { user, annotations } = setup();
        const list = await openList(user);
        await user.click(within(list).getByRole('button', { name: 'Delete the annotation: Rectangle · Page 2' }));
        expect(annotations.onDelete).not.toHaveBeenCalled();
        await user.click(screen.getByRole('button', { name: 'Confirm' }));
        await waitFor(() => expect(annotations.onDelete).toHaveBeenCalledExactlyOnceWith(items[0]));
    });

    const edit = async (user: ReturnType<typeof userEvent.setup>, list: HTMLElement) => {
        await user.click(within(list).getByRole('button', { name: 'Edit the text and color: Rectangle · Page 2' }));
        return screen.getByRole('textbox', { name: 'Text of the annotation' });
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
        expect(screen.getByRole('button', { name: 'Edit the text and color: Annotation · Page 1' })).toHaveProperty(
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
        expect(tool('Note')).toHaveProperty('disabled', true);
        await user.keyboard('{Escape}');
        expect(field.isConnected).toBe(false);
        await user.click(tool('Note'));
        fireEvent.click(surface(1), { clientX: 100, clientY: 100 });
        await screen.findByRole('textbox', { name: 'Text of the annotation' });
        expect(tool('Note')).toHaveProperty('disabled', true);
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

    it('stops changing the place of an annotation that is gone', async () => {
        const { user, annotations, show } = setup();
        const list = await openList(user);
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
});
