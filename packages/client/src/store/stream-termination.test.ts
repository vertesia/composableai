import { type AgentMessage, AgentMessageType, type CompactMessage } from '@vertesia/common';
import { describe, expect, it } from 'vitest';
import { shouldCloseAgentRunStream, shouldCloseCompactRunStream, tellsRunState } from './stream-termination.js';

describe('stream termination', () => {
    const rootRunId = 'root-run';

    it("tells the run's state from its own messages, not from a child's or its budget accounting", () => {
        const update = (extra: Partial<AgentMessage>): AgentMessage => ({
            type: AgentMessageType.UPDATE,
            timestamp: 1,
            workflow_run_id: rootRunId,
            message: 'Working on it',
            workstream_id: 'main',
            ...extra,
        });
        const details = { budget_used_units: 12 };

        // Every update of a run with a budget carries its usage: that alone does not make it an accounting message.
        expect(tellsRunState(update({ details }), rootRunId)).toBe(true);
        expect(tellsRunState(update({ details, message: 'Run budget usage updated.' }), rootRunId)).toBe(false);
        expect(tellsRunState(update({ workstream_id: 'research-task' }), rootRunId)).toBe(false);
        expect(tellsRunState(update({ details: { process_run_id: 'child-run' } }), rootRunId)).toBe(false);
    });

    it('closes agent streams on the root run completion', () => {
        const message: AgentMessage = {
            type: AgentMessageType.COMPLETE,
            timestamp: Date.now(),
            workflow_run_id: rootRunId,
            message: 'root complete',
            workstream_id: 'main',
            details: {
                process_run_id: rootRunId,
            },
        };

        expect(shouldCloseAgentRunStream(message, rootRunId)).toBe(true);
    });

    it('keeps agent streams open for child process completion on main', () => {
        const message: AgentMessage = {
            type: AgentMessageType.COMPLETE,
            timestamp: Date.now(),
            workflow_run_id: rootRunId,
            message: 'child complete',
            workstream_id: 'main',
            details: {
                process_run_id: 'child-run',
            },
        };

        expect(shouldCloseAgentRunStream(message, rootRunId)).toBe(false);
    });

    it('keeps compact streams open for child process completion on main', () => {
        const message: CompactMessage = {
            t: AgentMessageType.COMPLETE,
            m: 'child complete',
            d: {
                process_run_id: 'child-run',
            },
        };

        expect(shouldCloseCompactRunStream(message, rootRunId)).toBe(false);
    });

    it('still closes streams for main completion without process metadata', () => {
        const message: CompactMessage = {
            t: AgentMessageType.COMPLETE,
            m: 'conversation complete',
        };

        expect(shouldCloseCompactRunStream(message, rootRunId)).toBe(true);
    });

    it('keeps interactive root streams open when the conversation becomes idle', () => {
        const message: AgentMessage = {
            type: AgentMessageType.IDLE,
            timestamp: Date.now(),
            workflow_run_id: rootRunId,
            message: 'Waiting for your command...',
            workstream_id: 'main',
        };

        expect(shouldCloseAgentRunStream(message, rootRunId)).toBe(false);
        expect(shouldCloseAgentRunStream(message, rootRunId, true)).toBe(true);
    });

    it('keeps compact streams open when a child workstream becomes idle', () => {
        const message: CompactMessage = {
            t: AgentMessageType.IDLE,
            m: 'Child waiting',
            w: 'implementation',
        };

        expect(shouldCloseCompactRunStream(message, rootRunId)).toBe(false);
        expect(shouldCloseCompactRunStream(message, rootRunId, true)).toBe(false);
    });
    it('closes agent streams when the main workstream terminates', () => {
        const message: AgentMessage = {
            type: AgentMessageType.TERMINATED,
            timestamp: Date.now(),
            workflow_run_id: rootRunId,
            message: 'conversation terminated',
            workstream_id: 'main',
        };

        expect(shouldCloseAgentRunStream(message, rootRunId)).toBe(true);
    });

    it('closes agent streams when a termination has no workstream id', () => {
        const message: AgentMessage = {
            type: AgentMessageType.TERMINATED,
            timestamp: Date.now(),
            workflow_run_id: rootRunId,
            message: 'conversation terminated',
        };

        expect(shouldCloseAgentRunStream(message, rootRunId)).toBe(true);
    });

    it('keeps agent streams open when a sub-agent workstream terminates', () => {
        const message: AgentMessage = {
            type: AgentMessageType.TERMINATED,
            timestamp: Date.now(),
            workflow_run_id: rootRunId,
            message: 'sub-agent terminated',
            workstream_id: 'research-task',
        };

        expect(shouldCloseAgentRunStream(message, rootRunId)).toBe(false);
        expect(shouldCloseAgentRunStream(message, rootRunId, true)).toBe(false);
    });

    it('keeps agent streams open for child process termination on main', () => {
        const message: AgentMessage = {
            type: AgentMessageType.TERMINATED,
            timestamp: Date.now(),
            workflow_run_id: rootRunId,
            message: 'child terminated',
            workstream_id: 'main',
            details: {
                process_run_id: 'child-run',
            },
        };

        expect(shouldCloseAgentRunStream(message, rootRunId)).toBe(false);
    });

    it('closes compact streams when the main workstream terminates', () => {
        expect(
            shouldCloseCompactRunStream({ t: AgentMessageType.TERMINATED, m: 'terminated', w: 'main' }, rootRunId),
        ).toBe(true);
        expect(shouldCloseCompactRunStream({ t: AgentMessageType.TERMINATED, m: 'terminated' }, rootRunId)).toBe(true);
        expect(
            shouldCloseCompactRunStream(
                { t: AgentMessageType.TERMINATED, m: 'terminated', w: 'main', d: { process_run_id: rootRunId } },
                rootRunId,
            ),
        ).toBe(true);
    });

    it('keeps compact streams open when a sub-agent workstream terminates', () => {
        const message: CompactMessage = {
            t: AgentMessageType.TERMINATED,
            m: 'sub-agent terminated',
            w: 'research-task',
        };

        expect(shouldCloseCompactRunStream(message, rootRunId)).toBe(false);
        expect(shouldCloseCompactRunStream(message, rootRunId, true)).toBe(false);
    });

    it('keeps compact streams open for child process termination on main', () => {
        const message: CompactMessage = {
            t: AgentMessageType.TERMINATED,
            m: 'child terminated',
            w: 'main',
            d: {
                process_run_id: 'child-run',
            },
        };

        expect(shouldCloseCompactRunStream(message, rootRunId)).toBe(false);
    });

    it('keeps compact streams open when a sub-agent workstream completes', () => {
        const message: CompactMessage = {
            t: AgentMessageType.COMPLETE,
            m: 'sub-agent complete',
            w: 'research-task',
        };

        expect(shouldCloseCompactRunStream(message, rootRunId)).toBe(false);
    });
});
