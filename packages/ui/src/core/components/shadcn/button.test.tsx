import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Button, ButtonSizeProvider } from './button';
import { DropdownMenu, DropdownMenuTrigger } from './dropdown';

describe('Button data attributes', () => {
    it('exposes its slot, variant and size, with the defaults', () => {
        render(<Button>Save</Button>);
        const button = screen.getByRole('button', { name: 'Save' });
        expect(button.getAttribute('data-slot')).toBe('button');
        expect(button.getAttribute('data-variant')).toBe('primary');
        expect(button.getAttribute('data-size')).toBe('md');
    });

    it('stays a button when a Radix trigger renders it asChild', () => {
        render(
            <DropdownMenu>
                <DropdownMenuTrigger asChild>
                    <Button variant="outline" size="sm" aria-label="More actions">
                        …
                    </Button>
                </DropdownMenuTrigger>
            </DropdownMenu>,
        );
        const button = screen.getByRole('button', { name: 'More actions' });
        expect(button.getAttribute('data-slot')).toBe('button');
        expect(button.getAttribute('data-variant')).toBe('outline');
        expect(button.getAttribute('data-size')).toBe('sm');
        expect(button.getAttribute('aria-haspopup')).toBe('menu');
    });

    it('takes the size of a ButtonSizeProvider, unless it sets its own', () => {
        render(
            <ButtonSizeProvider size="lg">
                <Button>Upload</Button>
                <Button size="sm">Cancel</Button>
            </ButtonSizeProvider>,
        );
        expect(screen.getByRole('button', { name: 'Upload' }).getAttribute('data-size')).toBe('lg');
        expect(screen.getByRole('button', { name: 'Cancel' }).getAttribute('data-size')).toBe('sm');
    });
});
