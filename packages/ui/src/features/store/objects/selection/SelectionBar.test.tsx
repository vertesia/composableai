import { fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
    selected: new Set<string>(),
    addAll: vi.fn(),
    removeAll: vi.fn(),
    run: vi.fn(),
}));

vi.mock('../DocumentSelectionProvider', () => ({
    useDocumentSelection: () => ({
        hasSelection: () => state.selected.size > 0,
        isSingleSelection: () => false,
        size: () => state.selected.size,
        isSelected: (id: string) => state.selected.has(id),
        addAll: state.addAll,
        removeAll: state.removeAll,
    }),
}));
vi.mock('../search/DocumentSearchContext', () => ({
    useWatchDocumentSearchResult: () => ({ objects: [{ id: 'a' }, { id: 'b' }, { id: 'c' }] }),
}));
vi.mock('./ObjectsActionContext', () => ({
    ObjectsActionContextProvider: ({ children }: { children: ReactNode }) => <>{children}</>,
}));
vi.mock('./ObjectsActionHooks', () => ({
    useObjectsActionContext: () => ({
        actions: [
            { id: 'exportProperties', name: 'Export properties' },
            { id: 'delete', name: 'Delete', destructive: true },
        ],
        run: state.run,
    }),
}));

import { ListSelectionAction } from '@vertesia/ui/layout';
import { ObjectCompanionContext } from '../ObjectCompanionContext';
import { SelectionBar } from './SelectionBar';

describe('SelectionBar', () => {
    beforeEach(() => {
        state.selected = new Set();
        state.addAll.mockClear();
        state.removeAll.mockClear();
        state.run.mockClear();
    });

    it('shows nothing without a selection', () => {
        const { container } = render(<SelectionBar />);
        expect(container.innerHTML).toBe('');
    });

    it('shows the count and the allowed actions, selects all and clears', () => {
        state.selected = new Set(['a', 'b']);
        render(<SelectionBar allowDelete={false} />);
        const bar = screen.getByRole('toolbar');
        expect(bar.textContent).toContain('2');
        expect(screen.getByRole('button', { name: 'Export properties' })).toBeTruthy();
        // Not allowed to delete: no Delete button.
        expect(screen.queryByRole('button', { name: 'Delete' })).toBeNull();

        fireEvent.click(screen.getByRole('button', { name: 'Export properties' }));
        // With the button that ran it, for a list the action opens under it.
        expect(state.run).toHaveBeenCalledWith('exportProperties', { anchor: expect.any(HTMLButtonElement) });
        fireEvent.click(screen.getByRole('button', { name: /select all/i }));
        expect(state.addAll).toHaveBeenCalledTimes(1);
        fireEvent.click(screen.getByRole('button', { name: /clear selection/i }));
        expect(state.removeAll).toHaveBeenCalledTimes(1);
    });

    it('shows the actions of the page before its own', () => {
        state.selected = new Set(['a', 'b']);
        const onClick = vi.fn();
        render(
            <SelectionBar>
                <ListSelectionAction onClick={onClick}>Compare</ListSelectionAction>
            </SelectionBar>,
        );
        const names = screen.getAllByRole('button').map((button) => button.textContent);
        expect(names.indexOf('Compare')).toBe(names.indexOf('Export properties') - 1);
        fireEvent.click(screen.getByRole('button', { name: 'Compare' }));
        expect(onClick).toHaveBeenCalledTimes(1);
    });

    it('selects all but those that their companion stands for', () => {
        state.selected = new Set(['a']);
        render(
            <ObjectCompanionContext.Provider value={{ isHidden: ({ id }) => id === 'b', renderBadge: () => null }}>
                <SelectionBar />
            </ObjectCompanionContext.Provider>,
        );
        fireEvent.click(screen.getByRole('button', { name: /select all/i }));
        expect(state.addAll).toHaveBeenCalledExactlyOnceWith([{ id: 'a' }, { id: 'c' }]);
    });
});
