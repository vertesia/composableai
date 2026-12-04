import { cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { renderWithProviders } from '../../__tests__/test-utils.js';
import { PanelSection } from './PanelSection.js';

describe('PanelSection', () => {
    afterEach(cleanup);

    it('renders an open section at once', () => {
        renderWithProviders(
            <PanelSection title="Details" defaultOpen>
                <p>Type: Video</p>
            </PanelSection>,
        );
        expect(screen.getByText('Type: Video')).toBeTruthy();
    });

    it('renders a closed section only once opened, then keeps it', () => {
        const { container } = renderWithProviders(
            <PanelSection title="Text">
                <p>Extracted text</p>
            </PanelSection>,
        );
        expect(screen.queryByText('Extracted text')).toBeNull();

        const details = container.querySelector('details') as HTMLDetailsElement;
        details.open = true;
        fireEvent(details, new Event('toggle'));
        expect(screen.getByText('Extracted text')).toBeTruthy();

        details.open = false;
        fireEvent(details, new Event('toggle'));
        expect(screen.getByText('Extracted text')).toBeTruthy();
    });
});
