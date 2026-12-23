import { createLucideIcon } from 'lucide-react';

/**
 * A crossed-out file, for an object that has none: Lucide has `image-off`, `bookmark-off`… but no `file-off`. Drawn
 * as Lucide draws its `-off` icons (`bookmark-off` is the model), on its 24px grid with its stroke: the `file` icon
 * cut by the diagonal from corner to corner. Below the diagonal the outline runs up to it (left edge to 4,4, right
 * edge to 20,20); above it, the outline stops 4 units short of it (top edge from 7.657,2, right edge to 14.343), which
 * makes the visible cut. The fold stays whole. Replace it with Lucide's own if one is published.
 */
export const FileOff = createLucideIcon('file-off', [
    ['path', { d: 'M20 20a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V4', key: 'file-off-below' }],
    ['path', { d: 'M7.657 2H14a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v6.343', key: 'file-off-above' }],
    ['path', { d: 'M14 2v5a1 1 0 0 0 1 1h5', key: 'file-off-fold' }],
    ['path', { d: 'm2 2 20 20', key: 'file-off-diagonal' }],
]);
