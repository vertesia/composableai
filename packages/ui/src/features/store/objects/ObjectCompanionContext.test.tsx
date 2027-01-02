import { fireEvent, render, screen } from '@testing-library/react';
import type { ContentObjectItem } from '@vertesia/common';
import { I18nProvider } from '@vertesia/ui/i18n';
import { expect, it, vi } from 'vitest';
import { DocumentSelectionProvider, useDocumentSelection } from './DocumentSelectionProvider';
import { DocumentTable } from './DocumentTable';
import { ObjectCompanionContext, type ObjectCompanions } from './ObjectCompanionContext';

vi.mock('./components/ObjectCover', () => ({ ObjectCover: () => null }));

const object = (id: string) =>
    ({ id, name: `Name of ${id}`, properties: {}, status: 'completed' }) as ContentObjectItem;
const OBJECTS = [object('a'), object('b'), object('c')];
const COMPANIONS: ObjectCompanions = {
    isHidden: ({ id }) => id === 'b',
    renderBadge: ({ id }) => (id === 'a' ? <span>With b</span> : null),
};
function Selected() {
    return <output>{useDocumentSelection().getObjectIds().join(',')}</output>;
}

it.each([false, true])(
    'hides an object that its companion stands for, also from a selection (grid: %s)',
    (isGridView) => {
        const draw = (companions?: ObjectCompanions) => (
            <I18nProvider lng="en">
                <ObjectCompanionContext.Provider value={companions}>
                    <DocumentSelectionProvider>
                        <DocumentTable
                            objects={OBJECTS}
                            isLoading={false}
                            isGridView={isGridView}
                            onSelectionChange={() => {}}
                        />
                        <Selected />
                    </DocumentSelectionProvider>
                </ObjectCompanionContext.Provider>
            </I18nProvider>
        );
        const { rerender } = render(draw());
        expect(screen.queryByText('Name of b')).not.toBeNull();
        // The boxes of a table start with the one for all.
        fireEvent.click(screen.getAllByRole('checkbox')[isGridView ? 1 : 2]);
        expect(screen.getByRole('status').textContent).toBe('b');
        rerender(draw(COMPANIONS));
        expect(screen.queryByText('Name of b')).toBeNull();
        expect(screen.queryByText('With b')).not.toBeNull();
        expect(screen.getByRole('status').textContent).toBe('');
        fireEvent.click(screen.getAllByRole('checkbox')[0]);
        expect(screen.getByRole('status').textContent).toBe(isGridView ? 'a' : 'a,c');
    },
);
