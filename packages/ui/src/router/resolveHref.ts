import { withMountBasename } from './path';
import type { RouterContext } from './Router';

/**
 * The browser URL that navigating to the internal `path` from `ctx` reaches, for an `<a href>` that must agree
 * with the router (hover, middle-click, open in new tab): the nested routers' base paths, the tenant sticky
 * params (a/p) and the served `<base href>` mount.
 *
 * `nested: false` takes `path` as already app-absolute (top-level or native navigation).
 */
export function resolveRouterHref(
    ctx: RouterContext,
    path: string,
    { nested = true, stickyParams = true }: { nested?: boolean; stickyParams?: boolean } = {},
): string {
    const routed = nested ? (ctx.resolvePath?.(path) ?? ctx.router.resolvePath(path)) : path;
    return withMountBasename(stickyParams ? ctx.router.getTopRouter().navigator.addStickyParams(routed) : routed);
}
