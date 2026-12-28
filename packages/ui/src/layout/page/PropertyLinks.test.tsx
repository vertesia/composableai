import { cleanup, fireEvent, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../__tests__/test-utils.js';
import { PropertyLinks } from './PropertyLinks.js';

vi.mock('@vertesia/ui/router', () => ({
    NavLink: ({ href, children }: { href: string; children: ReactNode }) => <a href={href}>{children}</a>,
}));

afterEach(() => {
    cleanup();
});

const links = (count: number) =>
    Array.from({ length: count }, (_, index) => ({
        value: `c${index + 1}`,
        label: `Collection ${index + 1}`,
        href: `/collections/c${index + 1}`,
    }));

describe('PropertyLinks', () => {
    it('shows each link to its page, with no control of its own', () => {
        renderWithProviders(<PropertyLinks links={links(2)} />);

        expect(screen.getByRole('link', { name: 'Collection 1' }).getAttribute('href')).toBe('/collections/c1');
        expect(screen.queryByRole('button')).toBeNull();
    });

    it('shows the first five, then "+N more" which shows the rest', () => {
        renderWithProviders(<PropertyLinks links={links(8)} />);

        expect(screen.getAllByRole('link')).toHaveLength(5);
        fireEvent.click(screen.getByRole('button', { name: '+3 more' }));
        expect(screen.getAllByRole('link')).toHaveLength(8);
    });
});
