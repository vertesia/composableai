import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { formatMatchLocationTooltip, formatShortMatchLocation, MatchedLocationsBadges } from './MatchedLocationsBadges';

afterEach(() => {
    cleanup();
});

describe('MatchedLocationsBadges', () => {
    it('renders nothing when locations are absent or empty', () => {
        const { container } = render(<MatchedLocationsBadges locations={[]} />);
        expect(container.firstChild).toBeNull();
    });

    it('formats short labels and tooltips for page, section, sheet, and timecode locations', () => {
        expect(formatShortMatchLocation({ type: 'page', number: 31, label: 'Extended Reporting Period' })).toBe(
            'p. 31',
        );
        expect(formatMatchLocationTooltip({ type: 'page', number: 31, label: 'Extended Reporting Period' })).toBe(
            'Page 31 — Extended Reporting Period',
        );
        expect(
            formatMatchLocationTooltip({
                type: 'section',
                number: 14,
                label: 'Indemnification',
                line_start: 1420,
                line_end: 1510,
            }),
        ).toBe('Section 14 — Indemnification (lines 1420–1510)');
        expect(formatShortMatchLocation({ type: 'sheet', number: 2, label: 'Deferred Tax' })).toBe('Deferred Tax');
        expect(formatShortMatchLocation({ type: 'timecode', number: 1, start_sec: 420, end_sec: 510 })).toBe(
            '07:00–08:30',
        );
    });

    it('renders up to maxVisible pills plus an overflow count badge', () => {
        render(
            <MatchedLocationsBadges
                maxVisible={2}
                locations={[
                    { type: 'page', number: 31, label: 'Extended Reporting Period' },
                    { type: 'page', number: 36 },
                    { type: 'page', number: 30 },
                    { type: 'page', number: 24 },
                ]}
            />,
        );

        expect(screen.getByText('p. 31')).toBeTruthy();
        expect(screen.getByText('p. 36')).toBeTruthy();
        expect(screen.getByText('+2')).toBeTruthy();
        expect(screen.queryByText('p. 30')).toBeNull();
    });

    it('renders interactive buttons and invokes onSelectLocation when clicked', () => {
        const onSelectLocation = vi.fn();
        const loc = { type: 'page' as const, number: 7, label: 'Totals' };
        render(<MatchedLocationsBadges locations={[loc]} onSelectLocation={onSelectLocation} />);

        fireEvent.click(screen.getByRole('button', { name: 'Page 7 — Totals' }));
        expect(onSelectLocation).toHaveBeenCalledWith(loc);
    });
});
