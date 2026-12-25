import { act, fireEvent, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../../__tests__/test-utils.js';
import { Button } from './button';
import { Popover, PopoverContent, PopoverTrigger } from './popover';

function ActionsMenu({ onSelect, onTriggerClick }: { onSelect?: () => void; onTriggerClick?: () => void }) {
    return (
        <Popover hover>
            <PopoverTrigger onClick={onTriggerClick}>
                <Button title="More action">
                    <svg aria-hidden="true" />
                </Button>
            </PopoverTrigger>
            <PopoverContent>
                <button type="button" onClick={onSelect}>
                    Export
                </button>
            </PopoverContent>
        </Popover>
    );
}

const getTrigger = () => screen.getByRole('button', { name: 'More action' });
const isOpen = () => screen.queryByRole('dialog') !== null;

/** Sends the events in one batch, so that no render happens in between, as when a click directly follows the entry. */
function dispatchTogether(target: HTMLElement, events: Event[]) {
    act(() => {
        for (const event of events) target.dispatchEvent(event);
    });
}

const mouse = (type: string) => new MouseEvent(type, { bubbles: true, cancelable: true, detail: 1 });

describe('Popover hover', () => {
    it('stays open when its trigger is clicked, so an item can be clicked next', async () => {
        const user = userEvent.setup();
        const onSelect = vi.fn();
        renderWithProviders(<ActionsMenu onSelect={onSelect} />);
        const trigger = getTrigger();

        await user.hover(trigger);
        expect(isOpen()).toBe(true);
        await user.click(trigger);
        expect(isOpen()).toBe(true);
        expect(trigger.getAttribute('aria-expanded')).toBe('true');

        // The pointer moves from the trigger to the item.
        const item = screen.getByRole('button', { name: 'Export' });
        act(() => {
            trigger.dispatchEvent(new MouseEvent('mouseout', { bubbles: true, relatedTarget: item }));
            item.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, relatedTarget: trigger }));
        });
        expect(isOpen()).toBe(true);
        fireEvent.click(item);
        expect(onSelect).toHaveBeenCalledTimes(1);
    });

    it('ends up open whether or not the hover has rendered before the click', () => {
        const { unmount } = renderWithProviders(<ActionsMenu />);
        dispatchTogether(getTrigger(), [mouse('mouseover'), mouse('click')]);
        expect(isOpen()).toBe(true);
        unmount();

        renderWithProviders(<ActionsMenu />);
        dispatchTogether(getTrigger(), [mouse('mouseover')]);
        dispatchTogether(getTrigger(), [mouse('click')]);
        expect(isOpen()).toBe(true);
    });

    it('closes when the pointer leaves after a click', async () => {
        const user = userEvent.setup();
        renderWithProviders(<ActionsMenu />);
        await user.click(getTrigger());
        expect(isOpen()).toBe(true);
        await user.unhover(getTrigger());
        expect(isOpen()).toBe(false);
    });

    it('toggles on the clicks after the first one, so a second tap closes it', () => {
        renderWithProviders(<ActionsMenu />);
        // A browser sends mouseover with the first tap only: the emulated mouse then stays on the trigger.
        dispatchTogether(getTrigger(), [mouse('mouseover'), mouse('click')]);
        expect(isOpen()).toBe(true);
        dispatchTogether(getTrigger(), [mouse('click')]);
        expect(isOpen()).toBe(false);
        dispatchTogether(getTrigger(), [mouse('click')]);
        expect(isOpen()).toBe(true);
    });

    it('toggles from the keyboard, also while the pointer rests on the trigger', async () => {
        const user = userEvent.setup();
        renderWithProviders(<ActionsMenu />);
        const trigger = getTrigger();
        act(() => trigger.focus());
        await user.keyboard('{Enter}');
        expect(isOpen()).toBe(true);
        act(() => trigger.focus());
        await user.keyboard('{Enter}');
        expect(isOpen()).toBe(false);

        await user.hover(trigger);
        expect(isOpen()).toBe(true);
        // A click from the keyboard has no click count.
        fireEvent.click(trigger, { detail: 0 });
        expect(isOpen()).toBe(false);
    });

    it('calls the click handler of the trigger once per click', async () => {
        const user = userEvent.setup();
        const onTriggerClick = vi.fn();
        renderWithProviders(<ActionsMenu onTriggerClick={onTriggerClick} />);
        await user.click(getTrigger());
        expect(onTriggerClick).toHaveBeenCalledTimes(1);
        await user.click(getTrigger());
        expect(onTriggerClick).toHaveBeenCalledTimes(2);
    });

    it('does not cancel the click, so a link in the trigger still navigates', () => {
        renderWithProviders(
            <Popover hover>
                <PopoverTrigger>
                    <a href="#section">Section</a>
                </PopoverTrigger>
                <PopoverContent>Details</PopoverContent>
            </Popover>,
        );
        const link = screen.getByText('Section');
        fireEvent.mouseEnter(link);
        // fireEvent returns false when a handler called preventDefault.
        expect(fireEvent.click(link, { detail: 1 })).toBe(true);
        expect(isOpen()).toBe(true);
    });
});

describe('Popover click', () => {
    it('toggles on each click of its trigger', async () => {
        const user = userEvent.setup();
        renderWithProviders(
            <Popover click>
                <PopoverTrigger>
                    <Button>Menu</Button>
                </PopoverTrigger>
                <PopoverContent>Details</PopoverContent>
            </Popover>,
        );
        const trigger = screen.getByRole('button', { name: 'Menu' });
        await user.hover(trigger);
        expect(isOpen()).toBe(false);
        await user.click(trigger);
        expect(isOpen()).toBe(true);
        await user.click(trigger);
        expect(isOpen()).toBe(false);
    });
});
