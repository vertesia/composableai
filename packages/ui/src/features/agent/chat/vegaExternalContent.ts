import type { View } from 'vega';
import type { EmbedOptions } from 'vega-embed';
import { holdCssUrls, isHeldUrl } from '../../../widgets/markdown/externalUrlPolicy';

type VegaModule = typeof import('vega');

export interface ChartUrlHandlers {
    /** Reports a URL the chart asked for and did not get, because it waits for the user. */
    onHeldUrl: (url: string) => void;
    /** Called before a new view of the chart reports its URLs. */
    onNewView: () => void;
    /** Opens the link of a mark the user clicked, which the frame of the chart cannot do. */
    onLink: (url: string) => void;
    /** Called when a tooltip was shown, moved or hidden. */
    onTooltip: () => void;
    /** Aborted when another chart replaces this one. */
    signal: AbortSignal;
}

/**
 * The vega-embed options that apply the external URL policy to a chart. Vega reads a URL from another host in
 * six places, and only the first goes through its loader:
 *
 * - data (`data.url`, lookups) and image marks;
 * - the `image` of a tooltip object, which vega-tooltip writes into an `<img>`;
 * - the `cursor` of a mark or of the view, which is assigned to the container's style as it is;
 * - the ready-made `image` a mark can carry in place of a `url`, which the SVG renderer writes as it is;
 * - the `fill` and `stroke` of a mark, which the SVG renderer writes as attributes, so `url()` loads there;
 * - the attributes of a parameter bound to an input, such as `src` with `"input": "image"`.
 *
 * The view also keeps the inputs of the chart from replacing its other elements (withoutElementBindings()).
 *
 * All of them can come from data or from an expression, so they are checked when Vega uses them, not in the spec.
 */
export function heldUrlEmbedOptions(
    vega: VegaModule,
    renderer: 'canvas' | 'svg',
    { onHeldUrl, onNewView, onLink, onTooltip, signal }: ChartUrlHandlers,
): Pick<EmbedOptions, 'renderer' | 'loader' | 'viewClass'> {
    const hold = (url: string): boolean => {
        if (!isHeldUrl(url)) return false;
        onHeldUrl(url);
        return true;
    };
    const holdCss = (css: string): boolean => {
        const held = holdCssUrls(css);
        held.heldUrls.forEach(onHeldUrl);
        return held.css !== css;
    };

    const base = vega.loader();
    const loader: HoldingLoader = {
        ...base,
        hold,
        holdCss,
        http: (url, options) => base.http(url, { ...options, signal }),
        sanitize: async (uri, options) => {
            const result = await base.sanitize(uri, options);
            // Vega asks for a link when the user clicks its mark, so it does not wait.
            if ((options as { context?: string } | undefined)?.context === 'href') {
                onLink(new URL(result.href, document.baseURI).href);
                throw new Error('The page opens the link');
            }
            if (hold(result.href)) throw new Error(`Waiting for the user to load ${result.href}`);
            return result;
        },
    };

    class HeldUrlView extends vega.View {
        constructor(...[runtime, options]: ConstructorParameters<typeof View>) {
            // Before the bindings, which are the first to report a URL.
            onNewView();
            super(withoutHeldBindings(withoutElementBindings(runtime), hold, holdCss), options);
        }

        initialize(...[container, bindings]: Parameters<View['initialize']>) {
            if (container instanceof HTMLElement) holdCursor(container.style, holdCss);
            return super.initialize(container, bindings);
        }

        /** Keeps the cursor on the chart's container, where it is checked, rather than on the page's body. */
        globalCursor() {
            return false;
        }

        tooltip(...args: Parameters<View['tooltip']>) {
            const [handler] = args;
            // Without an argument it returns the current handler; vega-view tells the two apart by count.
            if (!handler) return super.tooltip(...args);
            return super.tooltip((view, event, item, value) => {
                handler(view, event, item, withoutHeldImage(value, hold));
                onTooltip();
            });
        }
    }

    return {
        // The renderer is named in the agent's spec. Only these two are covered here.
        renderer: renderer === 'svg' ? registerHoldingSvgRenderer(vega) : 'canvas',
        loader,
        viewClass: HeldUrlView as typeof View,
    };
}

/** The loader is all that Vega hands to a renderer, so it also carries the checks of what bypasses it. */
type HoldingLoader = ReturnType<VegaModule['loader']> & {
    hold: (url: string) => boolean;
    holdCss: (css: string) => boolean;
};

type MarkItem = { fill?: unknown; stroke?: unknown; image?: { src?: unknown } } | null | undefined;

/** What Vega exports for its SVG renderer, which its types leave out. */
interface VegaSvgModules {
    SVGRenderer: new (
        loader: HoldingLoader,
    ) => {
        style(element: SVGElement, item: MarkItem): void;
        _update(definition: unknown, element: SVGElement, item: MarkItem): void;
    };
    renderModule(name: string): object | undefined;
    renderModule(name: string, module: object): void;
}

const HOLDING_SVG_RENDERER = 'svg-held-urls';

/** Adds to Vega an SVG renderer that draws a mark without the held URLs of its paint, and returns its name. */
function registerHoldingSvgRenderer(vega: VegaModule): 'svg' {
    const { SVGRenderer, renderModule } = vega as unknown as VegaSvgModules;
    if (!renderModule(HOLDING_SVG_RENDERER)) {
        class HoldingSvgRenderer extends SVGRenderer {
            private readonly hold: HoldingLoader['hold'];
            private readonly holdCss: HoldingLoader['holdCss'];

            constructor(loader: HoldingLoader) {
                super(loader);
                this.hold = loader.hold;
                this.holdCss = loader.holdCss;
            }

            _update(definition: unknown, element: SVGElement, item: MarkItem) {
                const src = item?.image?.src;
                const isHeld = src !== undefined && this.hold(String(src));
                const held = { image: { value: { ...item?.image, src: '' } }, url: { value: undefined } };
                super._update(definition, element, isHeld ? Object.create(item as object, held) : item);
            }

            style(element: SVGElement, item: MarkItem) {
                // As text, which is what the renderer writes: an array with one URL in it becomes that URL.
                const isHeld = (paint: unknown) => this.holdCss(String(paint));
                const held = {
                    ...(isHeld(item?.fill) ? { fill: { value: 'none' } } : {}),
                    ...(isHeld(item?.stroke) ? { stroke: { value: 'none' } } : {}),
                };
                super.style(element, Object.keys(held).length > 0 ? Object.create(item as object, held) : item);
            }
        }
        renderModule(HOLDING_SVG_RENDERER, { ...renderModule('svg'), renderer: HoldingSvgRenderer });
    }
    // vega-embed only types the names of Vega's own renderers.
    return HOLDING_SVG_RENDERER as 'svg';
}

function withoutHeldImage(value: unknown, hold: (url: string) => boolean): unknown {
    if (!value || typeof value !== 'object' || !('image' in value) || !hold(String(value.image))) return value;
    const { image: _image, ...rest } = value;
    return rest;
}

/** Makes `style.cursor = …`, which is how Vega sets the cursor, ignore a value with a held URL. */
function holdCursor(style: CSSStyleDeclaration, holdCss: (css: string) => boolean): void {
    Object.defineProperty(style, 'cursor', {
        configurable: true,
        get: () => style.getPropertyValue('cursor'),
        set: (value: unknown) => {
            if (!holdCss(String(value))) style.setProperty('cursor', String(value));
        },
    });
}

type Binding = Record<string, unknown>;

/**
 * The compiled spec with its inputs below the chart. A binding can name an `element` of the document by selector:
 * with an `input`, Vega empties that element to put the input there, and `body` would remove the chart itself;
 * without one, it reads the element's value.
 */
function withoutElementBindings<T>(runtime: T): T {
    const { bindings } = runtime as { bindings?: Binding[] };
    if (!bindings) return runtime;
    return {
        ...runtime,
        bindings: bindings
            .filter(({ element, input }) => !element || input != null)
            .map(({ element: _element, ...binding }) => binding),
    };
}

/** The compiled spec without the input attributes that would request a held URL. */
function withoutHeldBindings<T>(runtime: T, hold: (url: string) => boolean, holdCss: (css: string) => boolean): T {
    const { bindings } = runtime as { bindings?: Binding[] };
    if (!bindings) return runtime;
    const isHeld = (name: string, value: unknown) =>
        (name.toLowerCase() === 'src' && hold(String(value))) ||
        (name.toLowerCase() === 'style' && holdCss(String(value)));
    return {
        ...runtime,
        bindings: bindings.map((binding) =>
            Object.fromEntries(Object.entries(binding).filter(([name, value]) => !isHeld(name, value))),
        ),
    };
}
