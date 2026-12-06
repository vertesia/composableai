import { buttonVariants } from '@vertesia/ui/core';
import { useUITranslation } from '@vertesia/ui/i18n';
import { NavLink } from './Nav';
import { type RouteMatch, useRouterContext } from './Router';

export function Route404Component() {
    const ctx = useRouterContext();
    const { t } = useUITranslation();
    // A 404 matches no segment, so `matchedRoutePath` is always "/": report the path the browser asked for.
    const path = ctx.location?.pathname ?? ctx.matchedRoutePath;
    return (
        <div className="text-center pt-32 px-4">
            <h1 className="text-3xl font-bold text-destructive">404</h1>
            <p className="text-2xl">{t('layout.pageNotFound')}</p>
            <p className="mt-2 text-sm text-muted wrap-break-word">{t('layout.noPageAtPath', { path })}</p>
            <NavLink href="/" topLevelNav className={buttonVariants({ variant: 'outline', className: 'mt-6' })}>
                {t('layout.goHome')}
            </NavLink>
        </div>
    );
}

export function createRoute404(): RouteMatch {
    return {
        params: {},
        matchedSegments: [],
        state: null,
        value: {
            path: 'virtual:404',
            Component: () => <Route404Component />,
        },
    };
}
