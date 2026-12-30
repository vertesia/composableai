import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ProjectSelection } from '@vertesia/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { axe } from 'vitest-axe';
import SignInProjectStep from './SignInProjectStep';

const projects = (...names: string[]) => names.map((name) => ({ id: name.toLowerCase(), name }));
const accounts: ProjectSelection['accounts'] = [
    { id: 'acme', name: 'Acme', projects: projects('Contracts', 'Invoices') },
    { id: 'globex', name: 'Globex', projects: [] },
    { id: 'initech', name: 'Initech', projects: projects('Research') },
];

function show(selection: Partial<ProjectSelection> = {}, props: Partial<Parameters<typeof SignInProjectStep>[0]> = {}) {
    const onChoose = vi.fn();
    const onUseDifferentAccount = vi.fn();
    const view = render(
        <SignInProjectStep
            selection={{ reason: 'several_available', accounts, ...selection }}
            onChoose={onChoose}
            onUseDifferentAccount={onUseDifferentAccount}
            {...props}
        />,
    );
    return { ...view, onChoose, onUseDifferentAccount };
}

const dropdown = (name: 'Account' | 'Project') => screen.getByRole<HTMLButtonElement>('button', { name });
const proceed = () => screen.getByRole<HTMLButtonElement>('button', { name: /^Continue/ });

async function select(name: 'Account' | 'Project', option: string) {
    fireEvent.click(dropdown(name));
    fireEvent.click(await screen.findByRole('option', { name: option }));
    // The list gives the focus back when it is gone, which would close the next one.
    await waitFor(() => expect(document.activeElement).toBe(dropdown(name)));
}

describe('SignInProjectStep', () => {
    beforeEach(() => {
        vi.stubGlobal(
            'ResizeObserver',
            class {
                observe() {}
                unobserve() {}
                disconnect() {}
            },
        );
        Element.prototype.scrollIntoView ??= () => {};
    });
    afterEach(() => {
        cleanup();
        vi.unstubAllGlobals();
    });

    it('starts with nothing chosen, and focuses the account', () => {
        show();
        expect(document.activeElement).toBe(dropdown('Account'));
        expect(dropdown('Account').textContent).toBe('Select an account');
        expect(dropdown('Project').disabled).toBe(true);
        expect(proceed().disabled).toBe(true);
    });

    it('opens the project the user picks, once', async () => {
        const { onChoose } = show();
        await select('Account', 'Acme');
        expect(dropdown('Project').textContent).toBe('Select a project');
        expect(proceed().disabled).toBe(true);

        await select('Project', 'Invoices');
        fireEvent.click(proceed());
        fireEvent.click(proceed());
        expect(onChoose).toHaveBeenCalledOnce();
        expect(onChoose).toHaveBeenCalledWith({ accountId: 'acme', projectId: 'invoices' });
    });

    it('drops the project when the account changes, and selects the only one of the new account', async () => {
        const { onChoose } = show({}, { requestedAccountId: 'acme' });
        await select('Project', 'Invoices');
        await select('Account', 'Initech');
        expect(dropdown('Project').textContent).toBe('Research');
        fireEvent.click(proceed());
        expect(onChoose).toHaveBeenCalledWith({ accountId: 'initech', projectId: 'research' });
    });

    it('opens an account that has no project', () => {
        const { onChoose } = show({}, { requestedAccountId: 'globex' });
        expect(dropdown('Project').disabled).toBe(true);
        fireEvent.click(screen.getByRole('button', { name: 'Continue without a project' }));
        expect(onChoose).toHaveBeenCalledWith({ accountId: 'globex', projectId: undefined });
    });

    it('asks only for the account when none has a project', async () => {
        const { onChoose } = show({ accounts: accounts.map((account) => ({ ...account, projects: [] })) });
        expect(screen.getByText('Which account do you want to open?')).toBeTruthy();
        expect(screen.queryByRole('button', { name: 'Project' })).toBeNull();
        expect(proceed().disabled).toBe(true);
        await select('Account', 'Globex');
        fireEvent.click(proceed());
        expect(onChoose).toHaveBeenCalledWith({ accountId: 'globex', projectId: undefined });
    });

    it('selects the requested account, or the only one, but never one project among several', () => {
        show({}, { requestedAccountId: 'acme' });
        expect(dropdown('Account').textContent).toBe('Acme');
        expect(dropdown('Project').textContent).toBe('Select a project');
        cleanup();

        show({ accounts: [accounts[0]] });
        expect(dropdown('Account').textContent).toBe('Acme');
        expect(proceed().disabled).toBe(true);
    });

    it('announces that the requested project is unavailable', () => {
        show({ reason: 'requested_unavailable' }, { requestedScope: 'project' });
        expect(screen.getByRole('alert').textContent).toMatch(/Project not available/);
        cleanup();
        show();
        expect(screen.queryByRole('alert')).toBeNull();
    });

    it('lets the user sign in as someone else', () => {
        const { onUseDifferentAccount } = show();
        const buttons = screen.getAllByRole('button');
        fireEvent.click(buttons[buttons.length - 1]);
        expect(onUseDifferentAccount).toHaveBeenCalledOnce();
    });

    it('has no accessibility violation', async () => {
        const { container } = show({}, { identity: { email: 'alex@example.com', name: 'Alex Example' } });
        expect((await axe(container)).violations).toEqual([]);
    });
});
