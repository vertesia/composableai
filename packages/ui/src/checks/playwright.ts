/** For Playwright tests. Import from @vertesia/ui/checks/playwright, never from browser code. */
import axe from 'axe-core';

/** The part of a Playwright `Page` that the checks use. */
export interface CheckedPage {
    evaluate(script: string): Promise<unknown>;
    keyboard: { press(key: string): Promise<void> };
    viewportSize(): { width: number; height: number } | null;
    setViewportSize(size: { width: number; height: number }): Promise<void>;
}

/** WCAG 2.2, levels A and AA. axe leaves its 2.2 rule, target-size, off unless its tag is asked for. */
const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

/** The width of 1.4.10 Reflow: a window of 1280 pixels at a zoom of 400%. */
const NARROW_WIDTH = 320;

/** Longer pages are checked up to there (chosen). */
const MAX_TAB_STOPS = 200;

/** In ms (chosen): the page is still once nothing was drawn for the first, and is checked as it is after the second. */
const STILL_AFTER = 300;
const STILL_LIMIT = 3000;

interface CheckTools {
    findAll: (selector: string) => HTMLElement[];
    describe: (element: Element) => string;
    isVisible: (element: Element) => boolean;
    /** The parent as it is drawn: from a shadow root, the element that has it. */
    parent: (element: Element) => Element | null;
    /** As `element.closest`, also outside the shadow root of the element. */
    closest: (element: Element, selector: string) => Element | null;
    /** The dialog or menu around the element that keeps the rest of the page out of reach. */
    modal: (element: Element) => Element | null;
}

/** Runs in the page: only what it receives and the browser are in reach. The same goes for the functions below. */
function installTools() {
    /** Also in the open shadow roots, where an app that is isolated from its host is drawn. */
    const findAll = (selector: string, root: Document | ShadowRoot = document): HTMLElement[] => [
        ...root.querySelectorAll<HTMLElement>(selector),
        ...[...root.querySelectorAll('*')].flatMap(({ shadowRoot }) =>
            shadowRoot ? findAll(selector, shadowRoot) : [],
        ),
    ];
    const describe = (element: Element) => {
        const text = element.getAttribute('aria-label') ?? element.textContent ?? '';
        const name = text.replace(/\s+/g, ' ').trim().slice(0, 40);
        return `${element.outerHTML.slice(0, 120).replace(/\s+/g, ' ')}${name ? ` "${name}"` : ''}`;
    };
    const isVisible = (element: Element) => {
        const { width, height } = element.getBoundingClientRect();
        return width > 1 && height > 1 && element.checkVisibility({ opacityProperty: true, visibilityProperty: true });
    };
    const parent = (element: Element) => {
        const root = element.getRootNode();
        return element.assignedSlot ?? element.parentElement ?? (root instanceof ShadowRoot ? root.host : null);
    };
    const closest = (element: Element, selector: string): Element | null => {
        const outer = parent(element);
        return element.matches(selector) ? element : outer && closest(outer, selector);
    };
    const modal = (element: Element) => {
        const declared = closest(element, ':modal, [aria-modal="true"]');
        if (declared) return declared;
        // Some libraries hide the rest of the page instead.
        const isPageHidden = findAll('main, [role="main"]').every((main) =>
            closest(main, '[inert], [aria-hidden="true"]'),
        );
        const popups = 'dialog, [role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]';
        return isPageHidden ? closest(element, popups) : null;
    };
    Object.assign(window, {
        appChecks: { describe, isVisible, parent, closest, modal, findAll: (selector: string) => findAll(selector) },
    });
}

/** An app can draw parts of the page again for another width, and load their content again. */
function waitUntilStill(quiet: number, limit: number): Promise<void> {
    const { appChecks } = window as unknown as { appChecks: CheckTools };
    return new Promise((done) => {
        const finish = () => {
            observer.disconnect();
            clearTimeout(timer);
            clearTimeout(last);
            done();
        };
        let timer = setTimeout(finish, quiet);
        const last = setTimeout(finish, limit);
        const observer = new MutationObserver(() => {
            clearTimeout(timer);
            timer = setTimeout(finish, quiet);
        });
        const roots = appChecks.findAll('*').flatMap(({ shadowRoot }) => shadowRoot ?? []);
        for (const root of [document, ...roots]) observer.observe(root, { childList: true, subtree: true });
    });
}

function hasMainContent(): boolean {
    const { appChecks } = window as unknown as { appChecks: CheckTools };
    const hasText = (element: Element) =>
        [...element.childNodes].some((node) => node.nodeType === Node.TEXT_NODE && node.textContent?.trim());
    const media = 'img[alt]:not([alt=""]), canvas, video, iframe';
    return appChecks
        .findAll('*')
        .some(
            (element) =>
                (hasText(element) || element.matches(media)) &&
                appChecks.isVisible(element) &&
                appChecks.closest(element, 'main, [role="main"]') !== null,
        );
}

async function runAxe(tags: string[]): Promise<string[]> {
    interface Result {
        id: string;
        help: string;
        nodes: { html: string }[];
    }
    const { axe } = window as unknown as {
        axe: { run: (context: Document, options: object) => Promise<{ violations: Result[] }> };
    };
    const { violations } = await axe.run(document, { runOnly: { type: 'tag', values: tags } });
    return violations.flatMap(({ id, help, nodes }) =>
        nodes.map(({ html }) => `${help} (${id}): ${html.slice(0, 160)}`),
    );
}

function startTabWalk() {
    const { appChecks } = window as unknown as { appChecks: CheckTools };
    // A transition would compare an indicator that is still on its way.
    const still = document.createElement('style');
    still.textContent = '* { transition: none !important; animation: none !important; }';
    document.head.append(still);
    // From the last control the browser goes back to the first: this one tells the end of the page from a trap.
    // A native modal leaves nothing else in reach.
    const area = appChecks.findAll('dialog:modal').at(-1) ?? document.body;
    const end = document.createElement('button');
    area.append(end);
    const focused = () => {
        let element = document.activeElement;
        while (element?.shadowRoot?.activeElement) element = element.shadowRoot.activeElement;
        return element;
    };
    // An open popup closes when the focus goes elsewhere: the walk starts in it, and is about it.
    const active = focused();
    const popup = active && appChecks.closest(active, 'dialog, [role="dialog"], [role="alertdialog"]');
    const roles = ['button', 'checkbox', 'combobox', 'link', 'radio', 'slider', 'spinbutton', 'switch', 'tab'];
    const controls = [
        'a[href], button, input:not([type="hidden"]), select, textarea, summary',
        ...roles.map((role) => `[role="${role}"]`),
    ].join();
    const isInPopup = (element: Element | null): boolean =>
        element !== null && (element === popup || isInPopup(appChecks.parent(element)));
    const popupControls = popup
        ? appChecks.findAll(controls).filter((element) => isInPopup(element) && appChecks.isVisible(element))
        : [];
    const start = document.createElement('button');
    (popup ?? area).prepend(start);
    start.focus();
    start.remove();

    /** What draws the box of an input that is hidden, if it does not take the focus itself. */
    const drawnBox = (element: Element) => {
        const next = element instanceof HTMLInputElement ? element.nextElementSibling : null;
        return next?.matches(`${controls}, [tabindex], :has(${controls})`) ? null : next;
    };
    /** What a focus indicator can change, on the control or on what draws the ring for it. */
    const look = (element: Element) =>
        [element, drawnBox(element), element.parentElement, element.parentElement?.parentElement]
            .flatMap((node) =>
                node ? [undefined, '::before', '::after'].map((part) => getComputedStyle(node, part)) : [],
            )
            .map((style) => {
                const isDrawn =
                    style.outlineStyle !== 'none' &&
                    style.outlineWidth !== '0px' &&
                    !/^rgba\(.*, 0\)$|\/ 0\)$/.test(style.outlineColor);
                const outline = isDrawn ? style.outline : '';
                // Tailwind leaves shadows of no size, which draw nothing.
                const shadow = style.boxShadow
                    .replace(/[^,()]*\([^)]*\) 0px 0px 0px 0px( inset)?(, )?|^none$/g, '')
                    .replace(/(rgba\([^)]*, 0\)|\w+\([^)]*\/ 0\)) [^,]*(, )?/g, '');
                const border = `${style.borderColor} ${style.borderWidth}`;
                return [outline, shadow, border, style.backgroundColor, style.textDecorationLine].join();
            })
            .join();
    const visited = new Set<Element>();
    // The parts of a date field or of a video player take the focus in turn, and look like one element from here.
    const maxInnerStops = 20;
    let innerStops = 0;
    let isInEditor = false;
    let previous: { element: Element; look: string } | undefined;

    const step = () => {
        const problems: string[] = [];
        const element = focused();
        // The controls in a frame, and how they show the focus, are out of the reach of this page.
        const isInFrame = previous?.element instanceof HTMLIFrameElement;
        const last = previous;
        innerStops = previous?.element === element ? innerStops + 1 : 0;
        const mayBeInside = isInFrame || element?.matches('input, audio, video');
        if (innerStops > 0 && mayBeInside && (isInFrame || innerStops < maxInnerStops))
            return { problems, isDone: false };
        if (previous && !isInFrame && previous.element !== element && look(previous.element) === previous.look) {
            problems.push(`the focus is not visible (2.4.7): ${appChecks.describe(previous.element)}`);
        }
        previous = undefined;
        if (!element || element === document.body || element === end) return { problems, isDone: true };
        if (visited.has(element)) {
            // A modal dialog keeps the focus until it is closed.
            if (appChecks.modal(element)) {
                // Its only control: how it looks without the focus was not seen yet.
                if (last?.element === element) {
                    (element as HTMLElement).blur();
                    if (look(element) === last.look)
                        problems.push(`the focus is not visible (2.4.7): ${appChecks.describe(element)}`);
                }
                return { problems, isDone: true };
            }
            // The Tab key indents in a code editor, which says how to leave it. The walk cannot go on from there.
            isInEditor = appChecks.closest(element, '.monaco-editor') !== null;
            if (isInEditor) return { problems, isDone: true };
            problems.push(`the Tab key does not leave this part of the page (2.1.2): ${appChecks.describe(element)}`);
            return { problems, isDone: true };
        }
        visited.add(element);
        previous = { element, look: look(element) };
        return { problems, isDone: false };
    };
    /** The controls that Tab did not reach. Arrow keys move inside the widgets with several controls. */
    const finish = (isComplete: boolean) => {
        const widgets =
            '[role="tablist"], [role="radiogroup"], [role="toolbar"], [role="menu"], [role="menubar"], ' +
            '[role="listbox"], [role="grid"], [role="tree"]';
        const reached = [...visited];
        const last = reached.at(-1);
        const modal = last ? appChecks.modal(last) : null;
        /** Whether the arrow keys reach it from a control that Tab reached. */
        const isInReachedGroup = (element: HTMLElement) => {
            const widget = appChecks.closest(element, widgets);
            if (widget) return reached.some((other) => appChecks.closest(other, widgets) === widget);
            const isSameGroup = (other: Element) =>
                other instanceof HTMLInputElement &&
                element instanceof HTMLInputElement &&
                other.type === 'radio' &&
                element.name !== '' &&
                other.name === element.name &&
                other.form === element.form;
            return element.matches('[type="radio"]') && reached.some(isSameGroup);
        };
        // The popup may have closed when the focus left it.
        const unreached = (popup ? popupControls : appChecks.findAll(controls)).filter(
            (element) =>
                element !== end &&
                !visited.has(element) &&
                !element.matches(':disabled, [aria-disabled="true"]') &&
                !appChecks.closest(element, '[inert], [aria-hidden="true"]') &&
                (popup || !modal || appChecks.modal(element) === modal) &&
                !isInReachedGroup(element) &&
                (popup || appChecks.isVisible(element)),
        );
        end.remove();
        still.remove();
        return isComplete && !isInEditor
            ? unreached.map((element) => `the Tab key does not reach (2.1.1): ${appChecks.describe(element)}`)
            : [];
    };
    Object.assign(window, { appTabWalk: { step, finish } });
}

function findCutOff(): string[] {
    const { appChecks } = window as unknown as { appChecks: CheckTools };
    // An open dialog is often drawn outside `main`.
    const content = 'main, [role="main"], dialog, [role="dialog"], [role="alertdialog"]';
    const controls = 'a, button, input, select, textarea, [role="button"], [role="tab"]';
    /** What 1.4.10 lets scroll in two directions. */
    const twoDimensional = 'table, [role="table"], [role="grid"], pre, canvas, svg, video, iframe, .monaco-editor';
    // The same font differs by about 2 px between systems, so a small overflow is not reported (chosen).
    const limit = window.innerWidth + 15;
    const scrolls = (element: Element) => ['auto', 'scroll'].includes(getComputedStyle(element).overflowX);
    /** A box that scrolls a page or a panel, not a wide table or a row of tabs in it. */
    const isPage = (box: Element) =>
        box.matches('main, [role="main"], body, html') ||
        box.querySelector('main, h1') !== null ||
        box.scrollHeight > box.clientHeight + 1;
    const isOutside = ({ left, right }: DOMRect) => right > limit || left < -15;
    /** A text that does not wrap goes out of its box. One that ends with an ellipsis is shortened on purpose. */
    const hasTextOutside = (element: Element) =>
        getComputedStyle(element).textOverflow !== 'ellipsis' &&
        !scrolls(element) &&
        [...element.childNodes].some((node) => {
            if (node.nodeType !== Node.TEXT_NODE || !node.textContent?.trim()) return false;
            const range = document.createRange();
            range.selectNodeContents(node);
            return isOutside(range.getBoundingClientRect());
        });
    const failing = appChecks.findAll('*').filter((element) => {
        const outer = appChecks.parent(element);
        if (!outer || !appChecks.closest(outer, content)) return false;
        if (!appChecks.isVisible(element) || appChecks.closest(outer, twoDimensional)) return false;
        // Such as the slides of a carousel that wait outside the window.
        if (appChecks.closest(element, '[inert], [aria-hidden="true"]')) return false;
        // The icon of a control does not make it a graphic.
        if (!element.matches(controls) && element.querySelector(twoDimensional)) return false;
        if (!isOutside(element.getBoundingClientRect()) && !hasTextOutside(element)) return false;
        const isTwoDimensional = element.matches(twoDimensional);
        for (let box = appChecks.parent(element); box; box = appChecks.parent(box)) {
            // The ellipsis is on the box, and the text in an element inside it.
            const isShortened = getComputedStyle(box).textOverflow === 'ellipsis' && !element.matches(controls);
            if (isShortened && !isOutside(box.getBoundingClientRect())) return false;
            // It may make the page scroll, but not be cut off.
            if (isTwoDimensional && ['hidden', 'clip'].includes(getComputedStyle(box).overflowX)) return true;
            // The box around a wide table, or a row of tabs, scrolls by itself, if the window shows it. The page may not.
            const isAround = isTwoDimensional || !isPage(box);
            if (scrolls(box) && isAround && !isOutside(box.getBoundingClientRect())) return false;
        }
        return !isTwoDimensional;
    });
    const isInside = (element: Element, others: Element[]): boolean => {
        const outer = appChecks.parent(element);
        return outer !== null && (others.includes(outer) || isInside(outer, others));
    };
    return failing
        .filter((element) => !isInside(element, failing))
        .map((element) => `cut off in a narrow window (1.4.10): ${appChecks.describe(element)}`);
}

// biome-ignore lint/suspicious/noExplicitAny: any function that runs in the page
type PageFunction = (...args: any[]) => unknown;
type Returned<F extends PageFunction> = Awaited<ReturnType<F>>;

/**
 * Checks the page that is open against WCAG 2.2 AA, as far as a browser can tell: the rules of axe, that the Tab key
 * reaches each control, shows where it is and does not get trapped, and that nothing is cut off at a width of 320 pixels.
 * Returns the problems. It presses Tab, and gives the window its size back. An open popup is checked with Tab in place of
 * the page, unless it closes when the size of the window changes.
 */
export async function findAccessibilityProblems(page: CheckedPage): Promise<string[]> {
    const run = async <F extends PageFunction>(callback: F, ...args: Parameters<F>): Promise<Returned<F>> =>
        (await page.evaluate(`(${callback})(...${JSON.stringify(args)})`)) as Returned<F>;

    await run(installTools);
    // An error or sign-in page would pass in place of the page to check.
    if (!(await run(hasMainContent))) return ['the page shows nothing in a `main` landmark: did it open?'];
    await page.evaluate(axe.source);
    const problems = await run(runAxe, WCAG_TAGS);

    const size = page.viewportSize();
    if (size) {
        await page.setViewportSize({ width: NARROW_WIDTH, height: size.height });
        await run(waitUntilStill, STILL_AFTER, STILL_LIMIT);
        problems.push(...(await run(findCutOff)));
        await page.setViewportSize(size);
        await run(waitUntilStill, STILL_AFTER, STILL_LIMIT);
    }

    // Last: it moves the focus, which closes a popup.
    await run(startTabWalk);
    let isDone = false;
    for (let stop = 0; stop < MAX_TAB_STOPS && !isDone; stop++) {
        await page.keyboard.press('Tab');
        const step = (await page.evaluate('window.appTabWalk.step()')) as { problems: string[]; isDone: boolean };
        problems.push(...step.problems);
        isDone = step.isDone;
    }
    problems.push(...((await page.evaluate(`window.appTabWalk.finish(${isDone})`)) as string[]));
    return problems;
}
