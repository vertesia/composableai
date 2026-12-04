import { cleanup, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { renderWithProviders } from '../../__tests__/test-utils.js';
import { PageTabs } from './PageTabs.js';

const browse = { name: 'browse', label: 'Browse', content: <p>Browse content</p> };
const share = { name: 'share', label: 'Share', content: <p>Share content</p> };

describe('PageTabs', () => {
    afterEach(cleanup);

    it('shows the tab bar when there is a choice to make', () => {
        const { container } = renderWithProviders(<PageTabs tabs={[browse, share]} defaultValue="browse" />);
        expect(screen.getByRole('tablist')).toBeTruthy();
        expect(screen.getByText('Browse content')).toBeTruthy();
        expect(container.querySelector('[data-slot=page-tabs]')).not.toBeNull();
    });

    it('drops the tab bar when the other tabs are not allowed, and acts as the page body', () => {
        const { container } = renderWithProviders(
            <PageTabs tabs={[browse, { ...share, is_allowed: false }]} defaultValue="browse" />,
        );
        expect(screen.queryByRole('tablist')).toBeNull();
        expect(screen.getByText('Browse content')).toBeTruthy();
        expect(container.querySelector('[data-slot=page-body]')).not.toBeNull();
    });
});
