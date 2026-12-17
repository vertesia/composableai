/** @vitest-environment jsdom */

import { fireEvent, screen, waitFor } from '@testing-library/react';
import type { ContentObject } from '@vertesia/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../../../__tests__/test-utils.js';
import { SvgEditAction, type SvgEditorProps } from './SvgEditAction.js';

const mocks = vi.hoisted(() => ({
    navigate: vi.fn(),
    update: vi.fn(),
    downloadFile: vi.fn(),
}));

vi.mock('@vertesia/ui/router', () => ({
    useNavigate: () => mocks.navigate,
}));

vi.mock('@vertesia/ui/session', () => ({
    useUserSession: () => ({
        store: { objects: { update: mocks.update } },
        client: { files: { downloadFile: mocks.downloadFile } },
    }),
}));

vi.mock('../../../permissions/UserPermissionsProvider', () => ({
    useUserPermissions: () => ({ hasPermission: () => true }),
}));

const STORED = '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><text>Old</text></svg>';
const EDITED = '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><text>New</text></svg>';

const object = {
    id: 'object-1',
    name: 'poster',
    content: { type: 'image/svg+xml', name: 'poster.svg', source: 'gs://bucket/poster.svg', etag: 'etag-1' },
} as unknown as ContentObject;

/** Stands in for the host's editor: shows what it was given, and saves a fixed edit. */
function Editor({ xml, name, onSave, onClose }: SvgEditorProps) {
    return (
        <div>
            <output aria-label="document">{xml}</output>
            <output aria-label="name">{name}</output>
            <button type="button" onClick={() => onSave(EDITED)}>
                Editor save
            </button>
            <button type="button" onClick={onClose}>
                Editor close
            </button>
        </div>
    );
}

function renderAction(onSaved = vi.fn(), onEditingChange = vi.fn()) {
    renderWithProviders(
        <SvgEditAction object={object} Editor={Editor} onEditingChange={onEditingChange} onSaved={onSaved} />,
    );
    return { onSaved, onEditingChange };
}

async function openAndSave() {
    fireEvent.click(screen.getByRole('button', { name: 'Edit SVG' }));
    expect((await screen.findByLabelText('document')).textContent).toBe(STORED);
    fireEvent.click(screen.getByRole('button', { name: 'Editor save' }));
    await screen.findByText('How would you like to save these changes?');
}

describe('SvgEditAction', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocks.downloadFile.mockImplementation(async () => new Response(STORED).body);
    });

    it('opens the stored document in the editor, and reports the editing', async () => {
        const { onEditingChange } = renderAction();
        fireEvent.click(screen.getByRole('button', { name: 'Edit SVG' }));

        expect((await screen.findByLabelText('document')).textContent).toBe(STORED);
        expect(screen.getByLabelText('name').textContent).toBe('poster');
        expect(mocks.downloadFile).toHaveBeenCalledWith('gs://bucket/poster.svg');
        // The report comes from a passive effect, which can run after the editor is on screen.
        await waitFor(() => expect(onEditingChange).toHaveBeenLastCalledWith(true));

        fireEvent.click(screen.getByRole('button', { name: 'Editor close' }));
        expect(screen.queryByLabelText('document')).toBeNull();
        await waitFor(() => expect(onEditingChange).toHaveBeenLastCalledWith(false));
        expect(mocks.update).not.toHaveBeenCalled();
    });

    it('saves a new version by default, and opens it', async () => {
        mocks.update.mockResolvedValue({ id: 'object-2' });
        renderAction();
        await openAndSave();
        fireEvent.click(screen.getByRole('button', { name: 'Save' }));

        await waitFor(() => expect(mocks.navigate).toHaveBeenCalledWith('/objects/object-2'));
        const [id, payload, options] = mocks.update.mock.calls[0];
        expect(id).toBe('object-1');
        expect(options).toEqual({ createRevision: true, revisionLabel: '', ifMatch: 'etag-1' });
        const file = payload.content as File;
        expect(file.name).toBe('poster.svg');
        expect(file.type).toBe('image/svg+xml');
        expect(await file.text()).toBe(EDITED);
        expect(screen.queryByLabelText('document')).toBeNull();
    });

    it('updates the current version in place when chosen', async () => {
        mocks.update.mockResolvedValue({ id: 'object-1' });
        const { onSaved } = renderAction();
        await openAndSave();
        fireEvent.click(screen.getByText('Update current version'));
        fireEvent.click(screen.getByRole('button', { name: 'Save' }));

        await waitFor(() => expect(onSaved).toHaveBeenCalled());
        expect(mocks.update.mock.calls[0][2]).toEqual({
            createRevision: false,
            revisionLabel: undefined,
            ifMatch: 'etag-1',
        });
        expect(mocks.navigate).not.toHaveBeenCalled();
    });

    it('keeps the editor open when the document changed since it was opened', async () => {
        mocks.update.mockRejectedValue(Object.assign(new Error('Precondition failed'), { status: 412 }));
        const { onSaved } = renderAction();
        await openAndSave();
        fireEvent.click(screen.getByRole('button', { name: 'Save' }));

        await waitFor(() => expect(mocks.update).toHaveBeenCalled());
        expect(screen.getByLabelText('document').textContent).toBe(STORED);
        expect(onSaved).not.toHaveBeenCalled();
        expect(mocks.navigate).not.toHaveBeenCalled();
    });
});
