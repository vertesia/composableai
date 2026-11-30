import { compareJwtVersion, JWT_VERSION_ERROR } from '@vertesia/common';
import { HTTPException } from 'hono/http-exception';

/** Authentication refused the request before any tool/hook/activity ran. Preserve this through error envelopes. */
export class TokenVersionHTTPException extends HTTPException {
    constructor(kind: keyof typeof JWT_VERSION_ERROR) {
        const status = kind === 'newer' ? 503 : 401;
        const message =
            kind === 'newer'
                ? 'This tool server does not yet support the token version; retry later with the same token'
                : kind === 'older'
                  ? 'The token uses an older JWT version; upgrade it through the token service'
                  : 'The JWT version must be a nonnegative integer';
        super(status, {
            message,
            res: Response.json(
                { error: message, errorCode: JWT_VERSION_ERROR[kind], status },
                {
                    status,
                    headers: {
                        'Cache-Control': 'no-store',
                        ...(status === 503
                            ? { 'Retry-After': '5', 'Access-Control-Expose-Headers': 'Retry-After' }
                            : { 'WWW-Authenticate': 'Bearer error="invalid_token"' }),
                    },
                },
            ),
        });
        this.name = 'TokenVersionHTTPException';
    }
}

/** Only for an authenticated Vertesia access token, before interpreting permission or delegated claims. */
export function assertSupportedToolTokenVersion(version: unknown): void {
    const comparison = compareJwtVersion(version);
    if (comparison !== 'current') throw new TokenVersionHTTPException(comparison);
}
