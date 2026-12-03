import { afterEach, describe, expect, it } from 'vitest';
import { authReturnUrl } from './domainRouting';
import { clearInviteLinkSecret, readInviteLinkSecret, stashInviteLinkSecret } from './inviteLink';

describe('invitation link secret', () => {
    afterEach(() => {
        sessionStorage.clear();
        window.history.replaceState(null, '', '/');
    });

    it('keeps the secret out of the sign-in return URL and reads it back after the round-trip', () => {
        window.history.replaceState(null, '', '/?a=account-1&invite=link-secret');

        const returnUrl = authReturnUrl();
        expect(returnUrl.searchParams.has('invite')).toBe(false);
        expect(returnUrl.searchParams.get('a')).toBe('account-1');

        // The broker sends the browser back to the return URL, which no longer carries the secret.
        window.history.replaceState(null, '', returnUrl.pathname + returnUrl.search);
        expect(readInviteLinkSecret()).toBe('link-secret');
    });

    it('reads the secret from the URL when nothing was stashed', () => {
        expect(readInviteLinkSecret('https://cloud.test/?invite=from-url')).toBe('from-url');
        expect(readInviteLinkSecret('https://cloud.test/')).toBeUndefined();
    });

    it('prefers the stashed secret and forgets it once cleared', () => {
        stashInviteLinkSecret(new URL('https://cloud.test/?invite=stashed'));

        expect(readInviteLinkSecret('https://cloud.test/?invite=from-url')).toBe('stashed');
        clearInviteLinkSecret();
        expect(readInviteLinkSecret('https://cloud.test/')).toBeUndefined();
    });

    it('drops an empty parameter without stashing it', () => {
        const url = new URL('https://cloud.test/?invite=&a=1');
        stashInviteLinkSecret(url);

        expect(url.search).toBe('?a=1');
        expect(readInviteLinkSecret('https://cloud.test/')).toBeUndefined();
    });
});
