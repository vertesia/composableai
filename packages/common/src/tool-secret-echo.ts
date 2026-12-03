/** Shorter values match ordinary text too often to tell an echo from a coincidence. */
const MIN_SCANNED_LENGTH = 6;

/**
 * The base64 forms a value takes inside a longer encoded string, for each of the three byte alignments it can start
 * at. `Basic base64(user:key)` holds the key at an alignment set by the length of `user:`, so a scan of the raw
 * value's encoding alone would miss it. The characters that mix the value with its neighbours are cut off.
 */
function base64Fragments(value: string): string[] {
    let binary = '';
    for (const byte of new TextEncoder().encode(value)) {
        binary += String.fromCharCode(byte);
    }
    const fragments: string[] = [];
    for (let offset = 0; offset < 3; offset++) {
        const encoded = btoa('\0'.repeat(offset) + binary).replace(/=+$/, '');
        const head = Math.ceil((offset * 4) / 3);
        const tail = Math.floor(((offset + binary.length) * 4) / 3);
        const fragment = encoded.slice(head, tail);
        fragments.push(fragment, fragment.replace(/\+/g, '-').replace(/\//g, '_'));
    }
    return fragments;
}

function encodedForms(value: string): string[] {
    const urlEncoded = encodeURIComponent(value.toWellFormed());
    return [
        value,
        urlEncoded,
        urlEncoded.replace(/%20/g, '+'),
        JSON.stringify(value).slice(1, -1),
        ...base64Fragments(value),
    ];
}

/** Whether a value is long enough for {@link containsSecretValue} to look for it: a shorter one is never sent. */
export function isScreenableSecret(value: string): boolean {
    return value.length >= MIN_SCANNED_LENGTH;
}

/**
 * Whether `text` holds one of the injected secret values, raw or in a common encoding. It catches a tool that echoes
 * its request into its answer; it cannot stop a tool that sends the value elsewhere.
 */
export function containsSecretValue(text: string, secrets: Record<string, unknown>): boolean {
    for (const value of Object.values(secrets)) {
        if (typeof value !== 'string' || !isScreenableSecret(value)) continue;
        for (const form of encodedForms(value)) {
            if (form.length >= MIN_SCANNED_LENGTH && text.includes(form)) return true;
        }
    }
    return false;
}
