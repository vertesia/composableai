import { describe, expect, it } from 'vitest';
import { LiveMessageStreams } from './live-streams.js';
import { type AgentMessage, type AgentMessageDetails, AgentMessageType, toAgentMessage } from './workflow.js';

function chunk(text: string, details: AgentMessageDetails, isFinal = false): AgentMessage {
    return toAgentMessage({
        t: AgentMessageType.STREAMING_CHUNK,
        m: text,
        i: '7',
        ...(isFinal ? { f: 1 } : {}),
        d: { streaming_id: 's1', streaming_id_scope: 'workflow_run', ...details },
    });
}

const reasoning = (text: string, index: number) =>
    chunk(text, { part_id: '0', part_type: 'reasoning', chunk_index: index });
const answer = (text: string, index: number, isFinal = false) =>
    chunk(text, { part_id: '1', part_type: 'text', chunk_index: index }, isFinal);

function stored(type: AgentMessageType, details: AgentMessageDetails = {}): AgentMessage {
    return toAgentMessage({
        t: type,
        m: 'stored',
        d: { streaming_id: 's1', streaming_id_scope: 'workflow_run', activity_id: '7', ...details },
    });
}

function apply(...messages: AgentMessage[]) {
    const streams = new LiveMessageStreams();
    for (const message of messages) streams.apply(message);
    return streams;
}

const texts = (streams: LiveMessageStreams, key = 's1') =>
    streams.streams.get(key)?.parts.map((part) => [part.type, part.text]);

describe('LiveMessageStreams', () => {
    it('grows each part on its own', () => {
        const streams = apply(
            reasoning('let me ', 0),
            reasoning('think\n', 1),
            answer('Hel', 2),
            answer('lo', 3, true),
        );

        expect(texts(streams)).toEqual([
            ['reasoning', 'let me think\n'],
            ['text', 'Hello'],
        ]);
        expect(streams.streams.get('s1')).toMatchObject({ activityId: '7', isComplete: true, chunkIndex: 3 });
    });

    it('ignores a chunk that was already delivered', () => {
        const streams = apply(answer('a', 0), answer('b', 1));

        expect(streams.apply(answer('a', 0))).toBe(false);
        expect(streams.apply(answer('b', 1))).toBe(false);
        expect(texts(streams)).toEqual([['text', 'ab']]);
    });

    it('joins the chunks of a server that sends neither parts nor positions', () => {
        const streams = apply(chunk('thinking\n', {}), chunk('answer', {}));

        expect(texts(streams)).toEqual([[undefined, 'thinking\nanswer']]);
    });

    it('drops the text of a discarded attempt', () => {
        expect(apply(answer('partial', 0), chunk('', { is_discarded: true }, true)).streams.size).toBe(0);
    });

    it('replaces only the reasoning when the reasoning is stored', () => {
        const streams = apply(
            reasoning('why', 0),
            answer('Hello', 1),
            stored(AgentMessageType.THOUGHT, { display_role: 'reasoning' }),
        );

        expect(texts(streams)).toEqual([['text', 'Hello']]);
    });

    it.each([
        ['a stream with reasoning only', reasoning('why', 0)],
        ['an untyped stream, whose text cannot be told apart', chunk('why\nHello', {})],
    ])('replaces %s when the reasoning is stored', (_name, message) => {
        expect(apply(message, stored(AgentMessageType.THOUGHT, { display_role: 'reasoning' })).streams.size).toBe(0);
    });

    it.each([
        ['an answer', stored(AgentMessageType.ANSWER)],
        ['the text of a tool call', stored(AgentMessageType.THOUGHT, { display_role: 'tool_preamble' })],
    ])('is replaced by %s, for good', (_name, message) => {
        const streams = apply(reasoning('why', 0), answer('Hello', 1), message);

        expect(streams.streams.size).toBe(0);
        expect(streams.apply(answer(' late', 2))).toBe(false);
        expect(streams.streams.size).toBe(0);
    });

    it.each([
        ['an answer', stored(AgentMessageType.ANSWER, { streaming_id: 's2' })],
        [
            'a tool call without text',
            stored(AgentMessageType.THOUGHT, { streaming_id: 's2', display_role: 'reasoning' }),
        ],
    ])('drops a failed attempt, whose discard was missed, when %s of the same call is stored', (_name, message) => {
        const streams = apply(answer('failed', 0), message);

        expect(streams.streams.size).toBe(0);
    });

    it('keeps the stream of another workstream that has the same activity id', () => {
        const streams = apply(answer('Hello', 0), {
            ...stored(AgentMessageType.ANSWER, { streaming_id: 's2' }),
            workstream_id: 'research',
        });

        expect(texts(streams)).toEqual([['text', 'Hello']]);
    });

    it('takes the stream of the next workflow run, where activity ids start again', () => {
        const streams = apply(
            stored(AgentMessageType.ANSWER),
            chunk('next', { streaming_id: 's2', part_id: '0', part_type: 'text', chunk_index: 0 }),
        );

        expect(texts(streams, 's2')).toEqual([['text', 'next']]);
    });

    it('keeps a later stream with the same activity id, from the next workflow run', () => {
        const streams = apply(
            answer('first', 0),
            chunk('next', { streaming_id: 's2', part_id: '0', part_type: 'text', chunk_index: 0 }),
            stored(AgentMessageType.ANSWER),
        );

        expect([...streams.streams.keys()]).toEqual(['s2']);
    });

    it('takes the text, but not the reasoning, delivered after the reasoning is stored', () => {
        const streams = apply(
            stored(AgentMessageType.THOUGHT, { display_role: 'reasoning' }),
            reasoning('why', 0),
            answer('Hello', 1),
            reasoning(' again', 2),
        );

        expect(texts(streams)).toEqual([['text', 'Hello']]);
    });

    describe('when the reasoning of an answer is stored before the answer', () => {
        const answerReasoning = toAgentMessage({
            t: AgentMessageType.THOUGHT,
            m: 'let me think',
            d: { display_role: 'reasoning', reasoning_streaming_id: 's1' },
        });

        it('keeps the streamed answer, and drops the reasoning', () => {
            const streams = apply(reasoning('let me think', 0), answer('Hello', 1, true));

            expect(streams.apply(answerReasoning)).toBe(true);
            expect(texts(streams)).toEqual([['text', 'Hello']]);
            streams.apply(stored(AgentMessageType.ANSWER));
            expect(streams.streams.size).toBe(0);
        });

        it('keeps the text of a server that does not type its chunks', () => {
            const streams = apply(chunk('Hel', {}), chunk('lo', {}, true));

            expect(streams.apply(answerReasoning)).toBe(false);
            expect(texts(streams)).toEqual([[undefined, 'Hello']]);
            streams.apply(stored(AgentMessageType.ANSWER));
            expect(streams.streams.size).toBe(0);
        });

        it('takes the answer, but not the reasoning, delivered after it', () => {
            const streams = apply(reasoning('let me ', 0), answerReasoning, reasoning('think', 1), answer('Hello', 2));

            expect(texts(streams)).toEqual([['text', 'Hello']]);
        });
    });

    it('does not bring back a discarded attempt', () => {
        const streams = apply(chunk('', { is_discarded: true }, true), answer('late', 1));

        expect(streams.streams.size).toBe(0);
    });

    it('starts no stream for the empty chunk that ends a completion without text', () => {
        const streams = new LiveMessageStreams();

        expect(streams.apply(chunk('', { chunk_index: 0 }, true))).toBe(false);
        expect(streams.streams.size).toBe(0);
    });

    it('takes a later stream that reuses the activity id of a replaced one', () => {
        const legacy = { streaming_id: 'main', streaming_id_scope: undefined };
        const streams = apply(
            chunk('first', legacy),
            stored(AgentMessageType.ANSWER, { ...legacy }),
            chunk('second', legacy),
        );

        expect(texts(streams, '7')).toEqual([[undefined, 'second']]);
    });

    it('leaves the streams alone for any other message', () => {
        const streams = apply(answer('Hello', 0));

        expect(streams.apply(stored(AgentMessageType.IDLE))).toBe(false);
        expect(streams.streams.size).toBe(1);
    });
});
