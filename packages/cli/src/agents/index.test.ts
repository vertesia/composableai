import { AgentMessageType, type WorkflowRunWithDetails } from '@vertesia/common';
import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { registerAgentsCommand } from './index.js';

const mocks = vi.hoisted(() => ({
    start: vi.fn(),
    retrieve: vi.fn(),
    retrieveRun: vi.fn(),
    getRunDetails: vi.fn(),
    retrieveMessages: vi.fn(),
    getHistory: vi.fn(),
    getContext: vi.fn(),
    tasks: { list: vi.fn(async () => []) },
    sendSignal: vi.fn(),
    writeFile: vi.fn(),
}));
vi.mock('../client.js', () => ({ getClient: async () => ({ agents: mocks, tasks: mocks.tasks }) }));
vi.mock('../utils/stdio.js', () => ({ writeFile: mocks.writeFile, readFile: vi.fn(), readStdin: vi.fn() }));

const details = (mode: 'snapshot' | 'delta', next = 'next'): WorkflowRunWithDetails => ({
    started_at: null,
    closed_at: null,
    history: { type: 'agent', mode, next_from: next, agentTasks: [] },
});
async function inspect(...options: string[]) {
    const program = new Command().exitOverride();
    registerAgentsCommand(program);
    await program.parseAsync(['agents', 'inspect', '0123456789abcdef01234567', ...options], { from: 'user' });
}

beforeEach(() => {
    vi.clearAllMocks();
    mocks.retrieveRun.mockResolvedValue({ id: '0123456789abcdef01234567', run_kind: 'agent' });
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
    vi.restoreAllMocks();
    setTerminal(stdoutIsTTY);
});

const stdoutIsTTY = process.stdout.isTTY;
function setTerminal(isTTY: boolean | undefined) {
    Object.defineProperty(process.stdout, 'isTTY', { value: isTTY, configurable: true, writable: true });
}

describe('agents inspect run id', () => {
    it('refuses a uuid, which is a Temporal run id, and names the scaffold status command', async () => {
        const program = new Command().exitOverride();
        registerAgentsCommand(program);
        const parse = program.parseAsync(['agents', 'inspect', '01a21321-0e46-72b6-a12c-3369ed6313da'], {
            from: 'user',
        });
        await expect(parse).rejects.toThrow(/apps builder scaffolds status/);
        expect(mocks.retrieveRun).not.toHaveBeenCalled();
    });

    it('accepts the AgentRun:<id> workflow id that other commands print', async () => {
        const program = new Command().exitOverride();
        registerAgentsCommand(program);
        await program.parseAsync(['agents', 'inspect', 'AgentRun:0123456789abcdef01234567'], { from: 'user' });
        expect(mocks.retrieveRun).toHaveBeenLastCalledWith('0123456789abcdef01234567');
    });
});

describe('agents inspect history cursors', () => {
    it('preserves the initial snapshot and next cursor in JSON output', async () => {
        const snapshot = details('snapshot');
        mocks.getRunDetails.mockResolvedValue(snapshot);
        await inspect('--details', '--json');
        expect(mocks.getRunDetails).toHaveBeenCalledWith('0123456789abcdef01234567', {
            includeHistory: true,
            hydratePayloads: true,
            from: undefined,
        });
        expect(JSON.parse(vi.mocked(console.log).mock.calls[0][0])).toEqual({
            run: { id: '0123456789abcdef01234567', run_kind: 'agent' },
            details: snapshot,
        });
    });

    it('forwards an opaque cursor unchanged and implies details and JSON output', async () => {
        const delta = details('delta');
        mocks.getRunDetails.mockResolvedValue(delta);
        await inspect('--from', 'opaque/+==');
        expect(mocks.getRunDetails).toHaveBeenCalledExactlyOnceWith('0123456789abcdef01234567', {
            includeHistory: true,
            hydratePayloads: true,
            from: 'opaque/+==',
        });
        expect(JSON.parse(vi.mocked(console.log).mock.calls[0][0]).details).toEqual(delta);
    });

    it('writes snapshot fallback unchanged to a file without stdout', async () => {
        const snapshot = details('snapshot');
        mocks.getRunDetails.mockResolvedValue(snapshot);
        await inspect('--from', 'expired', '--output', 'history.json');
        expect(JSON.parse(mocks.writeFile.mock.calls[0][1]).details).toEqual(snapshot);
        expect(mocks.writeFile.mock.calls[0][0]).toBe('history.json');
        expect(console.log).not.toHaveBeenCalled();
    });

    it('does not remember cursors or merge responses between invocations', async () => {
        mocks.getRunDetails.mockResolvedValueOnce(details('delta')).mockResolvedValueOnce(details('snapshot'));
        await inspect('--from', 'previous');
        await inspect('--details', '--json');
        expect(mocks.getRunDetails.mock.calls[1]).toEqual([
            '0123456789abcdef01234567',
            { includeHistory: true, hydratePayloads: true, from: undefined },
        ]);
        expect(JSON.parse(vi.mocked(console.log).mock.calls[1][0]).details).toEqual(details('snapshot'));
    });
});

it('passes the runtime inference profile to agent and process starts', async () => {
    mocks.start.mockResolvedValue({ id: '0123456789abcdef01234567' });
    for (const target of [['sys:GeneralAgent'], ['--process-id', 'process-1']]) {
        const program = new Command().exitOverride();
        registerAgentsCommand(program);
        await program.parseAsync(
            ['agents', 'start', ...target, '--inference-profile', '0123456789abcdef01234567', '--no-stream', '--json'],
            { from: 'user' },
        );
    }
    expect(mocks.start).toHaveBeenCalledTimes(2);
    for (const [payload] of mocks.start.mock.calls) {
        expect(payload.config.inference_profile).toBe('0123456789abcdef01234567');
    }
});

describe('agents inspect process failure', () => {
    it('prints the failed node and its reason in the process summary', async () => {
        mocks.retrieveRun.mockResolvedValue({
            id: '0123456789abcdef01234567',
            run_kind: 'process',
            run_type: 'programmatic',
            status: 'failed',
            process_definition_snapshot: { process: 'app-development-managed' },
            process_state: {
                current_node: 'designer',
                sequence: 8,
                node_history: [
                    { node: 'architect', status: 'completed', context_diff: {}, entered_at: '2026-11-25T15:57:00Z' },
                    {
                        node: 'designer',
                        status: 'failed',
                        context_diff: { error: 'Agent node "designer" produced no parseable output.' },
                        entered_at: '2026-11-25T15:58:02Z',
                    },
                ],
            },
        });
        mocks.getHistory.mockResolvedValue({
            run_id: '0123456789abcdef01234567',
            current_node: 'designer',
            node_history: [],
        });
        mocks.getContext.mockResolvedValue({
            run_id: '0123456789abcdef01234567',
            current_node: 'designer',
            context: {},
        });
        await inspect();
        const printed = vi
            .mocked(console.log)
            .mock.calls.map((call) => String(call[0]))
            .join('\n');
        expect(printed).toContain('failed_node: designer');
        expect(printed).toContain('error: Agent node "designer" produced no parseable output.');
    });
});

const RUN = '0123456789abcdef01234567';

async function runAgents(...args: string[]) {
    const program = new Command().exitOverride();
    registerAgentsCommand(program);
    await program.parseAsync(['agents', ...args], { from: 'user' });
}

function printedText(): string {
    return vi
        .mocked(console.log)
        .mock.calls.map((call) => String(call[0]))
        .join('\n');
}

/** The id the CLI put on the message it sent, which the run's echo carries back as `details.ack`. */
function sentMessageId(): string {
    return mocks.sendSignal.mock.calls[0][2].client_message_id;
}

// The feed of an App Builder conversation as it was stored: the earlier turn, then the reply to a progress question.
const EARLIER_TURN = [
    { type: AgentMessageType.QUESTION, timestamp: 1000, message: 'Build the recipe blog' },
    { type: AgentMessageType.ANSWER, timestamp: 2000, message: 'The blog is built.' },
    { type: AgentMessageType.IDLE, timestamp: 3000, message: 'Waiting for your command...' },
];

function replyTurn(ack: string) {
    return [
        // Posted by work that was going on before the message arrived: not a reply to it.
        { type: AgentMessageType.UPDATE, timestamp: 3500, message: 'Run budget usage updated.' },
        {
            type: AgentMessageType.QUESTION,
            timestamp: 4000,
            message: 'How is it going?',
            details: { event_class: 'user_content', ack },
        },
        {
            type: AgentMessageType.THOUGHT,
            timestamp: 4500,
            message: 'Running app_check',
            details: { tool: 'app_check' },
        },
        { type: AgentMessageType.ANSWER, timestamp: 5000, message: 'Done: the about page loads.' },
        { type: AgentMessageType.IDLE, workstream_id: 'subagent-1', timestamp: 5500, message: 'Sub-agent idle' },
        { type: AgentMessageType.PLAN, timestamp: 6000, message: 'Plan updated with 2 task changes' },
        { type: AgentMessageType.ANSWER, timestamp: 7000, message: 'All six plan steps are complete.' },
        { type: AgentMessageType.IDLE, timestamp: 8000, message: 'Waiting for your command...' },
    ];
}

describe('agents message', () => {
    beforeEach(() => {
        setTerminal(true);
        mocks.sendSignal.mockResolvedValue({ status: 'ok', message: 'Signal UserInput sent' });
        mocks.retrieve.mockResolvedValue({ id: RUN, status: 'running' });
    });

    it("prints the agent's reply to the message as plain text and returns once the agent waits", async () => {
        mocks.retrieveMessages.mockImplementation(async (_id: string, since?: number) =>
            since === undefined ? EARLIER_TURN : replyTurn(sentMessageId()).filter((m) => m.timestamp > since),
        );
        await runAgents('message', RUN, 'How is it going?');

        expect(mocks.sendSignal).toHaveBeenCalledWith(RUN, 'UserInput', {
            message: 'How is it going?',
            client_message_id: expect.any(String),
        });
        // Read from the newest message before the send, so the earlier turn is not taken for the reply.
        expect(mocks.retrieveMessages).toHaveBeenLastCalledWith(RUN, 3000, { timeoutMs: 30_000 });
        const printed = printedText();
        expect(printed).toContain('Agent: Done: the about page loads.');
        expect(printed).toContain('Agent: All six plan steps are complete.');
        expect(printed).toContain(`The agent is waiting for your next message: agents message ${RUN} "<message>"`);
        expect(printed).not.toMatch(/The blog is built|Run budget usage|Running app_check|Sub-agent idle/);
        expect(printed).not.toContain('agents stream');
    });

    it('says the agent is still working when the wait ends, and how to read the rest', async () => {
        mocks.retrieveMessages.mockImplementation(async (_id: string, since?: number) =>
            since === undefined
                ? EARLIER_TURN
                : replyTurn(sentMessageId()).filter((m) => m.timestamp > since && m.timestamp <= 4500),
        );
        await runAgents('message', RUN, 'How is it going?', '--wait', '0.05');

        const printed = printedText();
        expect(printed).toContain('The agent has not written to you yet after 0.05s.');
        expect(printed).toContain(
            'The agent is still working. Last activity at 1970-01-01T00:00:04Z: Running app_check',
        );
        expect(printed).toContain(`agents messages ${RUN} --since 4500 --wait 60`);
    });

    // A builder answers a question asked mid-work with its next tool call, and goes on working.
    it('prints what the agent wrote with a tool call as its reply, and skips the thinking marker', async () => {
        const midWork = (ack: string) => [
            {
                type: AgentMessageType.QUESTION,
                timestamp: 4000,
                message: 'How much has this cost so far?',
                details: { event_class: 'user_content', ack },
            },
            {
                type: AgentMessageType.THOUGHT,
                timestamp: 4200,
                message: "I can't see what this work has cost, so I can't give you a figure. I'll keep going.",
                details: { event_class: 'activity', display_role: 'tool_preamble', tools: ['execute_shell'] },
            },
            {
                type: AgentMessageType.THOUGHT,
                timestamp: 4300,
                message: 'Counting the sighting reports...',
                details: { event_class: 'activity', tool: 'execute_shell', tool_event: 'started' },
            },
            {
                type: AgentMessageType.THOUGHT,
                timestamp: 4400,
                message: 'Thinking...',
                details: { event_class: 'activity', display_role: 'thinking' },
            },
        ];
        mocks.retrieveMessages.mockImplementation(async (_id: string, since?: number) =>
            since === undefined ? EARLIER_TURN : midWork(sentMessageId()).filter((m) => m.timestamp > since),
        );
        await runAgents('message', RUN, 'How much has this cost so far?', '--wait', '0.05');

        const printed = printedText();
        expect(printed).toContain("Agent: I can't see what this work has cost, so I can't give you a figure.");
        expect(printed).not.toContain('has not written to you yet');
        expect(printed).toContain(
            'The agent is still working. Last activity at 1970-01-01T00:00:04Z: Counting the sighting reports...',
        );
        expect(printed).not.toContain('Thinking...');
    });

    it('stops waiting when the run ends without a closing message', async () => {
        mocks.retrieveMessages.mockImplementation(async (_id: string, since?: number) =>
            since === undefined
                ? EARLIER_TURN
                : replyTurn(sentMessageId()).filter((m) => m.timestamp > since && m.timestamp <= 5000),
        );
        mocks.retrieve.mockResolvedValue({ id: RUN, status: 'failed' });
        await runAgents('message', RUN, 'How is it going?');

        const printed = printedText();
        expect(printed).toContain('Agent: Done: the about page loads.');
        expect(printed).toContain('The run has ended (failed).');
    });

    it('returns at once with --no-wait and names the command that reads the reply', async () => {
        await runAgents('message', RUN, 'hi', '--no-wait');
        expect(mocks.sendSignal).toHaveBeenCalledWith(RUN, 'UserInput', { message: 'hi' });
        expect(mocks.retrieveMessages).not.toHaveBeenCalled();
        const printed = printedText();
        expect(printed).toContain('Signal UserInput sent');
        expect(printed).toContain(`agents messages ${RUN} --wait 60`);
    });

    it('sends to a supervised process run without waiting, since its supervisor answers elsewhere', async () => {
        mocks.retrieveRun.mockResolvedValue({ id: RUN, run_kind: 'process' });
        await runAgents('message', RUN, 'skip the review node');
        expect(mocks.sendSignal).toHaveBeenCalledWith(RUN, 'UserInput', { message: 'skip the review node' });
        expect(mocks.retrieveMessages).not.toHaveBeenCalled();
        expect(printedText()).toContain(`agents stream ${RUN}`);
    });

    it('keeps --no-wait --json output to the raw response only', async () => {
        await runAgents('message', RUN, 'hi', '--no-wait', '--json');
        expect(JSON.parse(printedText())).toEqual({ status: 'ok', message: 'Signal UserInput sent' });
    });

    it('prints the JSON response on stdout and the next steps on stderr when piped', async () => {
        setTerminal(false);
        await runAgents('message', RUN, 'hi', '--no-wait');
        expect(JSON.parse(printedText())).toEqual({ status: 'ok', message: 'Signal UserInput sent' });
        expect(vi.mocked(console.error).mock.calls.flat().join('\n')).toContain(`agents messages ${RUN} --wait 60`);
    });

    it('adds the replies and where the conversation stands to the --json response', async () => {
        mocks.retrieveMessages.mockImplementation(async (_id: string, since?: number) =>
            since === undefined ? EARLIER_TURN : replyTurn(sentMessageId()).filter((m) => m.timestamp > since),
        );
        await runAgents('message', RUN, 'How is it going?', '--json');
        expect(JSON.parse(printedText())).toEqual({
            status: 'ok',
            message: 'Signal UserInput sent',
            replies: [
                { timestamp: 5000, speaker: 'Agent', text: 'Done: the about page loads.' },
                { timestamp: 7000, speaker: 'Agent', text: 'All six plan steps are complete.' },
            ],
            conversation_state: 'waiting_for_message',
            run_status: 'running',
            since: 8000,
        });
    });
});

describe('agents messages', () => {
    beforeEach(() => {
        setTerminal(true);
        mocks.retrieve.mockResolvedValue({ id: RUN, status: 'running' });
        mocks.retrieveMessages.mockResolvedValue([...EARLIER_TURN, ...replyTurn('ack-1')]);
    });

    it('prints the conversation without tool events, and where it stands', async () => {
        await runAgents('messages', RUN);
        const lines = vi.mocked(console.log).mock.calls.map((call) => String(call[0]));
        expect(lines).toEqual([
            '1970-01-01T00:00:01Z User: Build the recipe blog',
            '1970-01-01T00:00:02Z Agent: The blog is built.',
            '1970-01-01T00:00:04Z User: How is it going?',
            '1970-01-01T00:00:05Z Agent: Done: the about page loads.',
            '1970-01-01T00:00:07Z Agent: All six plan steps are complete.',
            `The agent is waiting for your next message: agents message ${RUN} "<message>"`,
        ]);
    });

    it('prints only the last messages with --last, and only newer ones with --since', async () => {
        await runAgents('messages', RUN, '--last', '1');
        await runAgents('messages', RUN, '--since', '4000');
        const lines = vi.mocked(console.log).mock.calls.map((call) => String(call[0]));
        expect(lines.filter((line) => line.includes(': '))).toEqual([
            '1970-01-01T00:00:07Z Agent: All six plan steps are complete.',
            `The agent is waiting for your next message: agents message ${RUN} "<message>"`,
            '1970-01-01T00:00:05Z Agent: Done: the about page loads.',
            '1970-01-01T00:00:07Z Agent: All six plan steps are complete.',
            `The agent is waiting for your next message: agents message ${RUN} "<message>"`,
        ]);
    });

    it('says the agent is waiting for an answer after it asked a question', async () => {
        mocks.retrieveMessages.mockResolvedValue([
            ...EARLIER_TURN,
            { type: AgentMessageType.QUESTION, timestamp: 4000, message: 'Add a footer' },
            { type: AgentMessageType.REQUEST_INPUT, timestamp: 5000, message: 'Which wording should it use?' },
            { type: AgentMessageType.IDLE, timestamp: 6000, message: 'Waiting for your command...' },
        ]);
        await runAgents('messages', RUN, '--last', '1');
        expect(printedText()).toBe(
            '1970-01-01T00:00:05Z Agent asks: Which wording should it use?\n' +
                `The agent is waiting for your answer to its question: agents message ${RUN} "<answer>"`,
        );
    });

    it('waits with --wait while the agent is working, and prints the replies that arrive', async () => {
        const turn = [...EARLIER_TURN, ...replyTurn('ack-1')];
        mocks.retrieveMessages.mockImplementation(async (_id: string, since?: number) =>
            since === undefined ? turn.filter((m) => m.timestamp <= 4500) : turn.filter((m) => m.timestamp > since),
        );
        await runAgents('messages', RUN, '--last', '1', '--wait', '5');
        expect(printedText()).toBe(
            '1970-01-01T00:00:04Z User: How is it going?\n' +
                '1970-01-01T00:00:05Z Agent: Done: the about page loads.\n' +
                '1970-01-01T00:00:07Z Agent: All six plan steps are complete.\n' +
                `The agent is waiting for your next message: agents message ${RUN} "<message>"`,
        );
    });

    it('prints JSON when piped', async () => {
        setTerminal(false);
        await runAgents('messages', RUN, '--last', '1');
        expect(JSON.parse(printedText())).toMatchObject({
            conversation_state: 'waiting_for_message',
            messages: [{ timestamp: 7000, speaker: 'Agent', text: 'All six plan steps are complete.' }],
        });
    });

    it('prints JSON with --json', async () => {
        await runAgents('messages', RUN, '--last', '2', '--json');
        expect(JSON.parse(printedText())).toEqual({
            run_id: RUN,
            run_status: 'running',
            conversation_state: 'waiting_for_message',
            messages: [
                { timestamp: 5000, speaker: 'Agent', text: 'Done: the about page loads.' },
                { timestamp: 7000, speaker: 'Agent', text: 'All six plan steps are complete.' },
            ],
            since: 8000,
        });
    });
});

describe('agents inspect output', () => {
    it('prints the stored messages in human output when --messages is given', async () => {
        mocks.retrieveMessages.mockResolvedValue([
            { type: 1, timestamp: '2026-11-25T15:00:00.000Z', message: 'Still building the scores table' },
        ]);
        await inspect('--messages');
        const printed = vi
            .mocked(console.log)
            .mock.calls.map((call) => String(call[0]))
            .join('\n');
        expect(mocks.retrieveMessages).toHaveBeenCalledWith('0123456789abcdef01234567');
        expect(printed).toContain('Still building the scores table');
    });
});

describe('agents start approval mode', () => {
    async function start(...options: string[]) {
        mocks.start.mockResolvedValue({ id: '0123456789abcdef01234567', run_kind: 'agent', status: 'created' });
        const program = new Command().exitOverride().configureOutput({ writeErr: () => undefined });
        registerAgentsCommand(program);
        await program.parseAsync(['agents', 'start', 'my-agent', '--no-stream', '--json', ...options], {
            from: 'user',
        });
    }

    it('starts the run in the approval mode given', async () => {
        await start('--approval-mode', 'ask');
        expect(mocks.start).toHaveBeenLastCalledWith(
            expect.objectContaining({ interaction: 'my-agent', interactive: true, tool_approval_mode: 'ask' }),
        );
    });

    it('leaves the mode to the platform default when none is given', async () => {
        await start();
        expect(mocks.start.mock.lastCall?.[0]).not.toHaveProperty('tool_approval_mode');
    });

    it('refuses an approval mode the platform does not know, and one on a process run', async () => {
        await expect(start('--approval-mode', 'approve_for_me')).rejects.toThrow(/Allowed choices/);
        await expect(start('--approval-mode', 'ask', '--process-id', 'process-1')).rejects.toThrow(/cannot be used/);
        expect(mocks.start).not.toHaveBeenCalled();
    });
});
