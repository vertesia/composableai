import { z } from 'zod';
import { APP_RUNTIME_BUNDLE_MAX_BYTES, APP_RUNTIME_BUNDLE_MIN_BYTES } from '../app-runtime-settings.js';

const bundleBytes = z.number().int().min(APP_RUNTIME_BUNDLE_MIN_BYTES).max(APP_RUNTIME_BUNDLE_MAX_BYTES);

export const AppRuntimeSettingsSchema = z
    .object({
        max_bundle_bytes: bundleBytes
            .meta({
                description:
                    'Configured allowance for the final minified, uncompressed server JavaScript entry file, in bytes. ' +
                    'Omission uses the deployment default. This does not change request/response size or worker memory limits.',
            })
            .optional(),
    })
    .meta({
        id: 'AppRuntimeSettings',
        description:
            'Managed app runtime overrides, separate from the manifest and immutable versions. ' +
            'Publishing or promoting a version must preserve these settings.',
    });

export const UpdateAppRuntimeSettingsPayloadSchema = z
    .strictObject({
        max_bundle_bytes: bundleBytes
            .nullable()
            .optional()
            .meta({
                description:
                    'Set a server bundle allowance in bytes; null removes the override; omission preserves it. ' +
                    'Requires app:manage in the app development project. The server must also reject values above ' +
                    'the deployment maximum, which may be lower than the absolute 32 MiB ceiling.',
            }),
    })
    .meta({ id: 'UpdateAppRuntimeSettingsPayload' });

export const AppRuntimeSettingsResponseSchema = z
    .object({
        settings: AppRuntimeSettingsSchema,
        bundle_limits: z.object({
            min_bytes: bundleBytes.meta({ description: 'Smallest configured allowance accepted by this deployment.' }),
            max_bytes: bundleBytes.meta({ description: 'Largest configured allowance accepted by this deployment.' }),
            default_bytes: bundleBytes.meta({ description: 'Allowance used when the app has no override.' }),
            effective_bytes: bundleBytes.meta({
                description:
                    'Allowance enforced for this app under the current deployment policy. Never exceeds max_bytes, ' +
                    'including when an existing override exceeds a subsequently lowered deployment maximum.',
            }),
        }),
    })
    .meta({ id: 'AppRuntimeSettingsResponse' });
