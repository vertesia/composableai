import { act, fireEvent, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { type ReactNode, StrictMode, useEffect } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { axe } from '../../__tests__/axe-helper.js';
import { renderWithProviders } from '../../__tests__/test-utils.js';

const PAGES = 5;
const drawn = new Set<number>();
/** Tells each page whether it is near the view. */
let setNear: (isNear: (index: number) => boolean) => void;

vi.mock('./lazyReactPdf', () => ({
    Document: ({ children, onLoadSuccess }: { children: ReactNode; onLoadSuccess: (pdf: unknown) => void }) => {
        // biome-ignore lint/correctness/useExhaustiveDependencies: a document loads once
        useEffect(() => {
            onLoadSuccess({
                numPages: PAGES,
                getPage: async () => ({ rotate: 0, getViewport: () => ({ width: 200, height: 100 }) }),
            });
        }, []);
        return children;
    },
    Page: ({ pageNumber }: { pageNumber: number }) => {
        useEffect(() => {
            drawn.add(pageNumber);
            return () => void drawn.delete(pageNumber);
        }, [pageNumber]);
        return <canvas />;
    },
}));

import { PdfPageEditor } from './PdfPageEditor';

beforeEach(() => {
    drawn.clear();
    vi.stubGlobal(
        'IntersectionObserver',
        class {
            private targets = new Set<Element>();
            constructor(callback: (entries: { target: Element; isIntersecting: boolean }[]) => void) {
                setNear = (isNear) =>
                    act(() => callback([...this.targets].map((target, i) => ({ target, isIntersecting: isNear(i) }))));
            }
            observe(target: Element) {
                this.targets.add(target);
            }
            unobserve(target: Element) {
                this.targets.delete(target);
            }
            disconnect() {}
        },
    );
});
afterEach(() => vi.unstubAllGlobals());

async function setup(isDisabled = false, canSplit = false) {
    const onChange = vi.fn();
    const view = renderWithProviders(
        // Draws each part twice: a drawing must not depend on the one before.
        <StrictMode>
            <PdfPageEditor pdfUrl="blob:contract" onChange={onChange} isDisabled={isDisabled} canSplit={canSplit} />
        </StrictMode>,
    );
    await act(async () => {});
    return { ...view, onChange, user: userEvent.setup() };
}
const grid = () => screen.getByRole('listbox', { name: 'Pages' });
const options = () => within(grid()).getAllByRole('option');
/** The numbers in the file, in the order of the list. */
const order = () => options().map((option) => Number(option.getAttribute('aria-label')?.match(/Page (\d+)/)?.[1]));
const selected = () => order().filter((_, i) => options()[i].getAttribute('aria-selected') === 'true');
const page = (number: number) => screen.getByRole('option', { name: new RegExp(`^Page ${number} of`) });
const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name });

it('tells how many pages the file has', async () => {
    const onLoad = vi.fn();
    renderWithProviders(<PdfPageEditor pdfUrl="blob:contract" onChange={vi.fn()} onLoad={onLoad} />);
    await act(async () => {});
    expect(onLoad).toHaveBeenCalledExactlyOnceWith(PAGES);
});

it('turns, moves and leaves out the chosen pages, and takes it back', async () => {
    const { user, onChange, container } = await setup();
    expect(order()).toEqual([1, 2, 3, 4, 5]);
    expect(onChange).toHaveBeenLastCalledWith(undefined);
    expect(button('Turn right').disabled).toBe(true);
    expect(await axe(container)).toHaveNoViolations();

    await user.click(page(2));
    await user.click(button('Turn right'));
    expect(page(2).getAttribute('aria-label')).toBe('Page 2 of the file, now at place 2, turned by 90°');
    await user.click(button('Move earlier'));
    expect(order()).toEqual([2, 1, 3, 4, 5]);
    await user.click(page(2));
    await user.click(page(4));
    await user.click(button('Leave out'));
    expect(onChange).toHaveBeenLastCalledWith([{ page: 2, rotate: 90 }, { page: 1 }, { page: 3 }, { page: 5 }]);
    expect(screen.getByRole('status').textContent).toBe('4 pages in the new version');

    await user.click(button('Undo'));
    await user.click(button('Undo'));
    await user.click(button('Undo'));
    expect(order()).toEqual([1, 2, 3, 4, 5]);
    expect(onChange).toHaveBeenLastCalledWith(undefined);
    expect(button('Undo').disabled).toBe(true);
});

it('never leaves out every page', async () => {
    const { user } = await setup();
    await user.click(button('Select all'));
    expect(button('Leave out').disabled).toBe(true);
    page(1).focus();
    await user.keyboard('{Delete}');
    expect(order()).toEqual([1, 2, 3, 4, 5]);
    await user.click(button('Select none'));
    expect(selected()).toEqual([]);
});

it('chooses a range with a click, from the last page that was clicked', async () => {
    const { user } = await setup();
    await user.click(page(2));
    await user.keyboard('{Shift>}');
    await user.click(page(4));
    await user.keyboard('{/Shift}');
    expect(selected()).toEqual([2, 3, 4]);
});

it('works with the keyboard alone, and keeps the focus in the list', async () => {
    const { user } = await setup();
    page(1).focus();
    await user.keyboard('{ArrowRight}');
    expect(document.activeElement).toBe(page(2));
    await user.keyboard('{Shift>}{ArrowRight}{/Shift}');
    expect(selected()).toEqual([2, 3]);
    await user.keyboard('{Delete}');
    expect(order()).toEqual([1, 4, 5]);
    expect(document.activeElement).toBe(page(4));
    // A range then starts where the focus is, and not at the first page.
    await user.keyboard('{Shift>}{ArrowRight}{/Shift}');
    expect(selected()).toEqual([4, 5]);
    await user.keyboard('{Escape}{End}{Delete}');
    // Nothing is chosen.
    expect(order()).toEqual([1, 4, 5]);
    await user.keyboard(' ');
    expect(selected()).toEqual([5]);
    await user.keyboard('{Escape}');
    expect(selected()).toEqual([]);
});

it('leaves the focus where the user put it, and brings it to the list when its button is disabled', async () => {
    const { user } = await setup();
    await user.click(page(1));
    // It is there already.
    await user.keyboard('{Home}');
    button('Turn right').focus();
    await user.keyboard('{Enter}');
    expect(document.activeElement).toBe(button('Turn right'));
    button('Undo').focus();
    await user.keyboard('{Enter}');
    expect(document.activeElement).toBe(page(1));
    button('Leave out').focus();
    await user.keyboard('{Enter}');
    expect(document.activeElement).toBe(page(2));
});

it('tells a screen reader where a page went', async () => {
    const { user, container } = await setup();
    const told = () => container.ownerDocument.querySelector('[aria-live="polite"].sr-only')?.textContent;
    await user.click(page(2));
    await user.click(button('Move earlier'));
    expect(told()).toBe('Page 2 of the file, now at place 1');
    await user.click(button('Turn right'));
    expect(told()).toBe('Page 2 of the file, now at place 1, turned by 90°');
    await user.click(page(3));
    expect(told()).toBe('');
});

it('moves the pages that are dragged to where they are dropped', async () => {
    const { user, onChange } = await setup();
    const dataTransfer = { setData: vi.fn(), effectAllowed: '', dropEffect: '' };
    await user.click(page(1));
    await user.click(page(2));
    fireEvent.dragStart(page(1), { dataTransfer });
    // Without a layout, every place is after the middle of the page.
    fireEvent(page(4), Object.assign(new MouseEvent('dragover', { bubbles: true, clientX: 5 }), { dataTransfer }));
    fireEvent.drop(page(4), { dataTransfer });
    expect(order()).toEqual([3, 4, 1, 2, 5]);
    expect(onChange).toHaveBeenLastCalledWith([{ page: 3 }, { page: 4 }, { page: 1 }, { page: 2 }, { page: 5 }]);
    // What is not a page of this list goes nowhere.
    fireEvent.dragOver(page(4), { dataTransfer });
    fireEvent.drop(page(4), { dataTransfer });
    expect(order()).toEqual([3, 4, 1, 2, 5]);
});

it('drops the pages where the mark is, also beside the pages, and goes on from the one that was dragged', async () => {
    const { user } = await setup();
    const dataTransfer = { setData: vi.fn(), effectAllowed: '', dropEffect: '' };
    fireEvent.dragStart(page(2), { dataTransfer });
    fireEvent(page(5), Object.assign(new MouseEvent('dragover', { bubbles: true, clientX: 5 }), { dataTransfer }));
    expect(fireEvent.dragOver(grid(), { dataTransfer })).toBe(false);
    fireEvent.drop(grid(), { dataTransfer });
    expect(order()).toEqual([1, 3, 4, 5, 2]);
    await user.keyboard('{Shift>}{ArrowLeft}{/Shift}');
    expect(selected()).toEqual([5, 2]);
});

it('makes a range smaller again, and keeps what was chosen before it', async () => {
    const { user } = await setup();
    await user.click(page(1));
    await user.click(page(3));
    await user.keyboard('{Shift>}{ArrowRight}{ArrowRight}{ArrowLeft}{/Shift}');
    expect(selected()).toEqual([1, 3, 4]);
});

it('tells what was taken back', async () => {
    const { user } = await setup();
    await user.click(page(1));
    await user.click(button('Turn right'));
    await user.click(button('Turn right'));
    await user.click(button('Undo'));
    expect(
        screen.getByText('Page 1 of the file, now at place 1, turned by 90°', { selector: '[aria-live]' }),
    ).toBeDefined();
    // Another page is selected by now.
    await user.click(page(1));
    await user.click(page(5));
    await user.click(button('Undo'));
    expect(screen.getByText('Page 1 of the file, now at place 1', { selector: '[aria-live]' })).toBeDefined();
    expect(selected()).toEqual([5]);
});

it('has no change as soon as another file is asked for', async () => {
    const { user, onChange, rerender } = await setup();
    await user.click(page(1));
    await user.click(button('Turn right'));
    expect(onChange.mock.lastCall?.[0]).toBeDefined();
    rerender(<PdfPageEditor pdfUrl="blob:other" onChange={onChange} />);
    expect(onChange.mock.lastCall).toEqual([undefined]);
});

it('draws only the pages near the view', async () => {
    await setup();
    expect([...drawn]).toEqual([]);
    setNear((index) => index < 2);
    expect([...drawn]).toEqual([1, 2]);
    setNear((index) => index === 4);
    expect([...drawn]).toEqual([5]);
});

it('changes nothing while the change is saved', async () => {
    const { user } = await setup(true);
    await user.click(page(2));
    page(2).focus();
    await user.keyboard(' ');
    expect(selected()).toEqual([]);
    expect(button('Select all').disabled).toBe(true);
});

it('splits the pages into documents', async () => {
    const { user, onChange, container } = await setup(false, true);
    expect(button('Start a new document here').disabled).toBe(true);
    await user.click(page(1));
    expect(button('Start a new document here').disabled).toBe(true);
    await user.click(page(1));
    await user.click(page(4));
    await user.click(button('Start a new document here'));
    expect(onChange).toHaveBeenLastCalledWith(
        [1, 2, 3, 4, 5].map((page) => ({ page })),
        [
            [{ page: 1 }, { page: 2 }, { page: 3 }],
            [{ page: 4 }, { page: 5 }],
        ],
    );
    expect(page(3).getAttribute('aria-label')).toBe('Page 3 of the file, now at place 3, Document 1');
    expect(grid().textContent).toMatch(/^Document 13 pages.*Document 22 pages/);
    expect(
        screen.getByText('Page 4 of the file, now at place 4, Document 2', { selector: '[aria-live]' }),
    ).toBeDefined();
    expect(await axe(container)).toHaveNoViolations();
    await user.click(page(4));
    expect(screen.getByRole('status').textContent).toBe('2 new documents');
    await user.click(page(4));
    await user.click(button('Join with the document before'));
    expect(onChange).toHaveBeenLastCalledWith(undefined);
});

it('goes to the page above or below, also past a short row', async () => {
    const { user } = await setup();
    // Two rows of two pages, and one page alone between them.
    const places = [
        [0, 0],
        [0, 100],
        [50, 0],
        [90, 0],
        [90, 100],
    ];
    options().forEach((option, i) => {
        Object.defineProperty(option, 'offsetTop', { value: places[i][0] });
        Object.defineProperty(option, 'offsetLeft', { value: places[i][1] });
    });
    page(2).focus();
    await user.keyboard('{ArrowDown}');
    expect(document.activeElement).toBe(page(3));
    await user.keyboard('{ArrowDown}');
    expect(document.activeElement).toBe(page(4));
    await user.keyboard('{ArrowDown}');
    expect(document.activeElement).toBe(page(4));
    await user.keyboard('{ArrowRight}{ArrowUp}{ArrowUp}');
    expect(document.activeElement).toBe(page(1));
});
