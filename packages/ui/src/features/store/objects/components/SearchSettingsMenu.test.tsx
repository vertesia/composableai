import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { SearchSettingsMenu } from './SearchSettingsMenu';

function open() {
    const trigger = screen.getByRole('button', { name: /search settings/i });
    fireEvent.keyDown(trigger, { key: 'Enter' });
}

describe('SearchSettingsMenu', () => {
    it('lists the kinds of search and the result counts, and keeps the last kind on', () => {
        const onToggleType = vi.fn();
        render(
            <SearchSettingsMenu
                selectedTypes={['full_text']}
                onToggleType={onToggleType}
                limit={100}
                onLimitChange={vi.fn()}
                diversify={false}
                onDiversifyChange={vi.fn()}
                onReset={vi.fn()}
            />,
        );
        open();
        const words = screen.getByRole('menuitemcheckbox', { name: /^Words/ });
        expect(words.getAttribute('aria-checked')).toBe('true');
        // The only kind left on cannot be turned off.
        expect(words.getAttribute('data-disabled')).not.toBeNull();
        expect(screen.getByRole('menuitemradio', { name: /100/ }).getAttribute('aria-checked')).toBe('true');

        fireEvent.click(screen.getByRole('menuitemcheckbox', { name: /^Images/ }));
        expect(onToggleType).toHaveBeenCalledWith('image', true);
    });

    it('offers to reset only when the settings differ from the defaults, and marks the gear', () => {
        const onReset = vi.fn();
        render(
            <SearchSettingsMenu
                selectedTypes={['full_text', 'text', 'image', 'properties']}
                onToggleType={vi.fn()}
                limit={200}
                onLimitChange={vi.fn()}
                diversify={false}
                onDiversifyChange={vi.fn()}
                onReset={onReset}
            />,
        );
        expect(screen.getByText('Search settings changed')).toBeTruthy();
        open();
        fireEvent.click(screen.getByRole('menuitem', { name: 'Reset to defaults' }));
        expect(onReset).toHaveBeenCalledTimes(1);
    });
});
