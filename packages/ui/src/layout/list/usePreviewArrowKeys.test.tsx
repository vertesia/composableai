import { fireEvent, screen, waitFor } from '@testing-library/react';
import { SidePanel } from '@vertesia/ui/core';
import { useState } from 'react';
import { expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../__tests__/test-utils.js';
import { usePreviewArrowKeys } from './usePreviewArrowKeys.js';

const items = [{ id: 'one' }, { id: 'two' }];

function List({ onShow }: { onShow: (id: string) => void }) {
    const [selected, setSelected] = useState('one');
    usePreviewArrowKeys(items, selected, (item) => {
        setSelected(item.id);
        onShow(item.id);
    });
    return (
        <SidePanel isOpen onClose={() => undefined} title={selected}>
            <button type="button">Next</button>
            <input aria-label="Note" />
        </SidePanel>
    );
}

it('goes to the next item from the panel that took the focus, but not from a field in it', async () => {
    const onShow = vi.fn();
    renderWithProviders(<List onShow={onShow} />);
    const panel = await screen.findByRole('dialog', { name: 'one' });
    await waitFor(() => expect(document.activeElement).toBe(panel));

    fireEvent.keyDown(screen.getByRole('textbox', { name: 'Note' }), { key: 'ArrowDown' });
    expect(onShow).not.toHaveBeenCalled();
    fireEvent.keyDown(panel, { key: 'ArrowDown' });
    expect(onShow).toHaveBeenLastCalledWith('two');
    fireEvent.keyDown(screen.getByRole('button', { name: 'Next' }), { key: 'ArrowUp' });
    expect(onShow).toHaveBeenLastCalledWith('one');
});
