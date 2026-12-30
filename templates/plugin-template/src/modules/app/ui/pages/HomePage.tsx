import { Env } from '@vertesia/ui/env';
import { useUITranslation } from '@vertesia/ui/i18n';
import { createHomePageState } from './HomePage.state';

export function HomePage() {
    const { t } = useUITranslation();
    const state = createHomePageState(Env.name);

    return (
        <div className="p-6 space-y-4">
            <h1 className="text-2xl font-semibold">{state.appName}</h1>
            <p className="text-muted">{t(state.guidanceKey)}</p>
        </div>
    );
}
