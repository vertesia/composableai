import { fireEvent, screen, waitFor } from '@testing-library/react';
import { useEffect } from 'react';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../../../../__tests__/test-utils.js';
import type { ObjectsActionParams, ObjectsActionSpec } from '../ObjectsActionSpec';
import { AddToCollectionActionComponent } from './AddToCollectionAction';

const search = vi.fn(() => Promise.resolve([{ id: 'c1', name: 'Birds' }]));
const addMembers = vi.fn();
const session = { client: { store: { collections: { search, addMembers } } } };
vi.mock('@vertesia/ui/session', () => ({ useUserSession: () => session }));
vi.mock('@vertesia/ui/router', () => ({ useNavigate: () => vi.fn() }));
vi.mock('../../../types/SelectContentType', () => ({ SelectContentType: () => null }));
// The action runs at once, from a button of the selection bar.
vi.mock('../ObjectsActionHooks', () => ({
    useObjectsActionCallback: (_id: string, callback: (params: ObjectsActionParams) => Promise<unknown>) => {
        // biome-ignore lint/correctness/useExhaustiveDependencies: runs once, as a click on the action would.
        useEffect(() => {
            void callback({ anchor: document.getElementById('bar-button') ?? undefined } as ObjectsActionParams);
        }, []);
        return { params: {} };
    },
}));

beforeAll(() => {
    Element.prototype.scrollIntoView = vi.fn();
});

function renderAction() {
    renderWithProviders(
        <>
            <button type="button" id="bar-button">
                Add to collection
            </button>
            <AddToCollectionActionComponent
                action={{ id: 'addToCollection' } as ObjectsActionSpec}
                objectIds={['o1', 'o2']}
            />
        </>,
    );
}

describe('AddToCollectionActionComponent', () => {
    // It opened a modal with tabs to pick or create; now the list opens under the button.
    it('opens the list under the button and adds the objects to the collection picked', async () => {
        addMembers.mockResolvedValueOnce({});
        renderAction();

        fireEvent.click(await screen.findByRole('option', { name: 'Birds' }));

        await waitFor(() => expect(addMembers).toHaveBeenCalledWith('c1', ['o1', 'o2']));
        await waitFor(() => expect(screen.queryByRole('option')).toBeNull());
    });

    it('keeps the list open with a sentence when adding fails', async () => {
        addMembers.mockRejectedValueOnce(Object.assign(new Error('forbidden'), { status: 403 }));
        renderAction();

        fireEvent.click(await screen.findByRole('option', { name: 'Birds' }));

        expect(await screen.findByRole('alert')).toBeTruthy();
        expect(screen.getByRole('option', { name: 'Birds' })).toBeTruthy();
    });

    it('opens the creation dialog from "Create collection"', async () => {
        renderAction();
        await screen.findByRole('option', { name: 'Birds' });

        fireEvent.click(screen.getByRole('button', { name: 'Create collection' }));

        expect(await screen.findByRole('dialog', { name: 'Create collection' })).toBeTruthy();
    });
});
