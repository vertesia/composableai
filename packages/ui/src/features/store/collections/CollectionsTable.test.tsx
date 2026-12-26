// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { I18nProvider } from '@vertesia/ui/i18n';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => {
    const collections = { search: vi.fn(), delete: vi.fn() };
    return { collections, session: { client: { store: { collections } } } };
});

vi.mock('@vertesia/ui/session', () => ({ useUserSession: () => mocks.session }));
vi.mock('@vertesia/ui/router', () => ({ NavLink: ({ children }: { children: ReactNode }) => <span>{children}</span> }));
vi.mock('./CreateCollection', () => ({ CreateCollectionModal: () => null }));

import { CollectionsTable } from './CollectionsTable.js';

const WARNING = /lose the access restrictions they get from this collection, including objects in child collections/;

async function openDeleteDialog(dynamic: boolean) {
    mocks.collections.search.mockResolvedValue([
        { id: 'c1', name: 'Contracts', dynamic, created_at: '2026-12-01T00:00:00Z' },
    ]);
    mocks.collections.delete.mockResolvedValue({ id: 'c1', count: 1 });
    render(
        <I18nProvider lng="en">
            <CollectionsTable />
        </I18nProvider>,
    );
    const user = userEvent.setup();
    const row = (await screen.findByText('Contracts')).closest('tr') as HTMLElement;
    await user.click(within(row).getAllByRole('button').at(-1) as HTMLElement); // the first one is the icon's tooltip
    await screen.findByText(/Are you sure you want to delete this collection/);
    return user;
}

afterEach(() => {
    cleanup();
    vi.resetAllMocks();
});

describe('CollectionsTable delete dialog', () => {
    it('warns that the objects lose the restrictions of a static collection, then deletes it', async () => {
        const user = await openDeleteDialog(false);
        expect(screen.getByText(WARNING)).toBeTruthy();
        await user.click(screen.getByRole('button', { name: 'Confirm' }));
        expect(mocks.collections.delete).toHaveBeenCalledWith('c1');
    });

    it('does not warn for a dynamic collection, which gives its objects no permissions', async () => {
        await openDeleteDialog(true);
        expect(screen.queryByText(WARNING)).toBeNull();
    });
});
