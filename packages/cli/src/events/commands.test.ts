import { Command } from 'commander';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createEventSubscription, rotateEventSubscriptionSecret, updateEventSubscription } from './commands.js';

const mocks = vi.hoisted(() => ({ create: vi.fn(), update: vi.fn(), retrieve: vi.fn(), readJsonFile: vi.fn() }));
vi.mock('../client.js', () => ({
    getClient: async () => ({ store: { events: { subscriptions: mocks } } }),
}));
vi.mock('../utils/stdio.js', () => ({ readJsonFile: mocks.readJsonFile, writeFile: vi.fn() }));
afterEach(() => {
    vi.restoreAllMocks();
    vi.clearAllMocks();
});

describe('event subscription CLI', () => {
    it('passes full replacement and media settings through create, retaining immutable identity on update', async () => {
        vi.spyOn(console, 'log').mockImplementation(() => undefined);
        const payload = {
            name: 'Low intake',
            overrides_system_subscription_id: 'sys:StandardIntake',
            filter: {},
            run_as_role: 'automation',
            target: {
                type: 'workflow',
                endpoint: 'StandardIntake',
                vars: {
                    media_analysis: {
                        image: { interaction: 'custom:Image', config: { inference_profile: 'image-profile' } },
                    },
                },
            },
        };
        mocks.readJsonFile.mockReturnValue(payload);
        mocks.create.mockResolvedValue({ subscription: { id: 'subscription-1' } });
        mocks.update.mockResolvedValue({ subscription: { id: 'subscription-1' } });
        await createEventSubscription(new Command(), { file: 'intake.json' });
        expect(mocks.create).toHaveBeenCalledWith(payload);
        await updateEventSubscription(new Command(), 'subscription-1', { file: 'intake.json' });
        const { overrides_system_subscription_id: _immutable, ...update } = payload;
        expect(mocks.update).toHaveBeenCalledWith('subscription-1', update);
    });
});

it.each([42, ['sys:StandardIntake'], {}, null])(
    'rejects malformed replacement identity %j without creating an additive subscription',
    async (id) => {
        mocks.readJsonFile.mockReturnValue({
            name: 'Intake',
            filter: {},
            target: { type: 'workflow', endpoint: 'StandardIntake' },
            run_as_role: 'automation',
            overrides_system_subscription_id: id,
        });
        await expect(createEventSubscription(new Command(), { file: 'intake.json' })).rejects.toThrow(
            'overrides_system_subscription_id must be a string',
        );
        expect(mocks.create).not.toHaveBeenCalled();
    },
);

describe('rotate-secret', () => {
    const signedTarget = {
        type: 'webhook',
        url: 'https://receiver.example/events',
        has_secret: true,
        signing_mode: 'signed',
        secret_label: 'whsec_...abcdef',
        secret_generation: 2,
        headers: { 'x-tenant': 'acme' },
        timeout_ms: 5000,
    };

    it('sends the current target back with rotate_signing_secret and prints the new secret once', async () => {
        const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
        mocks.retrieve.mockResolvedValue({ id: 'subscription-1', target: signedTarget });
        mocks.update.mockResolvedValue({
            subscription: {
                id: 'subscription-1',
                target: { ...signedTarget, secret_generation: 3, previous_secret_until: '2026-12-04T10:00:00.000Z' },
            },
            webhook_signing_secret: 'whsec_new',
        });

        await rotateEventSubscriptionSecret(new Command(), 'subscription-1');

        expect(mocks.update).toHaveBeenCalledWith('subscription-1', {
            target: { ...signedTarget, rotate_signing_secret: true },
        });
        expect(log).toHaveBeenCalledWith('Webhook signing secret', 'whsec_new');
        expect(log).toHaveBeenCalledWith('The previous secret also signs until', '2026-12-04T10:00:00.000Z');
    });

    it.each([
        { type: 'webhook', url: 'https://receiver.example', has_secret: false, signing_mode: 'legacy_unsigned' },
        { type: 'workflow', endpoint: 'StandardIntake' },
    ])('refuses a subscription without a signing secret (%j)', async (target) => {
        mocks.retrieve.mockResolvedValue({ id: 'subscription-1', target });

        await expect(rotateEventSubscriptionSecret(new Command(), 'subscription-1')).rejects.toThrow(
            'is not a signed webhook',
        );
        expect(mocks.update).not.toHaveBeenCalled();
    });

    it('fails when the server returns no secret', async () => {
        vi.spyOn(console, 'log').mockImplementation(() => undefined);
        mocks.retrieve.mockResolvedValue({ id: 'subscription-1', target: signedTarget });
        mocks.update.mockResolvedValue({ subscription: { id: 'subscription-1', target: signedTarget } });

        await expect(rotateEventSubscriptionSecret(new Command(), 'subscription-1')).rejects.toThrow(
            'no new signing secret',
        );
    });
});
