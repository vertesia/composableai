import { afterEach, describe, expect, it } from 'vitest';
import { authReturnUrl } from './domainRouting';
import {
    clearInviteLinkSecret,
    readInviteLinkSecret,
    stashInviteLinkSecret,
    stashInviteLinkSecretFromPage,
} from './inviteLink';

describe('invitation link secret', () => {
    afterEach(() => {
        sessionStorage.clear();
        window.history.replaceState(null, '', '/');
    });

    it('keeps the secret out of the sign-in return URL and reads it back after the round-trip', () => {
        window.history.replaceState(null, '', '/?a=account-1#invite=link-secret');

        const returnUrl = authReturnUrl();
        expect(returnUrl.toString()).not.toContain('link-secret');
        expect(returnUrl.searchParams.get('a')).toBe('account-1');

        // The broker sends the browser back to the return URL, which no longer carries the secret.
        window.history.replaceState(null, '', returnUrl.pathname + returnUrl.search);
        expect(readInviteLinkSecret()).toBe('link-secret');
    });

    it('removes the secret from the address bar before an identity provider redirect', () => {
        window.history.replaceState(null, '', '/projects?a=account-1#invite=link-secret');

        stashInviteLinkSecretFromPage();

        expect(window.location.href).not.toContain('link-secret');
        expect(window.location.pathname + window.location.search).toBe('/projects?a=account-1');
        expect(readInviteLinkSecret()).toBe('link-secret');
    });

    it('keeps the stash for a retried sign-in on the same page', () => {
        window.history.replaceState(null, '', '/?a=account-1#invite=link-secret');
        stashInviteLinkSecretFromPage();

        // A second attempt starts from the page the first one left, without the secret.
        stashInviteLinkSecretFromPage();
        authReturnUrl();

        expect(readInviteLinkSecret()).toBe('link-secret');
    });

    it('never presents the secret stashed for another account', () => {
        stashInviteLinkSecret(new URL('https://cloud.test/?a=account-1#invite=for-account-1'));

        expect(readInviteLinkSecret('https://cloud.test/?a=account-2')).toBeUndefined();
        expect(readInviteLinkSecret('https://cloud.test/?a=account-1')).toBe('for-account-1');
        // A refused scope drops `a` before the user signs in again with another identity.
        expect(readInviteLinkSecret('https://cloud.test/')).toBe('for-account-1');
    });

    it("prefers the page's own link over a stashed secret", () => {
        stashInviteLinkSecret(new URL('https://cloud.test/?a=account-1#invite=earlier'));

        expect(readInviteLinkSecret('https://cloud.test/?a=account-1#invite=current')).toBe('current');
    });

    it('reads the secret from the URL when nothing was stashed', () => {
        expect(readInviteLinkSecret('https://cloud.test/#invite=from-fragment')).toBe('from-fragment');
        expect(readInviteLinkSecret('https://cloud.test/?invite=from-url')).toBe('from-url');
        expect(readInviteLinkSecret('https://cloud.test/')).toBeUndefined();
    });

    it('forgets the stashed secret once cleared', () => {
        stashInviteLinkSecret(new URL('https://cloud.test/?a=account-1#invite=stashed'));
        clearInviteLinkSecret();

        expect(readInviteLinkSecret('https://cloud.test/?a=account-1')).toBeUndefined();
    });

    it('removes only the parameter, and leaves a fragment without it as it is', () => {
        const inFragment = new URL('https://cloud.test/?a=1#invite=s&tab=x');
        stashInviteLinkSecret(inFragment);
        expect(inFragment.toString()).toBe('https://cloud.test/?a=1#tab=x');

        const inQuery = new URL('https://cloud.test/?invite=&a=1');
        stashInviteLinkSecret(inQuery);
        expect(inQuery.search).toBe('?a=1');

        const tab = new URL('https://cloud.test/analytics#cost');
        stashInviteLinkSecret(tab);
        expect(tab.hash).toBe('#cost');
    });
});
