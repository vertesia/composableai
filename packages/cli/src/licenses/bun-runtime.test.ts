import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

const read = (file: string) => readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8');

// Otherwise only the publication reports it: scripts/write-native-notices.mjs refuses another version of Bun.
it('describes, in the notices, the Bun version that the native CLI embeds', () => {
    const { version } = JSON.parse(read('licenses/bun-runtime.json')) as { version: string };
    expect(
        version,
        'Copy LICENSE.md of the new Bun release to licenses/BUN-LICENSE.txt, and set its version and the commit in ' +
            'WEBKIT_VERSION (scripts/build/deps/webkit.ts in Bun) in licenses/bun-runtime.json',
    ).toBe(read('.bun-version').trim());
});
