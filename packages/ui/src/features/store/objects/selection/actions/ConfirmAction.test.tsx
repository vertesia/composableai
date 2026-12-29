// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { I18nProvider } from '@vertesia/ui/i18n';
import { afterEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    callbacks: new Map<string, (params: unknown) => Promise<unknown>>(),
    deleteMembers: vi.fn(),
    session: { client: { store: { collections: {} as Record<string, unknown> } } },
}));

vi.mock('../ObjectsActionHooks', () => ({
    useObjectsActionContext: () => ({ params: {} }),
    useObjectsActionCallback: (id: string, callback: (params: unknown) => Promise<unknown>) => {
        mocks.callbacks.set(id, callback);
        return { params: {} };
    },
}));
vi.mock('../../search', () => ({ useDocumentSearch: () => undefined }));
vi.mock('@vertesia/ui/session', () => ({ useUserSession: () => mocks.session }));

import ConfirmAction from './ConfirmAction.js';
import { RemoveFromCollectionAction, RemoveFromCollectionActionComponent } from './RemoveFromCollectionAction.js';

mocks.session.client.store.collections.deleteMembers = mocks.deleteMembers;

const WARNING = /lose the access restrictions they get from this collection/;

afterEach(() => {
    cleanup();
    mocks.callbacks.clear();
    vi.resetAllMocks();
});

describe('ConfirmAction', () => {
    it('warns that removed objects lose the restrictions of the collection, before removing them', async () => {
        mocks.deleteMembers.mockResolvedValue({ id: 'c1' });
        render(
            <I18nProvider lng="en">
                <RemoveFromCollectionActionComponent
                    action={RemoveFromCollectionAction}
                    objectIds={['o1']}
                    collectionId="c1"
                />
            </I18nProvider>,
        );
        await act(async () => {
            await mocks.callbacks.get('removeFromCollection')?.({});
        });
        expect(screen.getByText(/remove the selected objects from this collection\?/)).toBeTruthy();
        expect(screen.getByText(WARNING)).toBeTruthy();
        expect(mocks.deleteMembers).not.toHaveBeenCalled();

        await act(async () => screen.getByRole('button', { name: 'Confirm' }).click());
        expect(mocks.deleteMembers).toHaveBeenCalledWith('c1', ['o1']);
    });

    it('shows only the confirmation text of an action without a warning', async () => {
        const action = { ...RemoveFromCollectionAction, id: 'other', confirmationText: 'Go ahead?' };
        render(
            <I18nProvider lng="en">
                <ConfirmAction action={action} callback={vi.fn()} />
            </I18nProvider>,
        );
        await act(async () => {
            await mocks.callbacks.get('other')?.({});
        });
        expect(screen.getByText('Go ahead?')).toBeTruthy();
        expect(screen.queryByText(WARNING)).toBeNull();
    });
});
