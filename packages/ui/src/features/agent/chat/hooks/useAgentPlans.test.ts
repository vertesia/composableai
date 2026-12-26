import { act, cleanup, renderHook } from '@testing-library/react';
import { type AgentMessage, AgentMessageType, inputClosedEvent } from '@vertesia/common';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { useAgentPlans } from './useAgentPlans.js';

const question: AgentMessage = {
    timestamp: 1,
    workflow_run_id: 'run-1',
    workstream_id: 'main',
    type: AgentMessageType.QUESTION,
    message: 'Help with a task',
};
const plan: AgentMessage = {
    ...question,
    timestamp: 2,
    type: AgentMessageType.PLAN,
    details: { plan: [{ id: 1, goal: 'Review the task', status: 'pending' }] },
};

describe('useAgentPlans sidebar visibility', () => {
    beforeEach(() => sessionStorage.clear());
    afterEach(cleanup);

    it('stays closed while history loads and when history has no plan', () => {
        const { result, rerender } = renderHook(({ messages }) => useAgentPlans(messages, true), {
            initialProps: { messages: [] as AgentMessage[] },
        });
        expect(result.current.showSlidingPanel).toBe(false);
        rerender({ messages: [question] });
        expect(result.current.showSlidingPanel).toBe(false);
    });

    it('opens when a plan arrives and resets for a new empty run', () => {
        const { result, rerender } = renderHook(({ messages }) => useAgentPlans(messages, true), {
            initialProps: { messages: [question] },
        });
        rerender({ messages: [question, plan] });
        expect(result.current.showSlidingPanel).toBe(true);
        expect(result.current.plans).toHaveLength(1);
        rerender({ messages: [] });
        expect(result.current.showSlidingPanel).toBe(false);
    });

    it('preserves manual opening when subsequent messages have no plan', () => {
        const { result, rerender } = renderHook(({ messages }) => useAgentPlans(messages, true), {
            initialProps: { messages: [question] },
        });
        act(() => result.current.setShowSlidingPanel(true));
        rerender({ messages: [question, { ...question, timestamp: 3, type: AgentMessageType.ANSWER }] });
        expect(result.current.showSlidingPanel).toBe(true);
    });
});

describe('the composer of a run that is not interactive', () => {
    afterEach(cleanup);

    it('stays while another prompt waits, and goes when the last one closes', () => {
        const ask = (request_id: string): AgentMessage => ({
            ...question,
            type: AgentMessageType.REQUEST_INPUT,
            details: { request_id },
        });
        const close = (request_id: string): AgentMessage => ({
            ...question,
            type: AgentMessageType.UPDATE,
            details: { event: inputClosedEvent({ request_id, reason: 'timeout' }) },
        });
        const messages = [ask('a'), ask('b'), close('a')];
        const { result, rerender } = renderHook(({ messages }) => useAgentPlans(messages, false), {
            initialProps: { messages },
        });
        expect(result.current.showInput).toBe(true);
        const answer: AgentMessage = { ...question, details: { request_input_response: { request_id: 'a' } } };
        rerender({ messages: [...messages, answer] });
        expect(result.current.showInput).toBe(true);
        rerender({ messages: [...messages, answer, close('b')] });
        expect(result.current.showInput).toBe(false);
    });
});

describe('useAgentPlans across workstreams', () => {
    beforeEach(() => sessionStorage.clear());
    afterEach(cleanup);

    const childPlan: AgentMessage = {
        ...plan,
        timestamp: 3,
        workstream_id: 'research',
        details: { plan: [{ id: 1, goal: 'Search the web', status: 'in_progress' }] },
    };
    const goals = (result: { current: ReturnType<typeof useAgentPlans> }) =>
        result.current.plans.map(({ plan }) => plan.plan[0]?.goal);

    it('keeps the main plan when a sub-agent posts its own', () => {
        const { result, rerender } = renderHook(({ messages }) => useAgentPlans(messages, true, 'all'), {
            initialProps: { messages: [question, plan] },
        });
        act(() => result.current.setShowSlidingPanel(false));
        rerender({ messages: [question, plan, childPlan] });
        expect(goals(result)).toEqual(['Review the task']);
        expect(result.current.showSlidingPanel).toBe(false);
    });

    it('shows the plan of the viewed workstream, and the main one for a workstream without a plan', () => {
        // The same timestamp must not make one plan hide the other.
        const messages = [question, plan, { ...childPlan, timestamp: plan.timestamp }];
        const { result, rerender } = renderHook(({ viewed }) => useAgentPlans(messages, true, viewed), {
            initialProps: { viewed: 'research' },
        });
        expect(goals(result)).toEqual(['Search the web']);
        expect(result.current.workstreamStatusMap.get(Number(plan.timestamp))?.get('1')).toBe('in_progress');
        rerender({ viewed: 'translation' });
        expect(goals(result)).toEqual(['Review the task']);
        expect(result.current.workstreamStatusMap.get(Number(plan.timestamp))?.get('1')).toBe('pending');
    });

    it('returns to the newest plan without opening the panel when the viewed workstream changes', () => {
        const messages = [question, plan, { ...plan, timestamp: 4 }, childPlan];
        const { result, rerender } = renderHook(({ viewed }) => useAgentPlans(messages, true, viewed), {
            initialProps: { viewed: 'main' },
        });
        act(() => {
            result.current.setActivePlanIndex(1);
            result.current.setShowSlidingPanel(false);
        });
        rerender({ viewed: 'research' });
        expect(result.current.activePlanIndex).toBe(0);
        expect(result.current.showSlidingPanel).toBe(false);
    });

    it('shows the plan of a conversation that has a single workstream other than main', () => {
        const { result } = renderHook(() => useAgentPlans([childPlan], true, 'all'));
        expect(goals(result)).toEqual(['Search the web']);
    });

    it('shows the main plan in the combined view, even next to a workstream named `all`', () => {
        const messages = [question, plan, { ...childPlan, workstream_id: 'all' }];
        const { result } = renderHook(() => useAgentPlans(messages, true, 'all'));
        expect(goals(result)).toEqual(['Review the task']);
    });

    it('shows the newest plan in the combined view when the main workstream has none', () => {
        const olderPlan = { ...plan, workstream_id: 'invoices' };
        const messages = [question, olderPlan, childPlan];
        const { result, rerender } = renderHook(({ viewed }) => useAgentPlans(messages, true, viewed), {
            initialProps: { viewed: 'all' },
        });
        expect(goals(result)).toEqual(['Search the web']);
        rerender({ viewed: 'main' });
        expect(goals(result)).toEqual([]);
    });
});
