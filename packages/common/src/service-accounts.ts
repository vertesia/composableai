import type * as Wire from './wire-types.generated.js';

export type ServiceAccountAccess = Wire.ServiceAccountAccess;

/** The identity of a service that calls the API as itself, with no user signed in. */
export type ServiceAccount = Wire.ServiceAccount;

export type ServiceAccountArray = Wire.ServiceAccountArray;

export type CreateServiceAccountPayload = Wire.CreateServiceAccountPayload;

export type UpdateServiceAccountPayload = Wire.UpdateServiceAccountPayload;

/** A way for a service account to sign in with the token of its own identity provider. */
export type ServiceAccountConnection = Wire.ServiceAccountConnection;

export type ServiceAccountConnectionArray = Wire.ServiceAccountConnectionArray;

export type CreateServiceAccountConnectionPayload = Wire.CreateServiceAccountConnectionPayload;

export type UpdateServiceAccountConnectionPayload = Wire.UpdateServiceAccountConnectionPayload;
