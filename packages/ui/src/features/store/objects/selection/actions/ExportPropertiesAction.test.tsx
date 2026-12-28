import { fireEvent, screen, waitFor } from '@testing-library/react';
import { useEffect } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../../../../__tests__/test-utils.js';
import type { ObjectsActionSpec } from '../ObjectsActionSpec';
import { ExportPropertiesComponent } from './ExportPropertiesAction';

const toast = vi.fn();

vi.mock('@vertesia/ui/core', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@vertesia/ui/core')>()),
    useToast: () => toast,
}));
vi.mock('@vertesia/ui/session', () => ({ useUserSession: () => ({ store: {} }) }));
// The action opens at once, from an object's page (no list search).
vi.mock('../ObjectsActionHooks', () => ({
    useObjectsActionCallback: (_id: string, callback: () => Promise<boolean>) => {
        // biome-ignore lint/correctness/useExhaustiveDependencies: opens once, as a click on the action would.
        useEffect(() => {
            void callback();
        }, []);
        return { params: {} };
    },
}));

describe('ExportPropertiesComponent', () => {
    // Closing the modal without exporting showed "No objects selected for export".
    it('closes without any alert when cancelled', async () => {
        renderWithProviders(
            <ExportPropertiesComponent action={{ id: 'exportProperties' } as ObjectsActionSpec} objectIds={['o1']} />,
        );
        await screen.findByRole('dialog', { name: 'Export properties' });

        fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        expect(toast).not.toHaveBeenCalled();
    });
});
