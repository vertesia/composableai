import { screen } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../__tests__/test-utils';
import { GenericPageNavHeader } from './GenericPageNavHeader';

vi.mock('@vertesia/ui/router', () => ({ useNavigate: () => vi.fn() }));

describe('GenericPageNavHeader breadcrumbs', () => {
    it.each(['Parent', null])('ignores non-array breadcrumbs: %s', (breadcrumbs) => {
        renderWithProviders(
            <GenericPageNavHeader
                title="Page"
                useDynamicBreadcrumbs={false}
                breadcrumbs={breadcrumbs as unknown as ComponentProps<typeof GenericPageNavHeader>['breadcrumbs']}
            />,
        );
        expect(screen.getByText('Page')).toBeDefined();
        expect(screen.queryByText('Parent')).toBeNull();
    });

    it('preserves breadcrumb elements', () => {
        renderWithProviders(
            <GenericPageNavHeader
                title="Page"
                useDynamicBreadcrumbs={false}
                breadcrumbs={[
                    <a key="parent" href="/parent">
                        Parent
                    </a>,
                ]}
            />,
        );
        expect(screen.getByText('Parent')).toBeDefined();
    });

    it('makes the current breadcrumb the page heading when there is no title', () => {
        renderWithProviders(
            <GenericPageNavHeader
                useDynamicBreadcrumbs={false}
                breadcrumbs={[
                    <a key="parent" href="/store">
                        Store
                    </a>,
                    <span key="current">Sources</span>,
                ]}
            />,
        );
        expect(screen.getByRole('heading', { level: 1, name: 'Sources' })).toBeDefined();
        expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    });

    it('keeps the title as the only page heading', () => {
        renderWithProviders(
            <GenericPageNavHeader
                title="Sources"
                description={<span>Where content comes from</span>}
                useDynamicBreadcrumbs={false}
                breadcrumbs={[<span key="current">Store</span>]}
            />,
        );
        expect(screen.getAllByRole('heading', { level: 1 }).map((h) => h.textContent)).toEqual(['Sources']);
        // A rich description cannot name the info button, so it gets a short name of its own.
        expect(screen.getByRole('button', { name: 'About this page' })).toBeDefined();
    });

    it('uses the given heading when the last breadcrumb is a control', () => {
        renderWithProviders(
            <GenericPageNavHeader
                heading="Project settings"
                useDynamicBreadcrumbs={false}
                breadcrumbs={[
                    <span key="root">Settings</span>,
                    <div key="scope">
                        <button type="button">Organization</button>
                        <button type="button">Project</button>
                    </div>,
                ]}
            />,
        );
        expect(screen.getByRole('heading', { level: 1, name: 'Project settings' })).toBeDefined();
        expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    });

    it('names the info button briefly, not by a string description', () => {
        renderWithProviders(
            <GenericPageNavHeader
                description="Create embedded relational databases for fast analytical queries."
                useDynamicBreadcrumbs={false}
                breadcrumbs={[<span key="current">Databases</span>]}
                actions={<button type="button">Create</button>}
            />,
        );
        expect(screen.getByRole('button', { name: 'About this page' })).toBeDefined();
        expect(screen.getAllByRole('button', { name: /Create/ })).toHaveLength(1);
    });
});
