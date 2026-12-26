// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openChosenProject } from './projectChoice';
import { readScopeSelection, rememberScopeSelection } from './scopeSelection';

vi.mock('@vertesia/ui/env', () => ({
    Env: { endpoints: { sts: 'https://sts.test', studio: 'https://studio.test' }, logger: { info: vi.fn() } },
}));

const page = 'https://studio.test/store/objects?tab=all&a=old&p=old#files';

describe('openChosenProject', () => {
    const reload = vi.fn();
    const replaceState = vi.fn();

    beforeEach(() => {
        localStorage.clear();
        sessionStorage.clear();
        vi.stubGlobal('location', { href: page, origin: 'https://studio.test', reload });
        vi.stubGlobal('history', { state: null, replaceState });
    });
    afterEach(() => {
        vi.unstubAllGlobals();
        vi.clearAllMocks();
    });

    const opened = () => new URL(String(replaceState.mock.lastCall?.[2]));

    it('opens the requested page in the chosen project in this tab', () => {
        openChosenProject({ accountId: 'a1', projectId: 'p1' }, 'several_available');

        expect(opened().href).toBe('https://studio.test/store/objects?tab=all&a=a1&p=p1#files');
        expect(reload).toHaveBeenCalledOnce();
        expect(readScopeSelection()).toEqual({ accountId: 'a1', projectId: 'p1' });
    });

    it('leaves the default for new tabs to the sign-in that identifies the user', () => {
        rememberScopeSelection('other-account', 'other-project');
        openChosenProject({ accountId: 'a1', projectId: 'p1' }, 'several_available');

        sessionStorage.clear();
        expect(readScopeSelection()).toEqual({ accountId: 'other-account', projectId: 'other-project' });
    });

    it('opens the home page when the requested project is unavailable', () => {
        openChosenProject({ accountId: 'a1', projectId: 'p1' }, 'requested_unavailable');

        expect(opened().pathname).toBe('/');
        expect(opened().search).toBe('?a=a1&p=p1');
    });

    it('opens an account without a project, and forgets its former project', () => {
        rememberScopeSelection('a1', 'gone');
        openChosenProject({ accountId: 'a1' }, 'several_available');

        expect(opened().searchParams.get('a')).toBe('a1');
        expect(opened().searchParams.has('p')).toBe(false);
        expect(readScopeSelection()).toEqual({ accountId: 'a1', projectId: undefined });
    });
});
