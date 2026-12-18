import { cleanup, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../__tests__/test-utils.js';
import { PageBreadcrumbs } from './PageBreadcrumbs.js';
import { PageDescription } from './PageDescription.js';
import { PageHeader } from './PageHeader.js';
import { PageMeta } from './PageMeta.js';
import { PageTitle } from './PageTitle.js';

const navigate = vi.fn();
vi.mock('@vertesia/ui/router', () => ({
    NavLink: ({ href, children }: { href: string; children: ReactNode }) => <a href={href}>{children}</a>,
    useNavigate: () => navigate,
    usePageTitle: () => undefined,
}));

afterEach(() => {
    cleanup();
    navigate.mockClear();
    window.history.replaceState(null, '', '/');
});

describe('PageBreadcrumbs', () => {
    it('starts with home and marks the last item as the current page, not a link', () => {
        renderWithProviders(
            <PageBreadcrumbs items={[{ label: 'Objects', href: '/objects' }, { label: 'report.pdf' }]} />,
        );
        const nav = screen.getByRole('navigation', { name: 'Breadcrumb' });
        expect(within(nav).getByRole('link', { name: 'Dashboard' }).getAttribute('href')).toBe('/studio/dashboard');
        expect(within(nav).getByRole('link', { name: 'Objects' })).toBeTruthy();
        expect(within(nav).getByText('report.pdf').getAttribute('aria-current')).toBe('page');
        expect(within(nav).queryByRole('link', { name: 'report.pdf' })).toBeNull();
    });

    it('collapses the middle of a deep hierarchy and expands it on demand', async () => {
        const items = ['Types', 'Bird Photo', 'Objects', 'Collections', 'parus-major.jpg'].map((label) => ({
            label,
            href: `/${label}`,
        }));
        renderWithProviders(<PageBreadcrumbs items={items} />);
        expect(screen.getByText('Types')).toBeTruthy();
        expect(screen.queryByText('Bird Photo')).toBeNull();
        expect(screen.getByText('Collections')).toBeTruthy();
        expect(screen.getByText('parus-major.jpg')).toBeTruthy();

        await userEvent.setup().click(screen.getByRole('button', { name: 'Show the full path' }));
        expect(screen.getByText('Bird Photo')).toBeTruthy();
        expect(screen.getByText('Objects')).toBeTruthy();
    });

    it('follows the pages passed through, then the current page; a click goes back to one', async () => {
        window.history.replaceState(
            { historyChain: [{ title: 'Collections', href: '/store/collections' }] },
            '',
            '/store/objects/1',
        );
        renderWithProviders(
            <PageBreadcrumbs items={[{ label: 'Objects', href: '/objects' }, { label: 'report.pdf' }]} />,
        );
        const nav = screen.getByRole('navigation', { name: 'Breadcrumb' });
        // The declared parent gives way to the page passed through.
        expect(within(nav).queryByRole('link', { name: 'Objects' })).toBeNull();
        expect(within(nav).getByText('report.pdf').getAttribute('aria-current')).toBe('page');

        await userEvent.setup().click(within(nav).getByRole('link', { name: 'Collections' }));
        expect(navigate).toHaveBeenCalledWith('/store/collections', { stepsBack: 1 });
    });
});

describe('PageHeader', () => {
    it('renders PageMeta after the title row, wherever the page writes it', () => {
        renderWithProviders(
            <PageHeader actions={<button type="button">Upload</button>}>
                <PageMeta>Used by: Summarize</PageMeta>
                <h1>Prompt</h1>
            </PageHeader>,
        );
        const header = screen.getByRole('banner');
        expect(header.lastElementChild?.textContent).toContain('Used by: Summarize');
        expect(header.firstElementChild?.textContent).toContain('Prompt');
        expect(header.firstElementChild?.textContent).toContain('Upload');
    });

    it('puts an info button by the title, for the description on a very short screen', () => {
        renderWithProviders(
            <PageHeader>
                <PageDescription>Upload and browse documents.</PageDescription>
                <PageTitle>Content Objects</PageTitle>
            </PageHeader>,
        );
        const heading = screen.getByRole('heading', { level: 1, name: 'Content Objects' });
        const hint = screen.getByRole('button', { name: 'About this page' });
        // Shown only on a very short screen (CSS), next to the title; the description itself hides there.
        expect(heading.parentElement?.contains(hint)).toBe(true);
        expect(hint.parentElement?.className).toContain('shorter:inline-flex');
        expect(screen.getByText('Upload and browse documents.').className).toContain('shorter:hidden');
    });

    it('has no info button without a description', () => {
        renderWithProviders(
            <PageHeader>
                <PageTitle>Content Objects</PageTitle>
            </PageHeader>,
        );
        expect(screen.queryByRole('button', { name: 'About this page' })).toBeNull();
    });
});
