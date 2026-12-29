import { describe, expect, it } from 'vitest';
import {
    clampPanelWidth,
    maxPanelWidth,
    panelWidthAfterClick,
    panelWidthAfterDrag,
    panelWidthAfterKey,
} from './panelWidth.js';

describe('maxPanelWidth', () => {
    it('leaves the page its room, but never goes under the minimum', () => {
        expect(maxPanelWidth(1400)).toBe(1000);
        expect(maxPanelWidth(600)).toBe(400);
    });
});

describe('clampPanelWidth', () => {
    it('keeps the width between the minimum and the maximum', () => {
        expect(clampPanelWidth(300, 900)).toBe(400);
        expect(clampPanelWidth(1200, 900)).toBe(900);
        expect(clampPanelWidth(600, 900)).toBe(600);
    });
});

describe('panelWidthAfterClick', () => {
    it('widens by steps up to the maximum, then starts over', () => {
        expect(panelWidthAfterClick(560, 900)).toBe(720);
        expect(panelWidthAfterClick(800, 900)).toBe(900);
        expect(panelWidthAfterClick(900, 900)).toBe(400);
    });
});

describe('panelWidthAfterKey', () => {
    it('widens with the left arrow and narrows with the right one, left to right', () => {
        expect(panelWidthAfterKey(560, 'ArrowLeft', false, 900)).toBe(576);
        expect(panelWidthAfterKey(560, 'ArrowRight', false, 900)).toBe(544);
    });

    it('swaps the arrows right to left', () => {
        expect(panelWidthAfterKey(560, 'ArrowRight', true, 900)).toBe(576);
        expect(panelWidthAfterKey(560, 'ArrowLeft', true, 900)).toBe(544);
    });

    it('stays within the bounds', () => {
        expect(panelWidthAfterKey(900, 'ArrowLeft', false, 900)).toBe(900);
        expect(panelWidthAfterKey(400, 'ArrowRight', false, 900)).toBe(400);
    });

    it('ignores the other keys', () => {
        expect(panelWidthAfterKey(560, 'ArrowUp', false, 900)).toBeUndefined();
    });
});

describe('panelWidthAfterDrag', () => {
    it('widens when dragged towards the left, left to right', () => {
        expect(panelWidthAfterDrag(560, 800, 700, false, 900)).toBe(660);
        expect(panelWidthAfterDrag(560, 800, 850, false, 900)).toBe(510);
    });

    it('widens when dragged towards the right, right to left', () => {
        expect(panelWidthAfterDrag(560, 300, 400, true, 900)).toBe(660);
        expect(panelWidthAfterDrag(560, 300, 250, true, 900)).toBe(510);
    });

    it('stays within the bounds', () => {
        expect(panelWidthAfterDrag(560, 800, 0, false, 900)).toBe(900);
        expect(panelWidthAfterDrag(560, 800, 1400, false, 900)).toBe(400);
    });
});
