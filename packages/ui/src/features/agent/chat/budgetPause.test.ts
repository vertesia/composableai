import { type AgentMessage, type AgentMessageDetails, AgentMessageType } from '@vertesia/common';
import { describe, expect, it } from 'vitest';
import {
    findBudgetPause,
    findRunBudgetRemaining,
    parseBudgetAmount,
    parseUsdAmount,
    suggestedBudgetAllocation,
} from './budgetPause';

function message(type: AgentMessageType, details?: Record<string, unknown>): AgentMessage {
    return {
        timestamp: 1,
        workflow_run_id: 'run-1',
        type,
        message: 'status',
        details: details as AgentMessageDetails | undefined,
    };
}

describe('findBudgetPause', () => {
    it('should report the usage of the latest awaiting_budget status', () => {
        const pause = findBudgetPause([
            message(AgentMessageType.ANSWER),
            message(AgentMessageType.IDLE, {
                status_reason: 'awaiting_budget',
                budget_used_units: 1_050_000,
                budget_limit_tokens: 1_000_000,
            }),
            message(AgentMessageType.QUESTION),
        ]);
        expect(pause).toEqual({ requestId: 'run-1:1', usedUnits: 1_050_000, limitTokens: 1_000_000 });
    });

    it('should clear the pause once a budget_allocated status follows it', () => {
        expect(
            findBudgetPause([
                message(AgentMessageType.IDLE, { status_reason: 'awaiting_budget' }),
                message(AgentMessageType.UPDATE, { status_reason: 'budget_allocated' }),
            ]),
        ).toBeUndefined();
    });

    it('should report a later pause after an earlier allocation', () => {
        expect(
            findBudgetPause([
                message(AgentMessageType.IDLE, { status_reason: 'awaiting_budget' }),
                message(AgentMessageType.UPDATE, { status_reason: 'budget_allocated' }),
                message(AgentMessageType.IDLE, { status_reason: 'awaiting_budget', budget_limit_tokens: 1_500_000 }),
            ]),
        ).toEqual({ requestId: 'run-1:1', usedUnits: undefined, limitTokens: 1_500_000 });
    });

    it('should find no pause in a conversation without budget statuses', () => {
        expect(findBudgetPause([message(AgentMessageType.ANSWER), message(AgentMessageType.IDLE)])).toBeUndefined();
    });
});

describe('suggestedBudgetAllocation', () => {
    it('should offer half the reached limit, rounded to 10,000', () => {
        expect(suggestedBudgetAllocation({ limitTokens: 1_234_567 })).toBe(620_000);
    });

    it('should offer at least 100,000', () => {
        expect(suggestedBudgetAllocation({ limitTokens: 50_000 })).toBe(100_000);
        expect(suggestedBudgetAllocation({})).toBe(100_000);
    });
});

describe('parseBudgetAmount', () => {
    it('should read a whole number, with or without digit grouping', () => {
        expect(parseBudgetAmount('150000')).toBe(150_000);
        expect(parseBudgetAmount(' 150,000 ')).toBe(150_000);
        expect(parseBudgetAmount('150 000')).toBe(150_000);
    });

    it('should reject zero, negatives, decimals and text', () => {
        for (const value of ['0', '-5', '1.5', '10k', '', 'more']) {
            expect(parseBudgetAmount(value)).toBeUndefined();
        }
    });
});

describe('parseUsdAmount', () => {
    it.each([
        ['5', 5],
        [' 1.50 ', 1.5],
        ['1,50', 1.5],
        ['0,5', 0.5],
        ['0,125', 0.125],
        ['1,2345', 1.2345],
        ['0.000000001', 0.000000001],
    ])('should read %j as %d', (value, expected) => {
        expect(parseUsdAmount(value)).toBe(expected);
    });

    it.each([
        '1,500',
        '1,500.00',
        '1.500,00',
        '1 500',
        '1,',
        ',5',
        '0',
        '0,00',
        '-5',
        '5 USD',
        '',
        '10000000,000000000',
    ])('should reject %j', (value) => {
        expect(parseUsdAmount(value)).toBeUndefined();
    });
});

it('tells a pause whose dollar amounts are hidden from one of a token budget', () => {
    const pause = (details: Record<string, unknown>) =>
        findBudgetPause([message(AgentMessageType.IDLE, { status_reason: 'awaiting_budget', ...details })]);
    expect(pause({ budget_mode: 'dollar' })).toMatchObject({ amountsHidden: true });
    expect(pause({ budget_mode: 'dollar', budget_limit_usd: 2 })).not.toHaveProperty('amountsHidden');
    expect(pause({ budget_mode: 'token' })).not.toHaveProperty('amountsHidden');
});

it('reads reported and estimated USD from persisted budget pause messages', () => {
    expect(
        findBudgetPause([
            message(AgentMessageType.IDLE, {
                status_reason: 'awaiting_budget',
                budget_limit_usd: 2,
                budget_reported_usd: 1.5,
                budget_estimated_usd: 0.6,
                budget_used_units: 50,
                budget_limit_tokens: 1000,
            }),
        ]),
    ).toEqual({
        requestId: 'run-1:1',
        limitUsd: 2,
        reportedUsd: 1.5,
        estimatedUsd: 0.6,
        usedUnits: 50,
        limitTokens: 1000,
    });
});

describe('remaining run budget', () => {
    const snapshot = (details: Record<string, unknown>) =>
        message(AgentMessageType.UPDATE, {
            budget_limit_tokens: 1000,
            budget_used_units: 200,
            ...details,
        });
    it('uses the latest top-up and ignores child and partial snapshots', () => {
        expect(
            findRunBudgetRemaining([
                snapshot({}),
                snapshot({ budget_limit_tokens: 2000 }),
                { ...snapshot({ budget_limit_tokens: 10 }), workstream_id: 'child' },
                message(AgentMessageType.UPDATE, { budget_used_units: 900 }),
            ]),
        ).toMatchObject({ limitTokens: 2000, remainingTokens: 1800 });
    });
    it('shows nothing for a dollar budget whose amounts are hidden, even after a snapshot that had them', () => {
        const amounts = { budget_mode: 'dollar', budget_limit_usd: 2, budget_reported_usd: 1, budget_estimated_usd: 0 };
        const hidden = { budget_mode: 'dollar' };
        expect(findRunBudgetRemaining([snapshot(amounts), snapshot(hidden)])).toBeUndefined();
    });
    it('subtracts reported and estimated USD and clamps soft-limit overshoot', () => {
        expect(
            findRunBudgetRemaining([
                snapshot({
                    budget_mode: 'dollar',
                    budget_limit_usd: 2,
                    budget_reported_usd: 1.5,
                    budget_estimated_usd: 0.25,
                    budget_used_units: 1100,
                    accounting_status: 'incomplete',
                }),
            ]),
        ).toEqual({ limitTokens: 1000, remainingTokens: 0, limitUsd: 2, remainingUsd: 0.25, incomplete: true });
    });
    it('omits missing, disabled and invalid budgets', () => {
        expect(findRunBudgetRemaining([])).toBeUndefined();
        expect(findRunBudgetRemaining([snapshot({ budget_limit_tokens: 0 })])).toBeUndefined();
        expect(findRunBudgetRemaining([snapshot({ budget_used_units: NaN })])).toBeUndefined();
    });
});
