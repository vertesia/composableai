import type * as Wire from './wire-types.generated.js';

/** Smallest supported configured server bundle allowance (4 MiB), not a minimum bundle file size. */
export const APP_RUNTIME_BUNDLE_MIN_BYTES = 4 * 1024 * 1024;
/** Absolute server bundle allowance ceiling (32 MiB); deployments may impose a lower maximum. */
export const APP_RUNTIME_BUNDLE_MAX_BYTES = 32 * 1024 * 1024;

/** Publisher-managed runtime overrides, stored separately from the app manifest and version artifacts. */
export type AppRuntimeSettings = Wire.AppRuntimeSettings;
/** Runtime overrides together with the deployment policy and effective server bundle allowance. */
export type AppRuntimeSettingsResponse = Wire.AppRuntimeSettingsResponse;
/** Omit a setting to preserve it, or send null to reset it to the deployment default. */
export type UpdateAppRuntimeSettingsPayload = Wire.UpdateAppRuntimeSettingsPayload;
