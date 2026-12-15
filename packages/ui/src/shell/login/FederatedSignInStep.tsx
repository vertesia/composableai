import { useUITranslation } from '@vertesia/ui/i18n';
import { FederatedSignInRequiredError, FederatedSignOutIncompleteError, useUserSession } from '@vertesia/ui/session';
import { useState } from 'react';
import { SignInStepButton, SignInStepHeader, SignInStepLayout } from './SignInPrimitives';

interface FederatedSignInStepProps {
    /** Why the user is not signed in; none after a sign-out. */
    error?: Error;
}

/**
 * The signed-out page of an app that signs users in with its own identity provider (`Env.federation`). Its button
 * hands off to the app's sign-in; Vertesia's own sign-in steps are never shown. The app's sign-in was already
 * started automatically when the session ended, unless one had started moments before, so this page stays until
 * the user acts and cannot loop.
 */
export function FederatedSignInStep({ error }: FederatedSignInStepProps) {
    const { t } = useUITranslation();
    const session = useUserSession();
    const [starting, setStarting] = useState(false);
    const signInError = error instanceof FederatedSignInRequiredError ? error : undefined;
    const refused = signInError?.refused === true;
    const signOutIncomplete = error instanceof FederatedSignOutIncompleteError;
    // An outage or a misconfiguration is not a sign-out: signing in again would not help.
    const failed = error !== undefined && signInError === undefined && !signOutIncomplete;

    if (signOutIncomplete) {
        return (
            <SignInStepLayout centered>
                <SignInStepHeader
                    title={t('auth.federated.signOutIncompleteTitle')}
                    body={t('auth.federated.signOutIncomplete')}
                    variant="destructive"
                />
                <SignInStepButton className="w-full" onClick={() => session.logout()}>
                    {t('auth.federated.signOutAgain')}
                </SignInStepButton>
            </SignInStepLayout>
        );
    }

    const title = refused
        ? t('auth.federated.refusedTitle')
        : failed
          ? t('auth.federated.errorTitle')
          : t('auth.federated.signedOutTitle');
    const body = refused
        ? t('auth.federated.refused')
        : failed
          ? t('auth.federated.error')
          : t('auth.federated.signedOut');

    return (
        <SignInStepLayout centered>
            <SignInStepHeader title={title} body={body} variant={refused || failed ? 'destructive' : 'info'} />
            {failed ? (
                <SignInStepButton className="w-full" onClick={() => window.location.reload()}>
                    {t('auth.federated.retry')}
                </SignInStepButton>
            ) : (
                <SignInStepButton
                    className="w-full"
                    disabled={starting}
                    onClick={() => {
                        setStarting(true);
                        // A sign-in that completes in the page logs in from here; a redirect leaves the page.
                        void session.signInFederated().finally(() => setStarting(false));
                    }}
                >
                    {refused ? t('auth.federated.signInAgain') : t('auth.federated.signIn')}
                </SignInStepButton>
            )}
        </SignInStepLayout>
    );
}
