import { cleanup, render, waitFor } from '@testing-library/react';
import { type AuthTokenPayload, PrincipalType } from '@vertesia/common';
import { Env } from '@vertesia/ui/env';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { generateAuthState } from './auth/authState';
import { getComposableToken, ProjectSelectionRequiredError } from './auth/composable';
import { claimScopeSelections, readScopeSelection, rememberScopeSelection } from './scopeSelection';
import { useUserSession } from './UserSession';
import { UserSessionProvider } from './UserSessionProvider';

vi.mock('./auth/composable', async (original) => ({
    ...(await original<typeof import('./auth/composable')>()),
    getComposableToken: vi.fn(),
}));

const sts = 'https://sts.example.test';

afterEach(() => {
    cleanup();
    vi.clearAllMocks();
    window.history.replaceState(null, '', '/');
    sessionStorage.clear();
    localStorage.clear();
});

function claims(sub: string, projectId = 'granted'): AuthTokenPayload {
    return {
        sub,
        name: 'Test User',
        type: PrincipalType.User,
        iss: sts,
        aud: sts,
        apps: [],
        accounts: [],
        account_roles: [],
        account: { id: 'account', name: 'Account' },
        project: { id: projectId, name: 'Project', account: 'account' },
        exp: Math.floor(Date.now() / 1000) + 3600,
    };
}

/** Load a page to which the sign-in service returned `sub`. */
function signInAs(sub: string, options: { projectPicker: boolean; offerProjectChoice?: boolean; path?: string }) {
    Env.init({
        name: 'test',
        version: '1',
        type: 'production',
        isLocalDev: false,
        isDocker: false,
        endpoints: { studio: 'https://api.example.test', zeno: 'https://api.example.test', sts },
        projectPicker: options.projectPicker,
    });
    window.history.replaceState(null, '', options.path ?? '/');
    const url = new URL(window.location.href);
    url.hash = `token=e30.${btoa(JSON.stringify({ sub }))}.signature&state=${generateAuthState()}`;
    window.history.replaceState(null, '', url);
    function Probe() {
        const { user, authError } = useUserSession();
        return <span>{authError ? authError.name : user?.name}</span>;
    }
    return render(
        <UserSessionProvider offerProjectChoice={options.offerProjectChoice}>
            <Probe />
        </UserSessionProvider>,
    );
}

function grantToken(sub: string) {
    const token = claims(sub);
    const rawToken = `e30.${btoa(JSON.stringify(token))}.signature`;
    vi.mocked(getComposableToken).mockResolvedValue({ rawToken, token, error: false });
}

const request = () => {
    const [accountId, projectId, , , , options] = vi.mocked(getComposableToken).mock.calls[0];
    return { accountId, projectId, offer: options?.offerProjectSelection };
};

describe('sign-in with the project picker', () => {
    it('opens the last project of the same user, and offers the choice', async () => {
        claimScopeSelections('user-1');
        rememberScopeSelection('account', 'last');
        grantToken('user-1');
        const view = signInAs('user-1', { projectPicker: true });

        await view.findByText('Test User');
        expect(request()).toEqual({ accountId: 'account', projectId: 'last', offer: true });
        expect(readScopeSelection()).toEqual({ accountId: 'account', projectId: 'granted' });
    });

    it("never asks for another user's last project", async () => {
        claimScopeSelections('user-1');
        rememberScopeSelection('account', 'last');
        grantToken('user-2');
        const view = signInAs('user-2', { projectPicker: true });

        await view.findByText('Test User');
        expect(request()).toEqual({ accountId: undefined, projectId: undefined, offer: true });
    });

    it('keeps the project that the address names, whoever signs in', async () => {
        claimScopeSelections('user-1');
        grantToken('user-2');
        const view = signInAs('user-2', { projectPicker: true, path: '/?a=account&p=named' });

        await view.findByText('Test User');
        expect(request()).toEqual({ accountId: 'account', projectId: 'named', offer: true });
    });

    it('hands the choice to the sign-in page', async () => {
        const accounts = [{ id: 'account', name: 'Account', projects: [] }];
        vi.mocked(getComposableToken).mockRejectedValue(
            new ProjectSelectionRequiredError(sts, { reason: 'several_available', accounts }),
        );
        const view = signInAs('user-1', { projectPicker: true });
        expect(await view.findByText('ProjectSelectionRequiredError')).toBeTruthy();
    });

    it('neither offers the choice nor remembers the default project on a page with its own choice', async () => {
        grantToken('user-1');
        const view = signInAs('user-1', { projectPicker: true, offerProjectChoice: false });

        await view.findByText('Test User');
        expect(request().offer).toBe(false);
        expect(readScopeSelection()).toEqual({ accountId: undefined, projectId: undefined });
    });

    it('changes nothing when it is off', async () => {
        claimScopeSelections('user-1');
        rememberScopeSelection('account', 'last');
        grantToken('user-2');
        const view = signInAs('user-2', { projectPicker: false });

        await view.findByText('Test User');
        expect(request()).toEqual({ accountId: 'account', projectId: 'last', offer: false });
        await waitFor(() => expect(readScopeSelection()).toEqual({ accountId: 'account', projectId: 'granted' }));
    });
});
