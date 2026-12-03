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

    it('forgets the secret of an earlier link when a sign-in starts from a page without one', () => {
        stashInviteLinkSecret(new URL('https://cloud.test/?a=account-1#invite=earlier'));
        stashInviteLinkSecret(new URL('https://cloud.test/?a=account-2'));

        expect(readInviteLinkSecret('https://cloud.test/?a=account-2')).toBeUndefined();
    });

    it('reads the secret from the URL when nothing was stashed', () => {
        expect(readInviteLinkSecret('https://cloud.test/#invite=from-fragment')).toBe('from-fragment');
        expect(readInviteLinkSecret('https://cloud.test/?invite=from-url')).toBe('from-url');
        expect(readInviteLinkSecret('https://cloud.test/')).toBeUndefined();
    });

    it('prefers the stashed secret and forgets it once cleared', () => {
        stashInviteLinkSecret(new URL('https://cloud.test/#invite=stashed'));

        expect(readInviteLinkSecret('https://cloud.test/?invite=from-url')).toBe('stashed');
        clearInviteLinkSecret();
        expect(readInviteLinkSecret('https://cloud.test/')).toBeUndefined();
    });

    it('removes the parameter from the fragment or the query, keeping the rest', () => {
        const inFragment = new URL('https://cloud.test/?a=1#invite=s&tab=x');
        stashInviteLinkSecret(inFragment);
        expect(inFragment.toString()).toBe('https://cloud.test/?a=1#tab=x');

        const inQuery = new URL('https://cloud.test/?invite=&a=1');
        stashInviteLinkSecret(inQuery);
        expect(inQuery.search).toBe('?a=1');
        expect(readInviteLinkSecret('https://cloud.test/')).toBeUndefined();
    });
});
