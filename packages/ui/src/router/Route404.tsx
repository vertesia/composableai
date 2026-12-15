import { buttonVariants } from '@vertesia/ui/core';
import { useUITranslation } from '@vertesia/ui/i18n';
import type { ReactNode } from 'react';
import { NavLink } from './Nav';
import type { RouteMatch } from './Router';

export interface Route404ComponentProps {
    /** What was not found. Defaults to "There is no page at <path>". */
    message?: ReactNode;
}

/** The not-found page: shown for a path no route matches, and for an item that does not exist. */
export function Route404Component({ message }: Route404ComponentProps) {
    const { t } = useUITranslation();
    // The browser's own path: a nested router's location is relative to its mount, and a 404 matches no segment.
    const path = window.location.pathname;
    return (
        <div className="text-center pt-32 px-4">
            <h1 className="text-3xl font-bold text-destructive">404</h1>
            <p className="text-2xl">{t('layout.pageNotFound')}</p>
            <p className="mt-2 text-sm text-muted wrap-break-word">{message ?? t('layout.noPageAtPath', { path })}</p>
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
