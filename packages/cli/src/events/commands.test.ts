import { Command } from 'commander';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createEventSubscription, pollEventFeed, updateEventSubscription } from './commands.js';

const mocks = vi.hoisted(() => ({ create: vi.fn(), update: vi.fn(), readJsonFile: vi.fn(), pollFeed: vi.fn() }));
vi.mock('../client.js', () => ({
    getClient: async () => ({ store: { events: { subscriptions: mocks, pollFeed: mocks.pollFeed } } }),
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

describe('event feed CLI', () => {
    it('sends the type alone on a first poll and prints the page', async () => {
        const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
        const page = { events: [], cursor: 'c1', truncated: false, has_more: false };
        mocks.pollFeed.mockResolvedValue(page);
        await pollEventFeed(new Command(), 'document_processed', {});
        expect(mocks.pollFeed).toHaveBeenCalledWith({ type: 'document_processed' });
        expect(JSON.parse(log.mock.calls[0][0] as string)).toEqual(page);
    });

    it('passes the cursor, the limits and the resource filter', async () => {
        vi.spyOn(console, 'log').mockImplementation(() => undefined);
        mocks.pollFeed.mockResolvedValue({ events: [], cursor: 'c2', truncated: false, has_more: false });
        await pollEventFeed(new Command(), 'agent_run_completed', {
            cursor: 'c1',
            limit: '10',
            maxAgeMs: '300000',
            resourceId: 'run-1',
        });
        expect(mocks.pollFeed).toHaveBeenCalledWith({
            type: 'agent_run_completed',
            cursor: 'c1',
            limit: 10,
            max_age_ms: 300000,
            resource_id: 'run-1',
        });
    });

    it('refuses an unknown event type without calling the API', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => undefined);
        vi.spyOn(process, 'exit').mockImplementation(() => {
            throw new Error('exit');
        });
        await expect(pollEventFeed(new Command(), 'run_failed', {})).rejects.toThrow('exit');
        expect(mocks.pollFeed).not.toHaveBeenCalled();
    });
});
