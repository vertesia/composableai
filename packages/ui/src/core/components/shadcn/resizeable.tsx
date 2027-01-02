import { useUITranslation } from '@vertesia/ui/i18n';
import { Minus } from 'lucide-react';
import * as React from 'react';
import * as ResizablePrimitive from 'react-resizable-panels';

import { useSingleClick } from '../../hooks/useSingleClick';
import { cn } from '../libs/utils';

/** Pixels. A hand that trembles during a click does not drag. */
const DRAG_DISTANCE = 4;

type ResizablePanelGroupProps = Omit<React.ComponentProps<typeof ResizablePrimitive.Group>, 'orientation'> & {
    direction?: 'horizontal' | 'vertical';
    orientation?: 'horizontal' | 'vertical';
};

function ResizablePanelGroup({
    className,
    direction = 'horizontal',
    orientation,
    disabled,
    ...props
}: ResizablePanelGroupProps) {
    const resolvedOrientation = orientation ?? direction;

    return (
        <ResizablePrimitive.Group
            data-slot="resizable-panel-group"
            data-panel-group-direction={resolvedOrientation}
            orientation={resolvedOrientation}
            className={cn(
                'flex h-full w-full data-[panel-group-direction=vertical]:flex-col',
                // The library allows one direction of scroll to a finger here, which also stops the zoom with two.
                // Disabled, there is nothing to drag: a finger scrolls both ways.
                disabled
                    ? '[touch-action:auto]! [&>[data-panel]>div]:[touch-action:auto]!'
                    : resolvedOrientation === 'horizontal'
                      ? '[touch-action:pan-y_pinch-zoom]! [&>[data-panel]>div]:[touch-action:pan-y_pinch-zoom]!'
                      : '[touch-action:pan-x_pinch-zoom]! [&>[data-panel]>div]:[touch-action:pan-x_pinch-zoom]!',
                className,
            )}
            disabled={disabled}
            {...props}
        />
    );
}

/**
 * react-resizable-panels v4 treats bare numeric sizes as **pixels**; earlier majors
 * (v3 and below) treated them as **percentages** of the group. Every call site in this
 * codebase passes percentage-intended numbers (e.g. `defaultSize={50}`), so coerce bare
 * numbers to percentage strings to preserve that contract after the v3→v4 upgrade.
 * Explicit unit strings ("300px", "50%", "10rem", ...) are passed through untouched.
 */
function toPercentSize(value: number | string | undefined): number | string | undefined {
    return typeof value === 'number' ? `${value}%` : value;
}

function ResizablePanel({
    defaultSize,
    minSize,
    maxSize,
    collapsedSize,
    ...props
}: React.ComponentProps<typeof ResizablePrimitive.Panel>) {
    return (
        <ResizablePrimitive.Panel
            data-slot="resizable-panel"
            defaultSize={toPercentSize(defaultSize)}
            minSize={toPercentSize(minSize)}
            maxSize={toPercentSize(maxSize)}
            collapsedSize={toPercentSize(collapsedSize)}
            {...props}
        />
    );
}

/**
 * Makes a click do what an arrow key does, for whoever cannot drag: each click widens the panel before the handle by a
 * step, and starts over from its smallest size. It goes through the keyboard of the library, which applies the limits of
 * the panels. Read the key when the pointer goes down: a hand that trembles moves the handle a little before the click.
 */
function getClickKey(handle: HTMLElement) {
    const isAtMax = Number(handle.getAttribute('aria-valuenow')) >= Number(handle.getAttribute('aria-valuemax'));
    if (isAtMax) return 'Home';
    return handle.getAttribute('aria-orientation') === 'horizontal' ? 'ArrowDown' : 'ArrowRight';
}

function pressKey(handle: HTMLElement, key: string) {
    handle.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
}

function ResizableHandle({
    withHandle,
    className,
    onPointerDownCapture,
    onClick,
    onDoubleClick,
    ...props
}: React.ComponentProps<typeof ResizablePrimitive.Separator> & {
    withHandle?: boolean;
}) {
    const { t } = useUITranslation();
    const singleClick = useSingleClick();
    const stopListening = React.useRef<() => void>(undefined);
    React.useEffect(() => () => stopListening.current?.(), []);
    return (
        <ResizablePrimitive.Separator
            data-slot="resizable-handle"
            aria-label={t('layout.resizePanel')}
            title={t('layout.resizeHint')}
            onPointerDownCapture={(event) => {
                singleClick.cancel();
                onPointerDownCapture?.(event);
                stopListening.current?.();
                if (event.button !== 0) return;
                const handle = event.currentTarget;
                const key = getClickKey(handle);
                const start = { x: event.clientX, y: event.clientY };
                const listeners = new AbortController();
                stopListening.current = () => listeners.abort();
                const options = { capture: true, signal: listeners.signal };
                const onPointerMove = (move: PointerEvent) => {
                    // A drag, even one that comes back.
                    if (Math.hypot(move.clientX - start.x, move.clientY - start.y) >= DRAG_DISTANCE) listeners.abort();
                };
                // Not the click: the library stops it once the pointer has moved, by a single pixel.
                const onPointerUp = () => {
                    listeners.abort();
                    singleClick.onClick({ detail: 1 }, () => pressKey(handle, key));
                };
                document.addEventListener('pointermove', onPointerMove, options);
                document.addEventListener('pointerup', onPointerUp, options);
                document.addEventListener('pointercancel', () => listeners.abort(), options);
            }}
            onClick={(event) => {
                onClick?.(event);
                // A click without a pointer, as from assistive technology.
                if (event.detail === 0) pressKey(event.currentTarget, getClickKey(event.currentTarget));
            }}
            onDoubleClick={(event) => {
                // The library puts the default size back.
                singleClick.cancel();
                onDoubleClick?.(event);
            }}
            className={cn(
                // 10 px wide (`after`), as the area where the library starts a drag with a mouse.
                // rtl-ok: after:left-1/2 + after:-translate-x-1/2 is symmetric centering
                'bg-muted focus-visible:ring-ring relative flex w-px items-center justify-center after:absolute after:inset-y-0 after:left-1/2 after:w-2.5 after:-translate-x-1/2 focus-visible:ring-1 focus-visible:ring-offset-1 focus-visible:outline-hidden aria-[orientation=horizontal]:h-px aria-[orientation=horizontal]:w-full aria-[orientation=horizontal]:after:inset-s-0 aria-[orientation=horizontal]:after:h-2.5 aria-[orientation=horizontal]:after:w-full aria-[orientation=horizontal]:after:translate-x-0 aria-[orientation=horizontal]:after:-translate-y-1/2 [&[aria-orientation=horizontal]>div]:rotate-90',
                className,
            )}
            {...props}
        >
            {withHandle && (
                <div className="z-10 flex size-4 items-center justify-center rounded-xs font-semibold">
                    <Minus className="size-4 rotate-90" />
                </div>
            )}
        </ResizablePrimitive.Separator>
    );
}

export { ResizableHandle, ResizablePanel, ResizablePanelGroup };
