// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { LastSelectedAccountId_KEY, LastSelectedProjectId_KEY } from './constants';
import {
    claimScopeSelections,
    forgetRejectedScopeSelection,
    forgetTabScopeSelection,
    readScopeSelection,
    rememberScopeSelection,
} from './scopeSelection';

vi.mock('@vertesia/ui/env', () => ({
    Env: { endpoints: { sts: 'https://sts.test', studio: 'https://studio.test' } },
}));

/** What a project switch in another tab leaves in the shared store. */
function selectInOtherTab(accountId: string, projectId: string) {
    localStorage.setItem(LastSelectedAccountId_KEY, accountId);
    localStorage.setItem(`${LastSelectedProjectId_KEY}-${accountId}`, projectId);
}

describe('scope selection', () => {
    beforeEach(() => {
        localStorage.clear();
        sessionStorage.clear();
    });

    it("keeps this tab's scope when another tab selects a different project", () => {
        rememberScopeSelection('account-1', 'project-a');
        selectInOtherTab('account-1', 'project-b');

        expect(readScopeSelection()).toEqual({ accountId: 'account-1', projectId: 'project-a' });
    });

    it("keeps this tab's account when another tab selects a different account", () => {
        rememberScopeSelection('account-1', 'project-a');
        selectInOtherTab('account-2', 'project-c');

        expect(readScopeSelection()).toEqual({ accountId: 'account-1', projectId: 'project-a' });
    });

    it('seeds a tab without its own scope from the last selection in any tab', () => {
        selectInOtherTab('account-1', 'project-b');

        expect(readScopeSelection()).toEqual({ accountId: 'account-1', projectId: 'project-b' });
    });

    it("uses the account's last project when asked for an account other than the tab's", () => {
        rememberScopeSelection('account-1', 'project-a');
        selectInOtherTab('account-2', 'project-c');

        expect(readScopeSelection('account-2')).toEqual({ accountId: 'account-2', projectId: 'project-c' });
    });

    it("does not borrow another tab's project for a tab scoped to the account only", () => {
        rememberScopeSelection('account-1');
        selectInOtherTab('account-1', 'project-b');

        expect(readScopeSelection()).toEqual({ accountId: 'account-1', projectId: undefined });
    });

    it('falls back to the last selection once the tab scope is forgotten', () => {
        rememberScopeSelection('account-1', 'project-a');
        selectInOtherTab('account-1', 'project-b');
        forgetTabScopeSelection();

        expect(readScopeSelection()).toEqual({ accountId: 'account-1', projectId: 'project-b' });
    });

    it('forgets a rejected project from the tab and the defaults', () => {
        rememberScopeSelection('account-1', 'project-a');
        forgetRejectedScopeSelection('account-1', 'project-a');

        expect(readScopeSelection()).toEqual({ accountId: undefined, projectId: undefined });
    });

    it("keeps the tab's scope when another tab's project is rejected", () => {
        rememberScopeSelection('account-1', 'project-a');
        forgetRejectedScopeSelection('account-1', 'project-b');

        expect(readScopeSelection()).toEqual({ accountId: 'account-1', projectId: 'project-a' });
    });

    describe('per user', () => {
        it('keeps a selection for the user who made it', () => {
            claimScopeSelections('user-1');
            rememberScopeSelection('account-1', 'project-a');
            claimScopeSelections('user-1');

            expect(readScopeSelection()).toEqual({ accountId: 'account-1', projectId: 'project-a' });
        });

        it("drops every selection of another user, from this tab and from the browser's defaults", () => {
            claimScopeSelections('user-1');
            selectInOtherTab('account-2', 'project-c');
            rememberScopeSelection('account-1', 'project-a');
            localStorage.setItem('unrelated', 'kept');
            claimScopeSelections('user-2');

            expect(readScopeSelection()).toEqual({ accountId: undefined, projectId: undefined });
            expect(readScopeSelection('account-2')).toEqual({ accountId: 'account-2', projectId: undefined });
            expect(localStorage.getItem('unrelated')).toBe('kept');
        });

        it("reads the new user's selection in a tab that another user left open", () => {
            claimScopeSelections('user-1');
            rememberScopeSelection('account-1', 'project-a');
            // user-2 signed in and chose a project in another tab.
            localStorage.setItem('composableai.lastSelectedUser', 'user-2');
            selectInOtherTab('account-2', 'project-c');
            claimScopeSelections('user-2');

            expect(readScopeSelection()).toEqual({ accountId: 'account-2', projectId: 'project-c' });
        });

        it("leaves the new user's defaults alone in a tab that another user left open", () => {
            claimScopeSelections('user-1');
            // user-2 signed in and chose a project in another tab.
            localStorage.setItem('composableai.lastSelectedUser', 'user-2');
            selectInOtherTab('account-1', 'project-c');
            rememberScopeSelection('account-1', 'project-a');
            expect(readScopeSelection()).toEqual({ accountId: 'account-1', projectId: 'project-a' });

            claimScopeSelections('user-2');
            expect(readScopeSelection()).toEqual({ accountId: 'account-1', projectId: 'project-c' });
        });

        it('gives a selection stored before users were recorded to the first user who signs in', () => {
            selectInOtherTab('account-1', 'project-a');
            claimScopeSelections('user-1');
            expect(readScopeSelection()).toEqual({ accountId: 'account-1', projectId: 'project-a' });

            claimScopeSelections('user-2');
            expect(readScopeSelection()).toEqual({ accountId: undefined, projectId: undefined });
        });
    });
});
