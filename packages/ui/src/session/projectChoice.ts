import type { ProjectSelection } from '@vertesia/common';
import { Env } from '@vertesia/ui/env';
import { mountRootUrl } from './auth/domainRouting';
import { setTabScopeSelection } from './scopeSelection';

/** What the user picked. No project means the account alone, which only an account without projects offers. */
export interface ProjectChoice {
    accountId: string;
    projectId?: string;
}

/**
 * Load the application in the chosen project, where STS checks the access again. The page the user asked for is kept,
 * unless its project is unavailable: its path then belongs to that project, so the home of the chosen one opens.
 */
export function openChosenProject({ accountId, projectId }: ProjectChoice, reason: ProjectSelection['reason']): void {
    Env.logger.info('Project picker completed', {
        vertesia: { event: 'project_picker_completed', reason, account_id: accountId, project_id: projectId },
    });
    // Clears an older project of an account that is opened alone. Only this tab: the sign-in that opens the project also
    // makes it the default for new tabs, once it says which user this is.
    setTabScopeSelection(accountId, projectId);
    const url = reason === 'requested_unavailable' ? mountRootUrl() : new URL(window.location.href);
    url.searchParams.set('a', accountId);
    if (projectId) url.searchParams.set('p', projectId);
    else url.searchParams.delete('p');
    // A hash alone does not make `replace` load the page, so put the address first and reload.
    window.history.replaceState(window.history.state, '', url);
    window.location.reload();
}
