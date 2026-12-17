import { cleanup, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { renderWithProviders } from '../../__tests__/test-utils.js';
import { PageTabs } from './PageTabs.js';

const browse = { name: 'browse', label: 'Browse', content: <p>Browse content</p> };
const share = { name: 'share', label: 'Share', content: <p>Share content</p> };
const search = { name: 'search', label: 'Search', content: <p>Search content</p> };

describe('PageTabs', () => {
    afterEach(() => {
        cleanup();
        window.history.replaceState(null, '', '/');
    });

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

    it('renders only the shown tab by default', async () => {
        renderWithProviders(<PageTabs tabs={[browse, share]} defaultValue="browse" />);
        await userEvent.click(screen.getByRole('tab', { name: 'Share' }));
        expect(screen.getByText('Share content')).toBeTruthy();
        expect(screen.queryByText('Browse content')).toBeNull();
    });

    it('keeps a visited tab mounted and hidden with keepMounted, and never renders an unvisited one', async () => {
        renderWithProviders(<PageTabs tabs={[browse, share, search]} defaultValue="browse" keepMounted />);
        expect(screen.queryByText('Share content')).toBeNull();

        await userEvent.click(screen.getByRole('tab', { name: 'Share' }));
        // Hidden by its class while inactive (`display: none`, so out of the accessibility tree too).
        const kept = screen.getByText('Browse content').closest('[role=tabpanel]');
        expect(kept?.getAttribute('data-state')).toBe('inactive');
        expect(kept?.className).toContain('data-[state=inactive]:hidden');
        expect(screen.getByText('Share content').closest('[role=tabpanel]')?.getAttribute('data-state')).toBe('active');
        expect(screen.queryByText('Search content')).toBeNull();

        await userEvent.click(screen.getByRole('tab', { name: 'Browse' }));
        // The same element as before: shown again, not rendered anew.
        expect(screen.getByText('Browse content').closest('[role=tabpanel]')).toBe(kept);
        expect(kept?.getAttribute('data-state')).toBe('active');
    });

    it('puts an aside beside the tabs content, under the bar, the same element whatever the tab', async () => {
        const { container } = renderWithProviders(
            <PageTabs tabs={[browse, share]} defaultValue="browse" aside={<aside aria-label="Details">Facts</aside>} />,
        );
        const columns = container.querySelector('[data-slot=page-tabs-columns]');
        const aside = screen.getByRole('complementary', { name: 'Details' });
        // Below the bar, not in it: the bar's rail runs above both columns.
        expect(aside.parentElement).toBe(columns);
        expect(screen.getByRole('tablist').contains(aside)).toBe(false);
        expect(columns?.contains(screen.getByText('Browse content'))).toBe(true);

        await userEvent.click(screen.getByRole('tab', { name: 'Share' }));
        expect(screen.getByRole('complementary', { name: 'Details' })).toBe(aside);
    });
});
