import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Duration, formatDuration, toIsoDuration } from './Duration';

describe('Duration', () => {
    it('reads seconds as a clock', () => {
        expect(formatDuration(6.445)).toBe('0:06');
        expect(formatDuration(227)).toBe('3:47');
        expect(formatDuration(3735)).toBe('1:02:15');
        expect(formatDuration(0)).toBe('0:00');
        expect(formatDuration(-1)).toBeUndefined();
        expect(formatDuration('6')).toBeUndefined();
    });

    it('writes the exact ISO 8601 duration', () => {
        expect(toIsoDuration(6.445)).toBe('PT6.445S');
        expect(toIsoDuration(3735)).toBe('PT1H2M15S');
        expect(toIsoDuration(3600)).toBe('PT1H');
        expect(toIsoDuration(0)).toBe('PT0S');
    });

    it('renders a time element with the exact value', () => {
        render(<Duration seconds={227} />);
        expect(screen.getByText('3:47').getAttribute('datetime')).toBe('PT3M47S');
    });
});
