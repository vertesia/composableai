// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { LastSelectedAccountId_KEY, LastSelectedProjectId_KEY } from '../constants';

const logger = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() };

vi.mock('@vertesia/ui/env', () => ({
    Env: {
        endpoints: { sts: 'https://sts.test', studio: 'https://studio.test' },
        logger,
    },
}));

vi.mock('./firebase', () => ({
    getFirebaseAuth: () => ({ currentUser: null }),
    getFirebaseAuthToken: vi.fn(),
}));

function unsignedJwt(payload: Record<string, unknown>): string {
    const encode = (value: string) => btoa(value).replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
    return `${encode(JSON.stringify({ alg: 'none', typ: 'JWT' }))}.${encode(JSON.stringify(payload))}.signature`;
}

describe('project choice of a sign-in', () => {
    const selection = {
        reason: 'several_available',
        accounts: [
            { id: 'account-1', name: 'Secret Account', projects: [{ id: 'project-a', name: 'Secret Project' }] },
        ],
    };
    const required = { errorCode: 'project_selection_required', message: '409 - Choose', project_selection: selection };

    function answer(status: number, body: unknown) {
        return vi
            .spyOn(globalThis, 'fetch')
            .mockImplementation(async () => new Response(JSON.stringify(body), { status }));
    }

    async function signIn(offerProjectSelection?: boolean) {
        const { getComposableToken } = await import('./composable');
        return getComposableToken('account-1', undefined, unsignedJwt({ sub: 'u1' }), true, false, {
            offerProjectSelection,
        }).then(
            () => undefined,
            (error: unknown) => error,
        );
    }

    beforeEach(() => {
        vi.restoreAllMocks();
        vi.resetModules();
        for (const log of Object.values(logger)) log.mockClear();
        localStorage.clear();
        sessionStorage.clear();
    });

    it.each([
        [true, true],
        [false, undefined],
        [undefined, undefined],
    ])('asks for the choices only when the page can show them (%s)', async (offer, sent) => {
        const fetchMock = answer(409, required);
        await signIn(offer);
        const init = fetchMock.mock.calls[0]?.[1];
        expect(JSON.parse(String(init?.body)).project_selection).toBe(sent);
    });

    it('reports the choices, and never logs the names they hold', async () => {
        answer(409, required);
        const error = await signIn(true);

        expect(error).toMatchObject({
            name: 'ProjectSelectionRequiredError',
            projectSelection: selection,
            accountId: 'account-1',
        });
        const logged = JSON.stringify(Object.values(logger).flatMap((log) => log.mock.calls));
        expect(logged).not.toContain('Secret');
    });

    it('does not take another 409 for a project choice', async () => {
        answer(409, { errorCode: 'ambiguous_identifier', message: 'Two accounts use this login' });
        expect(await signIn(true)).not.toMatchObject({ name: 'ProjectSelectionRequiredError' });
    });

    it.each([
        ['with the choices', { ...selection, reason: 'requested_unavailable' }],
        ['without them, from an older server', undefined],
    ])('reports an unavailable request %s', async (_name, choices) => {
        answer(403, {
            errorCode: 'requested_scope_unavailable',
            requested_scope: 'account',
            message: 'Unavailable',
            project_selection: choices,
        });
        const error = await signIn(true);
        expect(error).toMatchObject({ name: 'RequestedScopeUnavailableError' });
        expect((error as { projectSelection?: unknown }).projectSelection).toEqual(choices);
    });
});

describe('getComposableToken scope cache', () => {
    beforeEach(() => {
        vi.restoreAllMocks();
        vi.resetModules();
        localStorage.clear();
        sessionStorage.clear();
    });

    it('does not reuse a valid token from another project', async () => {
        const accountId = 'account-1';
        const projectA = 'project-a';
        const projectB = 'project-b';
        const expiry = Math.floor(Date.now() / 1000) + 3600;
        const token = (project: string) =>
            unsignedJwt({ exp: expiry, account: { id: accountId }, project: { id: project } });
        const response = (project: string) => new Response(JSON.stringify({ token: token(project) }), { status: 200 });
        const fetchMock = vi
            .spyOn(globalThis, 'fetch')
            .mockResolvedValueOnce(response(projectA))
            .mockResolvedValueOnce(response(projectB));

        const { getComposableToken } = await import('./composable');
        const first = await getComposableToken(accountId, projectA, 'central-auth-credential', true);
        const second = await getComposableToken(accountId, projectB, 'central-auth-credential');

        expect(first.token.project?.id).toBe(projectA);
        expect(second.token.project?.id).toBe(projectB);
        expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it('reuses a valid project token for an account-scoped request in the same account', async () => {
        const accountId = 'account-1';
        const projectId = 'project-a';
        const expiry = Math.floor(Date.now() / 1000) + 3600;
        const token = unsignedJwt({ exp: expiry, account: { id: accountId }, project: { id: projectId } });
        const fetchMock = vi
            .spyOn(globalThis, 'fetch')
            .mockResolvedValueOnce(new Response(JSON.stringify({ token }), { status: 200 }));

        const { getComposableToken } = await import('./composable');
        await getComposableToken(accountId, projectId, 'central-auth-credential', true);
        const accountScoped = await getComposableToken(accountId);

        expect(accountScoped.token.project?.id).toBe(projectId);
        expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('reuses a valid token for a global request', async () => {
        const expiry = Math.floor(Date.now() / 1000) + 3600;
        const token = unsignedJwt({
            exp: expiry,
            account: { id: 'account-1' },
            project: { id: 'project-a' },
        });
        const fetchMock = vi
            .spyOn(globalThis, 'fetch')
            .mockResolvedValueOnce(new Response(JSON.stringify({ token }), { status: 200 }));

        const { getComposableToken } = await import('./composable');
        await getComposableToken('account-1', 'project-a', 'central-auth-credential', true);
        const global = await getComposableToken();

        expect(global.token.account.id).toBe('account-1');
        expect(global.token.project?.id).toBe('project-a');
        expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('keeps its own project when another tab selects a different one', async () => {
        const accountId = 'account-1';
        const expiry = Math.floor(Date.now() / 1000) + 3600;
        const token = unsignedJwt({ exp: expiry, account: { id: accountId }, project: { id: 'project-a' } });
        const fetchMock = vi
            .spyOn(globalThis, 'fetch')
            .mockResolvedValueOnce(new Response(JSON.stringify({ token }), { status: 200 }));

        const { getComposableToken } = await import('./composable');
        await getComposableToken(accountId, 'project-a', 'central-auth-credential', true);
        // What another tab's project switch leaves behind in the shared store.
        localStorage.setItem(LastSelectedAccountId_KEY, accountId);
        localStorage.setItem(`${LastSelectedProjectId_KEY}-${accountId}`, 'project-b');
        const next = await getComposableToken();

        expect(next.token.project?.id).toBe('project-a');
        expect(fetchMock).toHaveBeenCalledTimes(1);
    });
});
