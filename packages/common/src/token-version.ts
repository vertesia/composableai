/** Current JWT contract. Tokens without a version use the initial contract, version 0. */
export const JWT_VERSION = 0;

/** Authentication refusals emitted before a resource handler runs. Only these codes trigger version recovery. */
export const JWT_VERSION_ERROR = {
    older: 'TOKEN_VERSION_TOO_OLD',
    newer: 'TOKEN_VERSION_TOO_NEW_FOR_SERVER',
    invalid: 'TOKEN_VERSION_INVALID',
} as const;

/** Missing means the initial contract, not an invalid or unknown version. */
export function compareJwtVersion(version: unknown, supportedVersion: number = JWT_VERSION) {
    const value = version === undefined ? 0 : version;
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) return 'invalid';
    if (value < supportedVersion) return 'older';
    if (value > supportedVersion) return 'newer';
    return 'current';
}
