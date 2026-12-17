import { describe, expect, it } from 'vitest';
import { validateApiRequest, validateApiResponse } from '../api-contract/index.js';
import {
    APP_RUNTIME_BUNDLE_MAX_BYTES,
    APP_RUNTIME_BUNDLE_MIN_BYTES,
    type AppRuntimeSettingsResponse,
} from '../app-runtime-settings.js';
import { AppRuntimeSettingsResponseSchema, UpdateAppRuntimeSettingsPayloadSchema } from './app-runtime-settings.js';

const MiB = 1024 * 1024;

describe('managed app runtime settings', () => {
    it.each([
        {},
        { max_bundle_bytes: null },
        { max_bundle_bytes: APP_RUNTIME_BUNDLE_MIN_BYTES },
        { max_bundle_bytes: APP_RUNTIME_BUNDLE_MAX_BYTES },
    ])('accepts preserve, reset and inclusive allowance boundaries: %j', (payload) => {
        expect(UpdateAppRuntimeSettingsPayloadSchema.safeParse(payload).success).toBe(true);
        expect(validateApiRequest('UpdateAppRuntimeSettingsPayload', payload).valid).toBe(true);
    });

    it.each([0, -1, 4 * MiB - 1, 32 * MiB + 1, 8 * MiB + 0.5, Number.MAX_SAFE_INTEGER, '8388608', true])(
        'rejects invalid bundle allowance %j in both the authoring and HTTP contracts',
        (max_bundle_bytes) => {
            const payload = { max_bundle_bytes };
            expect(UpdateAppRuntimeSettingsPayloadSchema.safeParse(payload).success).toBe(false);
            expect(validateApiRequest('UpdateAppRuntimeSettingsPayload', payload).valid).toBe(false);
        },
    );

    it.each(['bundle_limits', 'effective_bytes', 'max_body_bytes', 'max_rss_bytes', 'account', 'project'])(
        'does not let callers update the server policy or unrelated setting %s',
        (field) => {
            const payload = { max_bundle_bytes: 8 * MiB, [field]: 16 * MiB };
            expect(UpdateAppRuntimeSettingsPayloadSchema.safeParse(payload).success).toBe(false);
            expect(validateApiRequest('UpdateAppRuntimeSettingsPayload', payload).valid).toBe(false);
        },
    );

    it.each([undefined, 16 * MiB, 32 * MiB])(
        'reports inherited and configured allowances independently of a lower deployment ceiling: %s',
        (max_bundle_bytes) => {
            const response: AppRuntimeSettingsResponse = {
                settings: max_bundle_bytes === undefined ? {} : { max_bundle_bytes },
                bundle_limits: {
                    min_bytes: APP_RUNTIME_BUNDLE_MIN_BYTES,
                    max_bytes: 16 * MiB,
                    default_bytes: 8 * MiB,
                    effective_bytes: Math.min(max_bundle_bytes ?? 8 * MiB, 16 * MiB),
                },
            };
            expect(AppRuntimeSettingsResponseSchema.safeParse(response).success).toBe(true);
            expect(validateApiResponse('AppRuntimeSettingsResponse', response).valid).toBe(true);
        },
    );

    it('does not expose runtime overrides in manifest or package contracts', () => {
        const manifest = {
            name: 'tools-app',
            publisher: 'Example',
            title: 'Tools',
            description: 'Tool server',
            visibility: 'private',
            status: 'beta',
        };
        const runtime_settings = { max_bundle_bytes: 16 * MiB };
        for (const component of ['AppManifestData', 'UpdateAppPayload'] as const) {
            expect(validateApiRequest(component, manifest).valid).toBe(true);
            expect(validateApiRequest(component, { ...manifest, runtime_settings }).valid).toBe(false);
        }
        expect(validateApiResponse('AppPackage', {}).valid).toBe(true);
        expect(validateApiResponse('AppPackage', { runtime_settings }).valid).toBe(false);
    });
});
