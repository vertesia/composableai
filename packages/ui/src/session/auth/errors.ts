/**
 * What a sign-in can fail with. Apart from the token exchange in ./composable, so that every sign-in path can throw
 * these errors without importing it.
 */
import {
    NO_ACCESSIBLE_ACCOUNT_ERROR_CODE,
    PROJECT_SELECTION_REQUIRED_ERROR_CODE,
    type ProjectSelection,
    REQUESTED_SCOPE_UNAVAILABLE_ERROR_CODE,
} from '@vertesia/common';
import { jwtDecode } from 'jwt-decode';

export interface AuthenticatedIdentity {
    email: string;
    name?: string;
}

export function identityFromAcceptedToken(token: string): AuthenticatedIdentity | undefined {
    try {
        const payload = jwtDecode<{ email?: unknown; name?: unknown }>(token);
        if (typeof payload.email !== 'string' || !payload.email) return undefined;
        return {
            email: payload.email,
            name: typeof payload.name === 'string' && payload.name ? payload.name : undefined,
        };
    } catch {
        return undefined;
    }
}

export class UserNotFoundError extends Error {
    email: string;
    /**
     * The identity-provider ID token that has no user yet, and the name it carries. Sign-up posts that token: after a
     * sign-in through the central broker this origin has no provider session of its own to get one from.
     */
    idToken?: string;
    displayName?: string;
    constructor(message: string, email: string, idToken?: string, displayName?: string) {
        super(message);
        this.name = 'UserNotFoundError';
        this.email = email;
        this.idToken = idToken;
        this.displayName = displayName;
    }
}

/**
 * Thrown when Studio declines to create the user who signed in: there is no invite for the address, and either its
 * domain belongs to an invite-only account or the environment does not allow self-service signup. The sign-in screen
 * renders its "invite required" step for this error.
 */
export class InviteRequiredError extends Error {
    /** The address from the ID token, when it carries one. */
    email?: string;
    /**
     * Studio found a pending invitation for the address that this sign-in method cannot claim on its own: the user
     * should open the link in the invitation email (see `INVITE_LINK_REQUIRED_ERROR_CODE`).
     */
    inviteLinkRequired: boolean;
    constructor(message: string, email?: string, inviteLinkRequired = false) {
        super(message);
        this.name = 'InviteRequiredError';
        this.email = email;
        this.inviteLinkRequired = inviteLinkRequired;
    }
}

export class STSError extends Error {
    stsURL: string;
    readonly status?: number;
    readonly errorCode?: string;
    constructor(message: string, stsURL: string, options?: ErrorOptions & { status?: number; errorCode?: string }) {
        super(message, options);
        this.name = 'STSError';
        this.stsURL = stsURL;
        this.status = options?.status;
        this.errorCode = options?.errorCode;
    }
}

export type RequestedScopeKind = 'account' | 'project';
export type AuthSelectorSource = 'url' | 'persisted';

export class RequestedScopeUnavailableError extends STSError {
    requestedScope: RequestedScopeKind;
    selectorSource?: AuthSelectorSource;
    recoveryUrl?: string;

    constructor(
        stsURL: string,
        public readonly accountId?: string,
        public readonly projectId?: string,
        responseMessage?: string,
        public readonly identity?: AuthenticatedIdentity,
        /** What the user can open instead, when the sign-in asked for it and STS supports it. */
        public readonly projectSelection?: ProjectSelection,
    ) {
        super(responseMessage ?? 'The requested account or project is not available.', stsURL, {
            status: 403,
            errorCode: REQUESTED_SCOPE_UNAVAILABLE_ERROR_CODE,
        });
        this.name = 'RequestedScopeUnavailableError';
        this.requestedScope = projectId ? 'project' : 'account';
    }
}

/** @deprecated Use RequestedScopeUnavailableError. */
export const TokenAuthorizationError = RequestedScopeUnavailableError;
/** @deprecated Use RequestedScopeUnavailableError. */
export type TokenAuthorizationError = RequestedScopeUnavailableError;

export class NoAccessibleAccountError extends STSError {
    constructor(
        stsURL: string,
        responseMessage?: string,
        public readonly identity?: AuthenticatedIdentity,
    ) {
        super(responseMessage ?? 'No accessible account is available for this user.', stsURL, {
            status: 403,
            errorCode: NO_ACCESSIBLE_ACCOUNT_ERROR_CODE,
        });
        this.name = 'NoAccessibleAccountError';
    }
}

/** The sign-in succeeded, and the user must choose which project to open. */
export class ProjectSelectionRequiredError extends STSError {
    constructor(
        stsURL: string,
        public readonly projectSelection: ProjectSelection,
        /** The account the sign-in named, when it named one. */
        public readonly accountId?: string,
        responseMessage?: string,
        public readonly identity?: AuthenticatedIdentity,
    ) {
        super(responseMessage ?? 'Choose a project to continue.', stsURL, {
            status: 409,
            errorCode: PROJECT_SELECTION_REQUIRED_ERROR_CODE,
        });
        this.name = 'ProjectSelectionRequiredError';
    }
}

export class CredentialError extends STSError {
    constructor(message: string, stsURL: string, options?: ErrorOptions & { status?: number; errorCode?: string }) {
        super(message, stsURL, options);
        this.name = 'CredentialError';
    }
}

export class AuthenticationServiceError extends STSError {
    constructor(message: string, stsURL: string, options?: ErrorOptions & { status?: number; errorCode?: string }) {
        super(message, stsURL, options);
        this.name = 'AuthenticationServiceError';
    }
}

export function isRequestedScopeUnavailableError(error: unknown): error is RequestedScopeUnavailableError {
    return error instanceof RequestedScopeUnavailableError;
}

export function isNoAccessibleAccountError(error: unknown): error is NoAccessibleAccountError {
    return error instanceof NoAccessibleAccountError;
}

export function isCredentialError(error: unknown): error is CredentialError {
    return error instanceof CredentialError;
}

export function isAuthenticationServiceError(error: unknown): error is AuthenticationServiceError {
    return error instanceof AuthenticationServiceError;
}

/**
 * Thrown when the STS rejects sign-in because the current environment (preview/preprod) is
 * restricted to early-access users and this user lacks the `early-access` annotation. The
 * sign-in screen renders a dedicated "restricted environment" step for this error.
 * See docs/restrict-access-to-non-production-envs.md.
 */
export class RestrictedEnvironmentError extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'RestrictedEnvironmentError';
    }
}
