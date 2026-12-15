import type * as Wire from './wire-types.generated.js';

/** How a project signs its workflow notifications: with one secret of its own, or not at all. */
export type NotificationSigning = Wire.NotificationSigning;
/** The notification signing, and its new secret, returned once. */
export type NotificationSigningMutationResponse = Wire.NotificationSigningMutationResponse;
