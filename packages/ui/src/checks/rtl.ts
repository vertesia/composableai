import { type Finding, isExempt } from './source.ts';

// Variants such as `hover:`, `md:`, `data-[state=open]:` and `[&_th]:`.
const VARIANT = String.raw`(?:(?:[a-z][a-z0-9-]*|\[[^\]]+\]|peer-[a-z-]+|group-[a-z-]+|data-\[[^\]]+\]|aria-\[[^\]]+\]|has-\[[^\]]+\]|not-[a-z-]+):)*`;
// A class starts at one of these, so `left-2` is not found in `slide-in-from-left-2`.
const START = String.raw`(?<=^|[\s"'\`{(\[,>])`;
const LENGTH = String.raw`(?:\[.+?\]|px|auto|full|\d[\d./]*)`;
const RADIUS = String.raw`(?:-(?:none|sm|md|lg|xl|\d?xl|full|\[.+?\]))?\b`;
const BORDER = String.raw`(?:-(?:\d+|\[.+?\]|none|px))?\b`;

/** Each class that names a side, with the one that follows the direction of the language. */
const DIRECTIONAL: [name: string, rest: string, replacement: string][] = [
    ['ml-', LENGTH, 'ms-'],
    ['mr-', LENGTH, 'me-'],
    ['pl-', LENGTH, 'ps-'],
    ['pr-', LENGTH, 'pe-'],
    ['left-', LENGTH, 'start-'],
    ['right-', LENGTH, 'end-'],
    ['text-left', String.raw`\b`, 'text-start'],
    ['text-right', String.raw`\b`, 'text-end'],
    ['border-l', BORDER, 'border-s'],
    ['border-r', BORDER, 'border-e'],
    ['rounded-l', RADIUS, 'rounded-s'],
    ['rounded-r', RADIUS, 'rounded-e'],
    ['rounded-tl', RADIUS, 'rounded-ss'],
    ['rounded-tr', RADIUS, 'rounded-se'],
    ['rounded-bl', RADIUS, 'rounded-es'],
    ['rounded-br', RADIUS, 'rounded-ee'],
    ['float-left', String.raw`\b`, 'float-start'],
    ['float-right', String.raw`\b`, 'float-end'],
    ['clear-left', String.raw`\b`, 'clear-start'],
    ['clear-right', String.raw`\b`, 'clear-end'],
];

const PATTERNS = DIRECTIONAL.map(([name, rest, replacement]) => ({
    pattern: new RegExp(`${START}${VARIANT}-?${name}${rest}`, 'g'),
    name,
    replacement,
}));

/** Finds the Tailwind classes that stay on one side when the language is read from right to left. */
export function findDirectionalClasses(file: string, source: string): Finding[] {
    const lines = source.split('\n');
    return lines.flatMap((text, index) => {
        if (isExempt(lines, index + 1, 'rtl-ok')) return [];
        return PATTERNS.flatMap(({ pattern, name, replacement }) =>
            [...text.matchAll(pattern)]
                // Written for each direction.
                .filter(([match]) => !/(?:rtl|ltr):/.test(match))
                // Centred: `left-1/2 -translate-x-1/2` is right in both directions, `start-1/2` is not.
                .filter(
                    ([match]) =>
                        !(
                            /left-(?:1\/2|\[50%\])/.test(match) &&
                            /(?:left-1\/2|left-\[50%\]).*-translate-x-(?:1\/2|\[50%\])/.test(text)
                        ),
                )
                .map(([match]) => ({
                    file,
                    line: index + 1,
                    message: `"${match}" does not follow the direction of the language: use "${match.replace(name, replacement)}"`,
                })),
        );
    });
}
