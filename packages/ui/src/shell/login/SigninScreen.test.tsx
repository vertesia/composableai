import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Button } from '@vertesia/ui/core';
import { Env } from '@vertesia/ui/env';
import {
    CredentialError,
    FederatedSignInRequiredError,
    FederatedSignOutIncompleteError,
    openChosenProject,
    ProjectSelectionRequiredError,
    RequestedScopeUnavailableError,
} from '@vertesia/ui/session';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type SignInScreenViewProps, SigninScreen } from './SigninScreen';

const session = {
    isLoading: false,
    user: undefined as { name: string } | undefined,
    authError: undefined as Error | undefined,
    signOut: vi.fn(),
    logout: vi.fn(),
    // The real one starts the app's sign-in first; what follows is covered by UserSession's tests.
    signInFederated: async () => {
        await Env.federation?.signIn?.();
    },
};
vi.mock('@vertesia/ui/session', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@vertesia/ui/session')>()),
    useUserSession: () => session,
    useUXTracking: () => ({ trackEvent: vi.fn() }),
    openChosenProject: vi.fn(),
}));
vi.mock('./signInUtils', async (importOriginal) => ({
    ...(await importOriginal<typeof import('./signInUtils')>()),
    resetSignInState: vi.fn().mockResolvedValue(undefined),
}));

function CustomSignIn({ flow, onUseDifferentAccount, notice }: SignInScreenViewProps) {
    return (
        <main>
            <h1>My application login</h1>
            <p>Mode: {flow.mode}</p>
            <Button onClick={() => flow.onProceedFromEmail('person@example.com')}>Continue with email</Button>
            <Button onClick={onUseDifferentAccount}>Change identity</Button>
            {notice}
        </main>
    );
}

describe('custom sign-in presentation', () => {
    beforeEach(() => {
        Env.init({
            version: '1.0.0',
            isLocalDev: true,
            isDocker: false,
            type: 'development',
            name: 'Test application',
            endpoints: {
                studio: 'https://studio.example.test',
                zeno: 'https://store.example.test',
                sts: 'https://sts.example.test',
            },
        });
        session.isLoading = false;
        session.user = undefined;
        session.authError = undefined;
        session.signOut.mockClear();
        localStorage.clear();
        sessionStorage.clear();
        history.replaceState({}, '', '/app/deep-link');
    });
    afterEach(cleanup);

    it('replaces the complete page and drives the existing flow while preserving the return path', () => {
        const view = render(<SigninScreen preservePath View={CustomSignIn} />);
        expect(view.container.firstElementChild?.tagName).toBe('MAIN');
        expect(screen.queryByText('Privacy Policy')).toBeNull();
        expect(screen.getByText('Mode: email')).toBeTruthy();
        fireEvent.click(screen.getByRole('button', { name: 'Continue with email' }));
        expect(screen.getByText('Mode: providers')).toBeTruthy();
        expect(window.location.pathname).toBe('/app/deep-link');
    });

    it('keeps session gating in shared code for custom views', () => {
        session.isLoading = true;
        const view = render(<SigninScreen preservePath View={CustomSignIn} />);
        expect(screen.queryByText('My application login')).toBeNull();
        session.isLoading = false;
        view.rerender(<SigninScreen preservePath View={CustomSignIn} />);
        expect(screen.getByText('My application login')).toBeTruthy();
        session.user = { name: 'Signed-in user' };
        view.rerender(<SigninScreen preservePath View={CustomSignIn} />);
        expect(screen.queryByText('My application login')).toBeNull();
    });

    it('retains allowed-path and transient-error suppression for custom views', () => {
        const view = render(<SigninScreen allowedPrefix="/app/" View={CustomSignIn} />);
        expect(screen.queryByText('My application login')).toBeNull();
        session.authError = new Error('Transient failure');
        view.rerender(<SigninScreen suppressAuthErrorPrefix="/app/" View={CustomSignIn} />);
        expect(screen.queryByText('My application login')).toBeNull();
    });

    it('exposes dedicated recovery modes and working identity reset even on a suppressed path', async () => {
        session.authError = new CredentialError('Expired credential', 'https://sts.example.test');
        render(<SigninScreen preservePath suppressAuthErrorPrefix="/app/" View={CustomSignIn} />);
        expect(await screen.findByText('Mode: credentialFailure')).toBeTruthy();
        fireEvent.click(screen.getByRole('button', { name: 'Change identity' }));
        await waitFor(() => expect(session.signOut).toHaveBeenCalledOnce());
        expect(screen.getByText('Mode: email')).toBeTruthy();
    });

    it.each(['several_available', 'requested_unavailable'] as const)(
        'lets the user choose a project (%s)',
        async (reason) => {
            const selection = {
                reason,
                accounts: [{ id: 'a1', name: 'Acme', projects: [{ id: 'p1', name: 'Contracts' }] }],
            };
            const sts = 'https://sts.example.test';
            session.authError =
                reason === 'several_available'
                    ? new ProjectSelectionRequiredError(sts, selection)
                    : new RequestedScopeUnavailableError(sts, 'a1', 'gone', undefined, undefined, selection);
            render(<SigninScreen preservePath />);
            fireEvent.click(await screen.findByRole('button', { name: 'Continue' }));
            expect(openChosenProject).toHaveBeenLastCalledWith({ accountId: 'a1', projectId: 'p1' }, reason);
        },
    );

    it('drops the selection when another user has to choose', async () => {
        const choiceOf = (name: string) =>
            new ProjectSelectionRequiredError('https://sts.example.test', {
                reason: 'several_available',
                accounts: [{ id: name, name, projects: [{ id: `${name}-project`, name: `${name} project` }] }],
            });
        session.authError = choiceOf('First');
        const view = render(<SigninScreen preservePath />);
        expect((await screen.findByRole('button', { name: 'Project' })).textContent).toContain('First project');

        session.authError = choiceOf('Second');
        view.rerender(<SigninScreen preservePath />);
        fireEvent.click(await screen.findByRole('button', { name: 'Continue' }));
        expect(openChosenProject).toHaveBeenLastCalledWith(
            { accountId: 'Second', projectId: 'Second-project' },
            'several_available',
        );
    });

    it('keeps the recovery page when the server sends no choices', async () => {
        session.authError = new RequestedScopeUnavailableError('https://sts.example.test', 'a1', 'gone');
        render(<SigninScreen preservePath />);
        expect(await screen.findByRole('alert')).toBeTruthy();
        expect(screen.queryByRole('button', { name: 'Project' })).toBeNull();
    });

    it('loads the page again when the user continues without the refused project, also with a hash', async () => {
        const recoveryUrl = `${window.location.origin}/app/deep-link#details`;
        history.replaceState({}, '', '/app/deep-link?a=a1&p=gone#details');
        const error = new RequestedScopeUnavailableError('https://sts.example.test', 'a1', 'gone');
        error.selectorSource = 'url';
        error.recoveryUrl = recoveryUrl;
        session.authError = error;
        const replaceState = vi.spyOn(window.history, 'replaceState');
        const reload = vi.fn();
        vi.stubGlobal('location', Object.assign(new URL(window.location.href), { reload }));
        try {
            render(<SigninScreen preservePath />);
            fireEvent.click(await screen.findByRole('button', { name: /^Continue/ }));
            expect(replaceState).toHaveBeenLastCalledWith(expect.anything(), '', recoveryUrl);
            expect(reload).toHaveBeenCalledOnce();
        } finally {
            vi.unstubAllGlobals();
            replaceState.mockRestore();
        }
    });

    it('continues to render the default page when no override is supplied', () => {
        render(<SigninScreen preservePath />);
        expect(screen.queryByText('My application login')).toBeNull();
        expect(screen.getByRole('link', { name: /privacy policy/i })).toBeTruthy();
    });
});

describe('federated sign-in page', () => {
    const signIn = vi.fn();
    beforeEach(() => {
        signIn.mockReset();
        Env.init({
            version: '1.0.0',
            isLocalDev: true,
            isDocker: false,
            type: 'development',
            name: 'Test application',
            endpoints: {
                studio: 'https://studio.example.test',
                zeno: 'https://store.example.test',
                sts: 'https://sts.example.test',
            },
            federation: { getToken: vi.fn(), signIn },
        });
        session.isLoading = false;
        session.user = undefined;
        session.authError = undefined;
        sessionStorage.clear();
    });
    afterEach(cleanup);

    it("hands off to the app's sign-in after a sign-out instead of Vertesia's steps", () => {
        render(<SigninScreen preservePath />);
        // No email step, provider list or tenant lookup: only the app's own sign-in.
        expect(screen.queryByRole('textbox')).toBeNull();
        fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
        expect(signIn).toHaveBeenCalledOnce();
    });

    it('shows a refusal with a way to sign in again, without starting it', () => {
        session.authError = new FederatedSignInRequiredError(new Error('invalid_grant'), true);
        render(<SigninScreen preservePath />);
        expect(screen.getByText('Access refused')).toBeTruthy();
        expect(signIn).not.toHaveBeenCalled();
        fireEvent.click(screen.getByRole('button', { name: 'Sign in again' }));
        expect(signIn).toHaveBeenCalledOnce();
    });

    it('offers a retry, not a sign-in, when the exchange failed for another reason', () => {
        session.authError = new Error('Service unavailable');
        render(<SigninScreen preservePath />);
        expect(screen.getByText('Sign-in could not complete')).toBeTruthy();
        expect(screen.queryByRole('button', { name: 'Sign in' })).toBeNull();
        expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
    });

    it('offers to sign out again, not to sign in, when the app could not end its session', () => {
        session.logout.mockClear();
        session.authError = new FederatedSignOutIncompleteError(new Error('HTTP 503'));
        render(<SigninScreen preservePath />);
        expect(screen.getByText('Sign-out not confirmed')).toBeTruthy();
        expect(screen.queryByRole('button', { name: 'Sign in' })).toBeNull();
        fireEvent.click(screen.getByRole('button', { name: 'Sign out again' }));
        expect(session.logout).toHaveBeenCalledOnce();
        expect(signIn).not.toHaveBeenCalled();
    });
});
