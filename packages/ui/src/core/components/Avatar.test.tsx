import { fireEvent, render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Avatar } from './Avatar';

describe('Avatar', () => {
    it("falls back to the initials when the photo does not load, not to the browser's broken image", () => {
        const { container } = render(<Avatar src="https://example.com/missing.png" name="Jane Doe" />);
        const img = container.querySelector('img');
        expect(img).not.toBeNull();
        if (img) fireEvent.error(img);
        expect(container.querySelector('img')).toBeNull();
        expect(container.textContent).toBe('JD');
    });

    it('falls back to the silhouette when the photo does not load and there is no name', () => {
        const { container } = render(<Avatar src="https://example.com/missing.png" />);
        const img = container.querySelector('img');
        if (img) fireEvent.error(img);
        expect(container.querySelector('img')).toBeNull();
        expect(container.querySelector('svg')).not.toBeNull();
    });

    it('tries a new photo after a failed one', () => {
        const { container, rerender } = render(<Avatar src="https://example.com/missing.png" name="Jane Doe" />);
        const img = container.querySelector('img');
        if (img) fireEvent.error(img);
        rerender(<Avatar src="https://example.com/other.png" name="Jane Doe" />);
        expect(container.querySelector('img')?.getAttribute('src')).toBe('https://example.com/other.png');
    });
});
