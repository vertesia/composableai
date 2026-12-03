import { describe, expect, it } from 'vitest';
import {
    WEBHOOK_DELIVERY_ID_PATTERN,
    withWorkflowNotificationDeliveryId,
    workflowNotificationDeliveryId,
} from './webhook-delivery.js';

describe('webhook delivery ids', () => {
    it('builds delivery ids without a dot or a space', () => {
        expect(workflowNotificationDeliveryId('3f2a-run.1', 'workflow completed')).toBe(
            '3f2a-run_1:workflow_completed',
        );
        expect(WEBHOOK_DELIVERY_ID_PATTERN.test('3f2a-run_1:workflow_completed')).toBe(true);
        expect(WEBHOOK_DELIVERY_ID_PATTERN.test('a.b')).toBe(false);
    });

    it('adds the position of a later notification of the same run and event', () => {
        expect(workflowNotificationDeliveryId('run-1', 'workflow_completed', 0)).toBe('run-1:workflow_completed');
        expect(workflowNotificationDeliveryId('run-1', 'workflow_completed', 2)).toBe('run-1:workflow_completed:2');
        expect(workflowNotificationDeliveryId('r'.repeat(300), 'e', 3)).toMatch(/^r{254}:3$/);
    });

    it('keeps a valid delivery id the caller set and replaces any other', () => {
        expect(withWorkflowNotificationDeliveryId(undefined, 'run-1', 'done', 0)).toBeUndefined();
        expect(withWorkflowNotificationDeliveryId({ a: 'b' }, 'run-1', 'done', 0)).toEqual({ a: 'b' });
        expect(withWorkflowNotificationDeliveryId(undefined, 'run-1', 'done', 2)).toEqual({
            'X-Vertesia-Delivery-Id': 'run-1:done:2',
        });
        expect(
            withWorkflowNotificationDeliveryId({ 'x-vertesia-delivery-id': 'intent-1' }, 'run-1', 'done', 1),
        ).toEqual({ 'x-vertesia-delivery-id': 'intent-1' });
        // A dot cannot be a webhook-id: replaced by the id of this notification.
        expect(
            withWorkflowNotificationDeliveryId({ 'x-vertesia-delivery-id': 'bad.id', a: 'b' }, 'run-1', 'done', 1),
        ).toEqual({ a: 'b', 'X-Vertesia-Delivery-Id': 'run-1:done:1' });
    });
});
