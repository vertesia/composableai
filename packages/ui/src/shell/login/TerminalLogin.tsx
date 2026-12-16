import { useUITranslation } from '@vertesia/ui/i18n';
import { useContext } from 'react';
import { BrandingContext } from '../BrandedLoadingIndicator';
import { SignInPageShell } from './SignInPageShell';

const UPGRADE_COMMAND = 'npm install -g @vertesia/cli';

/**
 * The `/cli` page. CLI releases that predate OAuth sign-in open it to receive a token on a loopback port; that login
 * handed a full user token to a program on the user's machine and is retired. The page now only tells those users to
 * upgrade: it mints nothing and sends nothing to the loopback, and the STS refuses the request older pages make.
 */
export function TerminalLogin() {
    const brand = useContext(BrandingContext);
    const { t } = useUITranslation();

    return (
        <div className="fixed inset-0 overflow-y-auto bg-background text-foreground">
            <SignInPageShell
                lightLogo={brand.logo?.light}
                darkLogo={brand.logo?.dark ?? brand.logo?.light}
                logoAlt={brand.logo?.alt ?? brand.name}
                footer={brand.copy?.footer}
            >
                <div className="w-full max-w-xl space-y-4 rounded-lg border border-border bg-card p-6 text-card-foreground shadow-sm">
                    <h1 className="text-xl font-semibold">{t('login.terminal.upgradeTitle')}</h1>
                    <p className="text-base text-muted">{t('login.terminal.upgradeDescription')}</p>
                    <pre className="overflow-x-auto rounded-md bg-muted p-3 text-sm">
                        <code>{UPGRADE_COMMAND}</code>
                    </pre>
                    <p className="text-sm text-muted">{t('login.terminal.upgradeThenRetry')}</p>
                </div>
            </SignInPageShell>
        </div>
    );
}
