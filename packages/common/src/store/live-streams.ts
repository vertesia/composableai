import { type AgentMessage, type AgentMessageDetails, AgentMessageType } from './workflow.js';

/** One part of a live stream: a run of reasoning, or of answer text. */
export interface LiveStreamPart {
    /** `part_id` of its chunks; undefined for a server that does not type its chunks. */
    id?: string;
    /** `part_type` of its chunks: `text`, `reasoning`, or a type this reader does not know; undefined when untyped. */
    type?: string;
    text: string;
}

/** What has been received so far of a message the agent is still generating. */
export interface LiveStream {
    streamingId?: string;
    activityId?: string;
    workstreamId?: string;
    parts: readonly LiveStreamPart[];
    /** True once its last chunk arrived. The stream stays until the stored message replaces it. */
    isComplete: boolean;
    /** Highest `chunk_index` received, when the server numbers its chunks. */
    chunkIndex?: number;
}

function stringDetail(details: AgentMessageDetails | undefined, key: string): string | undefined {
    const value = details?.[key];
    return typeof value === 'string' && value ? value : undefined;
}

function scopedStreamingId(details: AgentMessageDetails | undefined): string | undefined {
    return details?.streaming_id_scope === 'workflow_run' ? stringDetail(details, 'streaming_id') : undefined;
}

function chunkStreamKey(details: AgentMessageDetails | undefined): string | undefined {
    // Older compact chunks used the workstream id as streaming_id, so the activity id is the more specific key.
    return scopedStreamingId(details) ?? stringDetail(details, 'activity_id') ?? stringDetail(details, 'streaming_id');
}

function extendPart(
    parts: readonly LiveStreamPart[],
    id: string | undefined,
    type: string | undefined,
    text: string,
): readonly LiveStreamPart[] {
    if (!text) return parts;
    const index = parts.findIndex((part) => part.id === id);
    if (index === -1) return [...parts, { id, type, text }];
    return parts.map((part, at) => (at === index ? { ...part, text: part.text + text } : part));
}

/**
 * Builds the messages an agent is generating from the streaming chunks and stored messages of its feed.
 *
 * Feed it every message in the order received. Chunks grow a stream, part by part; the stored message of the same
 * stream replaces it. A stored reasoning message (`display_role: 'reasoning'`) replaces only the reasoning, since the
 * answer or the text of the tool call is stored in a message of its own.
 */
export class LiveMessageStreams {
    private readonly live = new Map<string, LiveStream>();
    /** Streams whose stored message arrived: a chunk delivered after it must not bring the text back. */
    private readonly replaced = new Set<string>();

    /** The streams by key, in the order they started. A stream that changes is a new object. */
    get streams(): ReadonlyMap<string, LiveStream> {
        return this.live;
    }

    /** Applies a message of the feed. Returns whether the streams changed. */
    apply(message: AgentMessage): boolean {
        switch (message.type) {
            case AgentMessageType.STREAMING_CHUNK:
                return this.applyChunk(message);
            case AgentMessageType.THOUGHT:
            case AgentMessageType.ANSWER:
                return this.applyStored(message);
            default:
                return false;
        }
    }

    private applyChunk(message: AgentMessage): boolean {
        const details = message.details;
        const key = chunkStreamKey(details);
        if (!details || !key || this.replaced.has(key)) return false;
        if (details.is_discarded) return this.live.delete(key);

        const current = this.live.get(key);
        const chunkIndex = details.chunk_index;
        if (chunkIndex !== undefined && current?.chunkIndex !== undefined && chunkIndex <= current.chunkIndex)
            return false;
        this.live.set(key, {
            streamingId: stringDetail(details, 'streaming_id'),
            activityId: stringDetail(details, 'activity_id'),
            workstreamId: message.workstream_id,
            parts: extendPart(
                current?.parts ?? [],
                stringDetail(details, 'part_id'),
                stringDetail(details, 'part_type'),
                message.message || '',
            ),
            isComplete: details.is_final === true,
            chunkIndex: chunkIndex ?? current?.chunkIndex,
        });
        return true;
    }

    private applyStored(message: AgentMessage): boolean {
        const details = message.details;
        const streamingId = scopedStreamingId(details);
        const keys = [streamingId, stringDetail(details, 'activity_id')].filter((key) => key !== undefined);
        const isReasoning = details?.display_role === 'reasoning';
        // An activity id is only unique within one workflow run, so it never marks a later stream as replaced.
        if (streamingId && !isReasoning) this.replaced.add(streamingId);

        let changed = false;
        for (const key of keys) {
            const stream = this.live.get(key);
            if (!stream) continue;
            const rest = isReasoning
                ? stream.parts.filter((part) => part.type !== undefined && part.type !== 'reasoning')
                : [];
            if (rest.length > 0) this.live.set(key, { ...stream, parts: rest });
            else this.live.delete(key);
            changed = true;
        }
        return changed;
    }
}
