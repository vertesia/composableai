import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { renderWithProviders } from '../../../__tests__/test-utils.js';
import { Button } from './button';
import { Dropdown, MenuItem } from './dropdown';

describe('Dropdown', () => {
    it('makes a Button trigger the menu button itself, operable from the keyboard', async () => {
        const user = userEvent.setup();
        const { container } = renderWithProviders(
            <Dropdown trigger={<Button title="Download">↓</Button>}>
                <MenuItem onClick={() => undefined}>Download Text</MenuItem>
            </Dropdown>,
        );
        const trigger = screen.getByRole('button', { name: '↓' });
        expect(trigger.getAttribute('aria-haspopup')).toBe('menu');
        // The layout span around it no longer claims to be a button.
        expect(container.querySelector('span[aria-haspopup]')).toBeNull();

        trigger.focus();
        await user.keyboard('{Enter}');
        expect(await screen.findByRole('menuitem', { name: 'Download Text' })).toBeDefined();
    });

    it('does not open from a disabled Button trigger', async () => {
        const user = userEvent.setup();
        renderWithProviders(
            <Dropdown trigger={<Button disabled>Export</Button>}>
                <MenuItem onClick={() => undefined}>Download Text</MenuItem>
            </Dropdown>,
        );
        await user.click(screen.getByRole('button', { name: 'Export' }));
        expect(screen.queryByRole('menuitem')).toBeNull();
    });
});
