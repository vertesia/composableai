import { type AgentMessage, AgentMessageType } from '@vertesia/common';
import { describe, expect, it } from 'vitest';
import {
    buildSummaryConversationItems,
    buildSummaryDisplayMessages,
    getSummaryActivityAnchorTimestamp,
    getSummaryConversationLatestTimestamp,
    isInitialSummaryActivityFallback,
    shouldShowSummaryActivityFallback,
} from './SummaryConversation';
import {
    getSlidingViewMessageBuckets,
    groupMessagesWithStreaming,
    insertMessageInTimeline,
    isInProgress,
    isStreamingDataVisibleInWorkstream,
    isStreamReplacedByMessage,
    isToolActivityMessage,
    mergeConsecutiveToolGroups,
    shouldCollapseAdjacentRenderedMessage,
} from './utils';

function makeMessage(overrides: Partial<AgentMessage>): AgentMessage {
    return {
        timestamp: 0,
        workflow_run_id: 'run-1',
        type: AgentMessageType.THOUGHT,
        message: '',
        ...overrides,
    };
}

describe('ModernAgentOutput utils - tool preamble behavior', () => {
    it('treats tool preamble thoughts as standalone turn prose', () => {
        const preamble = makeMessage({
            message: 'I will now call tools',
            details: {
                display_role: 'tool_preamble',
                tools: ['search_documents'],
            },
        });

        expect(isToolActivityMessage(preamble)).toBe(false);
    });

    it('treats legacy think tool rows as standalone preamble prose', () => {
        const preamble = makeMessage({
            message: 'Thinking about how to get the news headlines for Tokyo.',
            details: {
                event_class: 'activity',
                tool: 'think',
                tool_run_id: 'tool-1',
                tool_use_id: 'tool-1',
                tool_status: 'running',
                tool_event: 'started',
                activity_group_id: 'activity-1',
                message_to_human: 'Thinking about how to get the news headlines for Tokyo.',
            },
        });

        expect(isToolActivityMessage(preamble)).toBe(false);
    });

    it('keeps a single tool preamble as a standalone message', () => {
        const preamble = makeMessage({
            timestamp: 1000,
            message: 'I will now call tools',
            details: {
                display_role: 'tool_preamble',
                tools: ['search_documents'],
            },
        });

        const grouped = mergeConsecutiveToolGroups(groupMessagesWithStreaming([preamble], new Map()));

        expect(grouped).toHaveLength(1);
        expect(grouped[0].type).toBe('single');
        if (grouped[0].type === 'single') {
            expect(grouped[0].message.details?.display_role).toBe('tool_preamble');
        }
    });

    it('keeps a legacy think tool row as a standalone message', () => {
        const preamble = makeMessage({
            timestamp: 1000,
            message: 'Thinking about how to get the news headlines for Tokyo.',
            details: {
                event_class: 'activity',
                tool: 'think',
                tool_run_id: 'tool-1',
                tool_use_id: 'tool-1',
                tool_status: 'running',
                tool_event: 'started',
                activity_group_id: 'activity-1',
                message_to_human: 'Thinking about how to get the news headlines for Tokyo.',
            },
        });

        const grouped = mergeConsecutiveToolGroups(groupMessagesWithStreaming([preamble], new Map()));

        expect(grouped).toHaveLength(1);
        expect(grouped[0].type).toBe('single');
        if (grouped[0].type === 'single') {
            expect(grouped[0].message.details?.tool).toBe('think');
        }
    });

    it('keeps preamble separate from the following activity tool group', () => {
        const activityGroupId = 'activity-1';
        const preamble = makeMessage({
            timestamp: 1000,
            message: 'Let me check available docs before answering.',
            details: {
                display_role: 'tool_preamble',
                tools: ['list-assistant-knowledge'],
                activity_group_id: activityGroupId,
            },
        });
        const toolCall = makeMessage({
            timestamp: 1010,
            message: 'Searching for all knowledge documents available',
            details: {
                tool: 'list-assistant-knowledge',
                tool_status: 'running',
                activity_group_id: activityGroupId,
            },
        });

        const grouped = mergeConsecutiveToolGroups(groupMessagesWithStreaming([preamble, toolCall], new Map()));

        expect(grouped).toHaveLength(2);
        expect(grouped[0].type).toBe('single');
        if (grouped[0].type === 'single') {
            expect(grouped[0].message.details?.display_role).toBe('tool_preamble');
        }
        expect(grouped[1].type).toBe('tool_group');
        if (grouped[1].type === 'tool_group') {
            expect(grouped[1].messages).toHaveLength(1);
            expect(grouped[1].messages[0].details?.tool).toBe('list-assistant-knowledge');
        }
    });
});

describe('ModernAgentOutput summary - ask_user review content', () => {
    it('preserves process progress visibility alongside tool preamble classification', () => {
        const progress = makeMessage({
            message: 'The process completed its review step.',
            details: {
                process_event: 'progress',
                kind: 'process',
                display_role: 'tool_preamble',
                tools: ['update_plan'],
            },
        });

        expect(buildSummaryConversationItems([progress], false)).toEqual([{ type: 'message', message: progress }]);
    });

    const draft = '## Draft agenda\n9:00 Welcome\n9:15 Platform foundations';
    const tool = makeMessage({
        timestamp: 3000,
        message: 'Waiting for your review...',
        details: {
            tool: 'ask_user',
            tool_status: 'running',
            tool_run_id: 'ask-1',
            activity_group_id: 'review-1',
        },
    });
    const question = makeMessage({
        timestamp: 4000,
        type: AgentMessageType.REQUEST_INPUT,
        message: 'Does this agenda work?',
        details: { tool: 'ask_user' },
    });

    it.each([false, true])('keeps persisted review prose visible with streamed=%s', (streamed) => {
        const preamble = makeMessage({
            timestamp: 2000,
            message: draft,
            details: {
                event_class: 'activity',
                display_role: 'tool_preamble',
                tools: ['update_plan', 'ask_user'],
                activity_group_id: 'review-1',
                streamed,
            },
        });
        const items = buildSummaryConversationItems([preamble, tool, question], false);

        expect(items.map((item) => item.type)).toEqual(['message', 'work', 'message']);
        expect(items[0]).toEqual({ type: 'message', message: preamble });
        expect(items[2]).toEqual({ type: 'message', message: question });
    });

    it.each([
        { tools: [{ name: 'ask_user' }] },
        { tools: [{ tool: 'ask_user' }] },
        { tool: 'ask_user' },
        { tools: [null, 42, {}, 'search_documents', { name: 'ask_user' }] },
    ])('keeps review prose visible for supported tool metadata: %j', (details) => {
        const preamble = makeMessage({
            timestamp: 2000,
            message: draft,
            // Exercise legacy wire shapes outside the current string[] contract.
            details: { display_role: 'tool_preamble', ...details } as unknown as AgentMessage['details'],
        });
        expect(buildSummaryConversationItems([preamble, tool, question], false)[0]).toEqual({
            type: 'message',
            message: preamble,
        });
    });

    it.each([
        { display_role: 'tool_preamble', tools: [null, {}, { name: 'search_documents' }] },
        { tool: 'ask_user', tool_status: 'running' },
        { tool: 'think' },
    ])('keeps non-review activity collapsed: %j', (details) => {
        const activity = makeMessage({
            message: 'Working on the draft',
            details: details as unknown as AgentMessage['details'],
        });
        expect(buildSummaryConversationItems([activity, question], false)[0]).toMatchObject({
            type: 'work',
            messages: [activity],
        });
    });

    it.each([false, true])('keeps reconstructed review streams visible with isComplete=%s', (isComplete) => {
        const messages = buildSummaryDisplayMessages(
            [tool, question],
            new Map([
                [
                    'review-stream',
                    {
                        text: draft,
                        startTimestamp: 2000,
                        activityId: 'review-1',
                        isComplete,
                    },
                ],
            ]),
        );
        const items = buildSummaryConversationItems(messages, false);

        expect(items.map((item) => item.type)).toEqual(['message', 'work', 'message']);
        expect(items[0]).toMatchObject({ type: 'message', message: { message: draft } });
    });
});

describe('ModernAgentOutput utils - progress state', () => {
    it('treats a new user turn after an older idle message as in progress', () => {
        const idle = makeMessage({
            timestamp: 1000,
            type: AgentMessageType.IDLE,
            message: 'Waiting for your command...',
        });
        const question = makeMessage({
            timestamp: 2000,
            type: AgentMessageType.QUESTION,
            message: 'Look that up too.',
        });

        expect(isInProgress([idle, question])).toBe(true);
    });

    it('ignores passive artifact working-copy saves after the agent goes idle', () => {
        const idle = makeMessage({
            timestamp: 1000,
            type: AgentMessageType.IDLE,
            message: 'Waiting for your command...',
        });
        const userAutosave = makeMessage({
            timestamp: 2000,
            type: AgentMessageType.UPDATE,
            message: 'Updated working copy files/blog_post_draft.md',
            details: { event_class: 'artifact_updated', source: 'user_edit', generation: '1784609448394436' },
        });

        // The user editing their artifact while the agent is idle must not resurrect "Working".
        expect(isInProgress([idle, userAutosave])).toBe(false);
    });
});

describe('ModernAgentOutput utils - sliding view thinking', () => {
    it('does not surface stale thinking after newer important messages', () => {
        const thinking = makeMessage({
            timestamp: 1000,
            message: 'Now let me update the benchmark doc, then launch all workstreams.',
            type: AgentMessageType.THOUGHT,
        });
        const answer = makeMessage({
            timestamp: 2000,
            message: 'All 10 workstreams are now running.',
            type: AgentMessageType.ANSWER,
        });

        const result = getSlidingViewMessageBuckets([thinking, answer], false, false);

        expect(result.importantMessages).toEqual([answer]);
        expect(result.recentThinking).toEqual([]);
    });

    it('keeps recent thinking when nothing more important has happened yet', () => {
        const question = makeMessage({
            timestamp: 1000,
            message: 'Start the benchmark.',
            type: AgentMessageType.QUESTION,
        });
        const thinking = makeMessage({
            timestamp: 2000,
            message: 'Launching the workstreams now.',
            type: AgentMessageType.THOUGHT,
        });

        const result = getSlidingViewMessageBuckets([question, thinking], false, false);

        expect(result.importantMessages).toEqual([question]);
        expect(result.recentThinking).toEqual([thinking]);
    });

    it('keeps the current thinking trace instead of only the latest item', () => {
        const question = makeMessage({
            timestamp: 1000,
            message: 'Start the benchmark.',
            type: AgentMessageType.QUESTION,
        });
        const firstThinking = makeMessage({
            timestamp: 2000,
            message: 'Planning the work.',
            type: AgentMessageType.THOUGHT,
        });
        const secondThinking = makeMessage({
            timestamp: 3000,
            message: 'Launching the workstreams now.',
            type: AgentMessageType.UPDATE,
        });

        const result = getSlidingViewMessageBuckets([question, firstThinking, secondThinking], false, false);

        expect(result.importantMessages).toEqual([question]);
        expect(result.recentThinking).toEqual([firstThinking, secondThinking]);
    });

    it('hides completed tool activity from the summary bucket', () => {
        const user = makeMessage({
            timestamp: 1000,
            type: AgentMessageType.QUESTION,
            message: 'Find headlines',
        });
        const completedTool = makeMessage({
            timestamp: 1500,
            type: AgentMessageType.THOUGHT,
            message: 'Searched the web',
            details: {
                tool: 'web_search_serper',
                tool_status: 'completed',
            },
        });
        const answer = makeMessage({
            timestamp: 2000,
            type: AgentMessageType.ANSWER,
            message: 'Here are the headlines.',
        });

        const result = getSlidingViewMessageBuckets([user, completedTool, answer], true, false);

        expect(result.importantMessages).toEqual([user, answer]);
    });

    it('keeps running, warning, and error tool activity visible in summary', () => {
        const runningTool = makeMessage({
            timestamp: 1000,
            type: AgentMessageType.THOUGHT,
            message: 'Searching the web',
            details: {
                tool: 'web_search_serper',
                tool_status: 'running',
            },
        });
        const warningTool = makeMessage({
            timestamp: 1100,
            type: AgentMessageType.THOUGHT,
            message: 'Search returned partial results',
            details: {
                tool: 'web_search_serper',
                tool_status: 'warning',
            },
        });
        const errorTool = makeMessage({
            timestamp: 1200,
            type: AgentMessageType.THOUGHT,
            message: 'Search failed',
            details: {
                tool: 'web_search_serper',
                tool_status: 'error',
            },
        });

        const result = getSlidingViewMessageBuckets([runningTool, warningTool, errorTool], false, false);

        expect(result.importantMessages).toEqual([runningTool, warningTool, errorTool]);
    });

    it('hides stale running tool activity once a newer assistant answer exists', () => {
        const user = makeMessage({
            timestamp: 1000,
            type: AgentMessageType.QUESTION,
            message: 'Find Japan news headlines',
        });
        const runningTool = makeMessage({
            timestamp: 2000,
            type: AgentMessageType.THOUGHT,
            message: 'Searching the web',
            details: {
                tool: 'web_search_serper',
                tool_status: 'running',
            },
        });
        const answer = makeMessage({
            timestamp: 3000,
            type: AgentMessageType.ANSWER,
            message: 'Here are the headlines.',
        });

        const result = getSlidingViewMessageBuckets([user, runningTool, answer], false, false);

        expect(result.importantMessages).toEqual([user, answer]);
    });

    it('keeps user, assistant, warnings, errors, and input requests in summary', () => {
        const user = makeMessage({
            timestamp: 1000,
            type: AgentMessageType.QUESTION,
            message: 'Start',
        });
        const answer = makeMessage({
            timestamp: 2000,
            type: AgentMessageType.ANSWER,
            message: 'Done',
        });
        const warning = makeMessage({
            timestamp: 3000,
            type: AgentMessageType.WARNING,
            message: 'Partial result',
        });
        const error = makeMessage({
            timestamp: 4000,
            type: AgentMessageType.ERROR,
            message: 'Failed',
        });
        const requestInput = makeMessage({
            timestamp: 5000,
            type: AgentMessageType.REQUEST_INPUT,
            message: 'Choose one',
        });

        const result = getSlidingViewMessageBuckets([user, answer, warning, error, requestInput], false, false);

        expect(result.importantMessages).toEqual([user, answer, warning, error, requestInput]);
    });
});

describe('ModernAgentOutput summary conversation items', () => {
    it('keeps streamed tool preambles between tool groups inside work details', () => {
        const question = makeMessage({
            timestamp: 1000,
            type: AgentMessageType.QUESTION,
            message: 'Find Japan news.',
        });
        const firstTool = makeMessage({
            timestamp: 2000,
            type: AgentMessageType.THOUGHT,
            message: 'Searching for Japan news',
            details: {
                tool: 'web_search_serper',
                tool_status: 'completed',
                tool_run_id: 'tool-1',
            },
        });
        const assistantProse = makeMessage({
            timestamp: 3000,
            type: AgentMessageType.THOUGHT,
            message: 'I found one angle; I will check foreign media coverage too.',
            details: {
                display_role: 'tool_preamble',
                tools: ['web_search_serper'],
                streamed: true,
            },
        });
        const secondTool = makeMessage({
            timestamp: 4000,
            type: AgentMessageType.THOUGHT,
            message: 'Searching foreign media coverage',
            details: {
                tool: 'web_search_serper',
                tool_status: 'completed',
                tool_run_id: 'tool-2',
            },
        });
        const answer = makeMessage({
            timestamp: 5000,
            type: AgentMessageType.ANSWER,
            message: 'Here is what I found.',
        });

        const items = buildSummaryConversationItems([question, firstTool, assistantProse, secondTool, answer], true);

        expect(items.map((item) => item.type)).toEqual(['message', 'work', 'message']);
        if (items[1].type !== 'work') {
            throw new Error('Expected tool preamble to stay inside the work row');
        }
        expect(items[1].messages).toEqual([firstTool, assistantProse, secondTool]);
    });

    it('keeps non-streamed tool preambles inside work details', () => {
        const preamble = makeMessage({
            timestamp: 1000,
            type: AgentMessageType.THOUGHT,
            message: 'I will call a search tool.',
            details: {
                display_role: 'tool_preamble',
                tools: ['web_search_serper'],
            },
        });
        const tool = makeMessage({
            timestamp: 2000,
            type: AgentMessageType.THOUGHT,
            message: 'Searching',
            details: {
                tool: 'web_search_serper',
                tool_status: 'completed',
                tool_run_id: 'tool-1',
            },
        });

        const items = buildSummaryConversationItems([preamble, tool], true);

        expect(items).toHaveLength(1);
        expect(items[0]).toMatchObject({
            type: 'work',
            messages: [preamble, tool],
        });
    });

    it('keeps recovered tool-scoped errors inside the surrounding work block', () => {
        const publishStart = makeMessage({
            timestamp: 1000,
            type: AgentMessageType.THOUGHT,
            message: 'Preparing app publish for appgen-123',
            details: {
                activity_group_id: 'activity-10',
                tool: 'app_publish',
                tool_run_id: 'publish-run-1',
                tool_status: 'running',
            },
        });
        const publishError = makeMessage({
            timestamp: 1100,
            type: AgentMessageType.ERROR,
            message: 'App publish blocked until preview validation passes',
            details: {
                activity_group_id: 'activity-10',
                tool: 'app_publish',
                tool_run_id: 'publish-run-1',
                tool_status: 'error',
            },
        });
        const nextToolStart = makeMessage({
            timestamp: 1200,
            type: AgentMessageType.THOUGHT,
            message: 'Starting the dev server to get a live preview URL...',
            details: {
                activity_group_id: 'activity-11',
                tool: 'app_dev_server_start',
                tool_run_id: 'dev-server-run-1',
                tool_status: 'running',
            },
        });

        const items = buildSummaryConversationItems([publishStart, publishError, nextToolStart], false);

        expect(items).toHaveLength(1);
        expect(items[0]).toMatchObject({
            type: 'work',
            isActive: true,
            status: 'running',
            messages: [publishStart, publishError, nextToolStart],
        });
    });

    it('marks an unresolved trailing tool-scoped error as needing attention', () => {
        const publishStart = makeMessage({
            timestamp: 1000,
            type: AgentMessageType.THOUGHT,
            message: 'Preparing app publish for appgen-123',
            details: {
                activity_group_id: 'activity-10',
                tool: 'app_publish',
                tool_run_id: 'publish-run-1',
                tool_status: 'running',
            },
        });
        const publishError = makeMessage({
            timestamp: 1100,
            type: AgentMessageType.ERROR,
            message: 'App publish blocked until preview validation passes',
            details: {
                activity_group_id: 'activity-10',
                tool: 'app_publish',
                tool_run_id: 'publish-run-1',
                tool_status: 'error',
            },
        });

        const items = buildSummaryConversationItems([publishStart, publishError], false);

        expect(items).toHaveLength(1);
        expect(items[0]).toMatchObject({
            type: 'work',
            isActive: true,
            status: 'error',
            messages: [publishStart, publishError],
        });
    });

    it('keeps legacy analyze conversation errors inside the surrounding work block', () => {
        const analyzeStart = makeMessage({
            timestamp: 1000,
            type: AgentMessageType.THOUGHT,
            message: 'Running analyze_conversation',
            details: {
                activity_group_id: 'activity-10',
                tool: 'analyze_conversation',
                tool_run_id: 'analyze-run-1',
                tool_status: 'running',
            },
        });
        const legacyAnalyzeError = makeMessage({
            timestamp: 1100,
            type: AgentMessageType.ERROR,
            message: 'Error analyzing conversation: Could not find conversation for workflow run ID: run-1',
            details: {
                error: 'Could not find conversation for workflow run ID: run-1',
            },
        });
        const answer = makeMessage({
            timestamp: 1200,
            type: AgentMessageType.ANSWER,
            message: 'Here is the analysis.',
        });

        const items = buildSummaryConversationItems([analyzeStart, legacyAnalyzeError, answer], true);

        expect(items).toHaveLength(2);
        expect(items[0]).toMatchObject({
            type: 'work',
            isActive: false,
            status: 'error',
            messages: [analyzeStart, legacyAnalyzeError],
        });
        expect(items[1]).toMatchObject({
            type: 'message',
            message: answer,
        });
    });

    it('keeps legacy analyze conversation errors without surrounding work as primary messages', () => {
        const legacyAnalyzeError = makeMessage({
            timestamp: 1000,
            type: AgentMessageType.ERROR,
            message: 'Error analyzing conversation: Could not find conversation for workflow run ID: run-1',
            details: {
                error: 'Could not find conversation for workflow run ID: run-1',
            },
        });

        const items = buildSummaryConversationItems([legacyAnalyzeError], true);

        expect(items).toEqual([
            {
                type: 'message',
                message: legacyAnalyzeError,
            },
        ]);
    });

    it('keeps a main-workstream activity error visible as a primary message', () => {
        const question = makeMessage({
            timestamp: 1000,
            type: AgentMessageType.QUESTION,
            message: 'do the thing',
        });
        const terminationError = makeMessage({
            timestamp: 1100,
            type: AgentMessageType.ERROR,
            message: 'Stopped: the agent called create_document with the same input 4 times in a row.',
            details: { event_class: 'activity' },
        });

        const items = buildSummaryConversationItems([question, terminationError], true);

        expect(items).toEqual([
            { type: 'message', message: question },
            { type: 'message', message: terminationError },
        ]);
    });

    it('hides transient thinking once the work segment completes', () => {
        const tool = makeMessage({
            timestamp: 1000,
            type: AgentMessageType.THOUGHT,
            message: 'Searching',
            details: {
                tool: 'web_search_serper',
                tool_status: 'completed',
                tool_run_id: 'tool-1',
            },
        });
        const thinking = makeMessage({
            timestamp: 2000,
            type: AgentMessageType.THOUGHT,
            message: 'Thinking...',
            details: {
                display_role: 'thinking',
                activity_group_id: 'activity-1',
            },
        });
        const answer = makeMessage({
            timestamp: 3000,
            type: AgentMessageType.ANSWER,
            message: 'Here is the answer.',
        });

        const items = buildSummaryConversationItems([tool, thinking, answer], true);

        expect(items[0]).toMatchObject({
            type: 'work',
            isActive: false,
            messages: [tool],
            endTimestamp: 3000,
        });
    });

    it('shows retry warnings as transient active work', () => {
        const question = makeMessage({
            timestamp: 1000,
            type: AgentMessageType.QUESTION,
            message: 'Build the app.',
        });
        const retryWarning = makeMessage({
            timestamp: 2000,
            type: AgentMessageType.WARNING,
            message: 'Retrying operation (attempt 2 of 10, waited ~10s)...',
            details: {
                attempt: 2,
                maxAttempts: 10,
                estimatedBackoffSeconds: 10,
                activityId: '140',
            },
        });

        const items = buildSummaryConversationItems([question, retryWarning], false);

        expect(items).toHaveLength(2);
        expect(items[1]).toMatchObject({
            type: 'work',
            isActive: true,
            status: 'warning',
            messages: [retryWarning],
        });
    });

    it('hides retry warnings once a later agent message arrives', () => {
        const question = makeMessage({
            timestamp: 1000,
            type: AgentMessageType.QUESTION,
            message: 'Build the app.',
        });
        const retryWarning = makeMessage({
            timestamp: 2000,
            type: AgentMessageType.WARNING,
            message: 'Retrying operation (attempt 2 of 10, waited ~10s)...',
            details: {
                attempt: 2,
                maxAttempts: 10,
                estimatedBackoffSeconds: 10,
                activityId: '140',
            },
        });
        const answer = makeMessage({
            timestamp: 3000,
            type: AgentMessageType.ANSWER,
            message: 'Recovered and completed the work.',
        });

        const items = buildSummaryConversationItems([question, retryWarning, answer], true);

        expect(items).toHaveLength(2);
        expect(items).toEqual([
            { type: 'message', message: question },
            { type: 'message', message: answer },
        ]);
    });

    it('removes retry warnings from recovered work groups', () => {
        const question = makeMessage({
            timestamp: 1000,
            type: AgentMessageType.QUESTION,
            message: 'Build the app.',
        });
        const retryWarning = makeMessage({
            timestamp: 2000,
            type: AgentMessageType.WARNING,
            message: 'Retrying operation (attempt 2 of 10, waited ~10s)...',
            details: {
                attempt: 2,
                maxAttempts: 10,
                estimatedBackoffSeconds: 10,
                activityId: '140',
            },
        });
        const tool = makeMessage({
            timestamp: 3000,
            type: AgentMessageType.THOUGHT,
            message: 'Running command',
            details: {
                tool: 'execute_shell',
                tool_status: 'running',
                tool_run_id: 'tool-1',
            },
        });

        const items = buildSummaryConversationItems([question, retryWarning, tool], false);

        expect(items[1]).toMatchObject({
            type: 'work',
            isActive: true,
            status: 'running',
            messages: [tool],
        });
    });

    it('keeps completed tool work active while post-tool thinking is current', () => {
        const tool = makeMessage({
            timestamp: 1000,
            type: AgentMessageType.THOUGHT,
            message: 'Searching',
            details: {
                tool: 'web_search_serper',
                tool_status: 'completed',
                tool_run_id: 'tool-1',
            },
        });
        const thinking = makeMessage({
            timestamp: 2000,
            type: AgentMessageType.THOUGHT,
            message: 'Thinking...',
            details: {
                display_role: 'thinking',
                activity_group_id: 'activity-1',
            },
        });

        const items = buildSummaryConversationItems([tool, thinking], false);

        expect(items).toHaveLength(1);
        expect(items[0]).toMatchObject({
            type: 'work',
            isActive: true,
            messages: [tool, thinking],
        });
    });

    it('hides stale thinking when another tool event follows it', () => {
        const firstTool = makeMessage({
            timestamp: 1000,
            type: AgentMessageType.THOUGHT,
            message: 'Searching',
            details: {
                tool: 'web_search_serper',
                tool_status: 'completed',
                tool_run_id: 'tool-1',
            },
        });
        const thinking = makeMessage({
            timestamp: 2000,
            type: AgentMessageType.THOUGHT,
            message: 'Thinking...',
            details: {
                display_role: 'thinking',
                activity_group_id: 'activity-1',
            },
        });
        const secondTool = makeMessage({
            timestamp: 3000,
            type: AgentMessageType.THOUGHT,
            message: 'Searching again',
            details: {
                tool: 'web_search_serper',
                tool_status: 'running',
                tool_run_id: 'tool-2',
            },
        });

        const items = buildSummaryConversationItems([firstTool, thinking, secondTool], false);

        expect(items[0]).toMatchObject({
            type: 'work',
            messages: [firstTool, secondTool],
        });
    });

    it('hides transient thinking when a later streaming message is observed', () => {
        const tool = makeMessage({
            timestamp: 1000,
            type: AgentMessageType.THOUGHT,
            message: 'Searching',
            details: {
                tool: 'web_search_serper',
                tool_status: 'completed',
                tool_run_id: 'tool-1',
            },
        });
        const thinking = makeMessage({
            timestamp: 2000,
            type: AgentMessageType.THOUGHT,
            message: 'Thinking...',
            details: {
                display_role: 'thinking',
                activity_group_id: 'activity-1',
            },
        });

        const items = buildSummaryConversationItems([tool, thinking], false, 3000);

        expect(items[0]).toMatchObject({
            type: 'work',
            messages: [tool],
        });
    });

    it('hides transient thinking while live assistant text is streaming', () => {
        const tool = makeMessage({
            timestamp: 1000,
            type: AgentMessageType.THOUGHT,
            message: 'Searching',
            details: {
                tool: 'web_search_serper',
                tool_status: 'completed',
                tool_run_id: 'tool-1',
            },
        });
        const thinking = makeMessage({
            timestamp: 2000,
            type: AgentMessageType.THOUGHT,
            message: 'Thinking...',
            details: {
                display_role: 'thinking',
                activity_group_id: 'activity-1',
            },
        });

        const items = buildSummaryConversationItems([tool, thinking], false, Number.POSITIVE_INFINITY);

        expect(items[0]).toMatchObject({
            type: 'work',
            messages: [tool],
        });
    });

    it('does not turn an idle message into a completed transient thinking row', () => {
        const thinking = makeMessage({
            timestamp: 1000,
            type: AgentMessageType.THOUGHT,
            message: 'Thinking...',
            details: {
                display_role: 'thinking',
                activity_group_id: 'activity-1',
            },
        });
        const idle = makeMessage({
            timestamp: 2000,
            type: AgentMessageType.IDLE,
            message: 'Waiting for your command...',
            details: {
                event_class: 'activity',
            },
        });

        const items = buildSummaryConversationItems([thinking, idle], true);

        expect(items).toEqual([]);
    });

    it('creates a visible stopped item for a consumed user stop idle marker', () => {
        const thinking = makeMessage({
            timestamp: 1000,
            type: AgentMessageType.THOUGHT,
            message: 'Thinking...',
            details: {
                display_role: 'thinking',
                activity_group_id: 'activity-1',
            },
        });
        const idle = makeMessage({
            timestamp: 2000,
            type: AgentMessageType.IDLE,
            message: 'Stopped. Waiting for your command...',
            details: {
                ack: 'stop-1',
                status_reason: 'user_stopped',
            },
        });

        const items = buildSummaryConversationItems([thinking, idle], true);

        expect(items).toHaveLength(1);
        expect(items[0]).toMatchObject({
            type: 'stopped',
            message: idle,
            startTimestamp: 1000,
            endTimestamp: 2000,
        });
    });

    it('closes pending work when an idle marker arrives even if parent completion lags', () => {
        const tool = makeMessage({
            timestamp: 1000,
            type: AgentMessageType.THOUGHT,
            message: 'Searching for current headlines',
            details: {
                tool: 'web_search_serper',
                tool_status: 'running',
                tool_run_id: 'tool-1',
                activity_group_id: 'activity-1',
            },
        });
        const idle = makeMessage({
            timestamp: 2000,
            type: AgentMessageType.IDLE,
            message: 'Waiting for your command...',
            details: {
                event_class: 'activity',
            },
        });

        const items = buildSummaryConversationItems([tool, idle], false);

        expect(items).toHaveLength(1);
        expect(items[0]).toMatchObject({
            type: 'work',
            isActive: false,
            status: 'completed',
            messages: [tool],
            endTimestamp: 2000,
        });
    });

    it('hides transient thinking when a later ignored message is persisted', () => {
        const tool = makeMessage({
            timestamp: 1000,
            type: AgentMessageType.THOUGHT,
            message: 'Searching',
            details: {
                tool: 'web_search_serper',
                tool_status: 'completed',
                tool_run_id: 'tool-1',
            },
        });
        const thinking = makeMessage({
            timestamp: 2000,
            type: AgentMessageType.THOUGHT,
            message: 'Thinking...',
            details: {
                display_role: 'thinking',
                activity_group_id: 'activity-1',
            },
        });
        const chunk = makeMessage({
            timestamp: 3000,
            type: AgentMessageType.STREAMING_CHUNK,
            message: 'partial answer',
        });

        const items = buildSummaryConversationItems([tool, thinking, chunk], false);

        expect(items[0]).toMatchObject({
            type: 'work',
            messages: [tool],
        });
    });

    it('keeps activity fallback anchored to the latest visible summary item', () => {
        const question = makeMessage({
            timestamp: 1000,
            type: AgentMessageType.QUESTION,
            message: 'Find local news.',
        });
        const hiddenSystemMessage = makeMessage({
            timestamp: 2000,
            type: AgentMessageType.SYSTEM,
            message: 'Ops ready',
            details: {
                system_type: 'toolkit_ready',
            },
        });

        const items = buildSummaryConversationItems([question, hiddenSystemMessage], false);

        expect(getSummaryConversationLatestTimestamp(items, 500)).toBe(1000);
    });

    it('keeps the latest visible work row active when tool work just completed', () => {
        const question = makeMessage({
            timestamp: 1000,
            type: AgentMessageType.QUESTION,
            message: 'Find local news.',
        });
        const runningTool = makeMessage({
            timestamp: 2000,
            type: AgentMessageType.THOUGHT,
            message: 'Searching',
            details: {
                tool: 'web_search_serper',
                tool_status: 'running',
                tool_run_id: 'tool-1',
            },
        });
        const completedTool = makeMessage({
            timestamp: 2500,
            type: AgentMessageType.THOUGHT,
            message: 'Found results',
            details: {
                tool: 'web_search_serper',
                tool_status: 'completed',
                tool_run_id: 'tool-1',
            },
        });

        const items = buildSummaryConversationItems([question, runningTool, completedTool], false);

        expect(items[1]).toMatchObject({
            type: 'work',
            isActive: true,
        });
        expect(getSummaryConversationLatestTimestamp(items, 500)).toBe(2500);
    });

    it('anchors activity fallback to the earliest persisted message when summary has no visible items', () => {
        const toolkitReady = makeMessage({
            timestamp: 1000,
            type: AgentMessageType.SYSTEM,
            message: 'Ops ready',
            details: {
                system_type: 'toolkit_ready',
            },
        });
        const hiddenThinking = makeMessage({
            timestamp: 3000,
            type: AgentMessageType.THOUGHT,
            message: 'Thinking...',
            details: {
                display_role: 'thinking',
            },
        });

        const items = buildSummaryConversationItems([toolkitReady, hiddenThinking], false, 4000);

        expect(items).toEqual([]);
        expect(getSummaryActivityAnchorTimestamp(items, [toolkitReady, hiddenThinking], 500)).toBe(1000);
    });

    it('uses the latest visible summary item before falling back to hidden messages', () => {
        const question = makeMessage({
            timestamp: 1000,
            type: AgentMessageType.QUESTION,
            message: 'Find local news.',
        });
        const hiddenSystemMessage = makeMessage({
            timestamp: 5000,
            type: AgentMessageType.SYSTEM,
            message: 'Ops ready',
            details: {
                system_type: 'toolkit_ready',
            },
        });

        const items = buildSummaryConversationItems([question, hiddenSystemMessage], false);

        expect(getSummaryActivityAnchorTimestamp(items, [question, hiddenSystemMessage], 500)).toBe(1000);
    });

    it('shows activity fallback while a user turn is waiting for first activity', () => {
        const question = makeMessage({
            timestamp: 1000,
            type: AgentMessageType.QUESTION,
            message: 'Find local news.',
        });

        const items = buildSummaryConversationItems([question], false);

        expect(shouldShowSummaryActivityFallback(items, true, false)).toBe(true);
        expect(isInitialSummaryActivityFallback(items)).toBe(true);
    });

    it('does not show a standalone activity fallback before a visible prompt exists', () => {
        expect(shouldShowSummaryActivityFallback([], true, false)).toBe(false);
        expect(isInitialSummaryActivityFallback([])).toBe(false);
    });

    it('uses working fallback after a follow-up question in an existing conversation', () => {
        const firstQuestion = makeMessage({
            timestamp: 1000,
            type: AgentMessageType.QUESTION,
            message: 'Find local news.',
        });
        const answer = makeMessage({
            timestamp: 2000,
            type: AgentMessageType.ANSWER,
            message: 'Here are the headlines.',
        });
        const followUpQuestion = makeMessage({
            timestamp: 3000,
            type: AgentMessageType.QUESTION,
            message: 'Tell me more.',
        });

        const items = buildSummaryConversationItems([firstQuestion, answer, followUpQuestion], false);

        expect(shouldShowSummaryActivityFallback(items, true, false)).toBe(true);
        expect(isInitialSummaryActivityFallback(items)).toBe(false);
    });

    it('does not flicker activity fallback after the assistant answer arrives before idle', () => {
        const question = makeMessage({
            timestamp: 1000,
            type: AgentMessageType.QUESTION,
            message: 'Find local news.',
        });
        const tool = makeMessage({
            timestamp: 2000,
            type: AgentMessageType.THOUGHT,
            message: 'Searching',
            details: {
                tool: 'web_search_serper',
                tool_status: 'completed',
                tool_run_id: 'tool-1',
            },
        });
        const answer = makeMessage({
            timestamp: 3000,
            type: AgentMessageType.ANSWER,
            message: 'Here are the headlines.',
            details: {
                streamed: true,
            },
        });

        const items = buildSummaryConversationItems([question, tool, answer], false);

        expect(items.map((item) => item.type)).toEqual(['message', 'work', 'message']);
        expect(shouldShowSummaryActivityFallback(items, true, false)).toBe(false);
    });

    it('does not show activity fallback while assistant text is streaming', () => {
        const question = makeMessage({
            timestamp: 1000,
            type: AgentMessageType.QUESTION,
            message: 'Find local news.',
        });

        const items = buildSummaryConversationItems([question], false);

        expect(shouldShowSummaryActivityFallback(items, true, true)).toBe(false);
    });

    it('keeps unreplaced completed pre-tool streaming prose inside the following work row', () => {
        const question = makeMessage({
            timestamp: 1000,
            type: AgentMessageType.QUESTION,
            message: 'What does Les Echos say?',
        });
        const tool = makeMessage({
            timestamp: 3000,
            type: AgentMessageType.THOUGHT,
            message: 'Searching for Les Echos via Serper...',
            details: {
                activity_group_id: 'activity-1',
                tool: 'web_search_serper',
                tool_status: 'running',
                tool_run_id: 'tool-1',
            },
        });

        const summaryMessages = buildSummaryDisplayMessages(
            [question, tool],
            new Map([
                [
                    'activity-1',
                    {
                        text: 'I will now search for "Les Echos" to see what they are reporting.',
                        startTimestamp: 2000,
                        activityId: 'activity-1',
                        isComplete: true,
                    },
                ],
            ]),
        );
        const items = buildSummaryConversationItems(summaryMessages, false);

        expect(items.map((item) => item.type)).toEqual(['message', 'work']);
        if (items[1].type !== 'work') {
            throw new Error('Expected streaming preamble to be grouped into the work row');
        }
        expect(items[1].messages).toMatchObject([
            {
                type: AgentMessageType.THOUGHT,
                message: 'I will now search for "Les Echos" to see what they are reporting.',
                details: {
                    display_role: 'tool_preamble',
                    tools: ['web_search_serper'],
                },
            },
            tool,
        ]);
    });

    it('resolves completed pre-tool streams through transient thinking activity groups', () => {
        const question = makeMessage({
            timestamp: 1000,
            type: AgentMessageType.QUESTION,
            message: 'What are the news headlines in Japan today?',
        });
        const tool = makeMessage({
            timestamp: 3000,
            type: AgentMessageType.THOUGHT,
            message: 'Searching for Japan news headlines via Serper...',
            details: {
                activity_group_id: 'activity-10',
                tool: 'web_search_serper',
                tool_status: 'completed',
                tool_run_id: 'tool-1',
            },
        });
        const thinkingMarker = makeMessage({
            timestamp: 4000,
            type: AgentMessageType.THOUGHT,
            message: 'Thinking...',
            details: {
                activity_id: 'thinking-10',
                activity_group_id: 'activity-10',
                display_role: 'thinking',
            },
        });

        const summaryMessages = buildSummaryDisplayMessages(
            [question, tool, thinkingMarker],
            new Map([
                [
                    'thinking-10',
                    {
                        text: 'I will now perform a web search to retrieve the latest news headlines.',
                        startTimestamp: 2000,
                        activityId: 'thinking-10',
                        isComplete: true,
                    },
                ],
            ]),
        );
        const streamedPreamble = summaryMessages.find(
            (message) => message.message === 'I will now perform a web search to retrieve the latest news headlines.',
        );

        expect(streamedPreamble).toMatchObject({
            type: AgentMessageType.THOUGHT,
            details: {
                activity_group_id: 'activity-10',
                display_role: 'tool_preamble',
                tools: ['web_search_serper'],
            },
        });

        const items = buildSummaryConversationItems(summaryMessages, true);

        expect(items.map((item) => item.type)).toEqual(['message', 'work']);
        if (items[1].type !== 'work') {
            throw new Error('Expected bridged streaming preamble to be grouped into the work row');
        }
        expect(items[1].messages).toEqual([streamedPreamble, tool]);
    });

    it('does not duplicate completed streaming prose once persisted prose replaces it', () => {
        const answer = makeMessage({
            timestamp: 3000,
            type: AgentMessageType.ANSWER,
            message: 'Here are the headlines.',
            details: {
                activity_id: 'activity-1',
                streamed: true,
            },
        });

        const summaryMessages = buildSummaryDisplayMessages(
            [answer],
            new Map([
                [
                    'activity-1',
                    {
                        text: 'Here are the headlines.',
                        startTimestamp: 2000,
                        activityId: 'activity-1',
                        isComplete: true,
                    },
                ],
            ]),
        );

        expect(summaryMessages).toEqual([answer]);
    });

    it('does not duplicate persisted reasoning without streaming metadata across intervening activity', () => {
        const activity = makeMessage({
            timestamp: 2500,
            type: AgentMessageType.THOUGHT,
            message: 'Launching workstream',
            details: {
                tool: 'launch_workstream',
                tool_status: 'completed',
                tool_run_id: 'tool-1',
            },
        });
        const reasoning = makeMessage({
            timestamp: 3000,
            type: AgentMessageType.THOUGHT,
            message: 'Launching parallel processing',
            details: {
                display_role: 'reasoning',
            },
        });

        const summaryMessages = buildSummaryDisplayMessages(
            [activity, reasoning],
            new Map([
                [
                    'stream-1',
                    {
                        text: 'Launching parallel processing',
                        startTimestamp: 2000,
                        isComplete: true,
                    },
                ],
            ]),
        );

        expect(summaryMessages).toEqual([activity, reasoning]);
    });

    it('does not duplicate completed tool preamble streams once persisted prose replaces them', () => {
        const preamble = makeMessage({
            timestamp: 3000,
            type: AgentMessageType.THOUGHT,
            message: 'Got my tools ready. Querying now!',
            details: {
                activity_id: 'activity-1',
                display_role: 'tool_preamble',
                tools: ['search_documents'],
                streamed: true,
            },
        });

        const summaryMessages = buildSummaryDisplayMessages(
            [preamble],
            new Map([
                [
                    'activity-1',
                    {
                        text: 'Got my tools ready. Querying now!',
                        startTimestamp: 2000,
                        activityId: 'activity-1',
                        isComplete: true,
                    },
                ],
            ]),
        );

        expect(summaryMessages).toEqual([preamble]);
    });

    it('keeps completed answer streams as assistant prose when a later tool message follows', () => {
        const question = makeMessage({
            timestamp: 1000,
            type: AgentMessageType.QUESTION,
            message: 'What are the news headlines in Tokyo today?',
        });
        const thinkingMarker = makeMessage({
            timestamp: 2000,
            type: AgentMessageType.THOUGHT,
            message: 'Thinking...',
            details: {
                display_role: 'thinking',
                activity_id: 'reply-1',
            },
        });
        const updatePlan = makeMessage({
            timestamp: 4000,
            type: AgentMessageType.THOUGHT,
            message: 'I have extracted the relevant news headlines and presented them.',
            details: {
                tool: 'update_plan',
                tool_status: 'running',
                tool_run_id: 'tool-1',
            },
        });

        const summaryMessages = buildSummaryDisplayMessages(
            [question, thinkingMarker, updatePlan],
            new Map([
                [
                    'reply-1',
                    {
                        text: 'Here are some of the top news headlines related to Tokyo today.',
                        startTimestamp: 3000,
                        activityId: 'reply-1',
                        isComplete: true,
                    },
                ],
            ]),
        );

        const streamedAnswer = summaryMessages.find(
            (message) => message.message === 'Here are some of the top news headlines related to Tokyo today.',
        );
        expect(streamedAnswer?.type).toBe(AgentMessageType.ANSWER);
        expect(streamedAnswer?.details?.display_role).toBeUndefined();
    });
});

describe('ModernAgentOutput summary - answer sent with the final tool call', () => {
    const question = makeMessage({ timestamp: 1000, type: AgentMessageType.QUESTION, message: 'Analyze our cashflow' });
    const query = makeMessage({
        timestamp: 2000,
        message: 'Querying the open orders',
        details: { tool: 'execute_shell', tool_status: 'completed', tool_run_id: 'tool-1' },
    });
    const finalProse = makeMessage({
        timestamp: 3000,
        message: '## Cashflow\n\nOutstanding receivables total $4.2M.',
        details: { display_role: 'tool_preamble', tools: ['update_plan'], streamed: true },
    });
    const planUpdate = makeMessage({
        timestamp: 3100,
        message: 'Analysis complete.',
        details: { tool: 'update_plan', tool_status: 'completed' },
    });
    const emptyAnswer = makeMessage({
        timestamp: 4000,
        type: AgentMessageType.ANSWER,
        message: '',
        details: { streamed: true },
    });
    const idle = makeMessage({ timestamp: 4100, type: AgentMessageType.IDLE, message: 'Waiting for your command...' });

    it('shows the prose of the final tool call as the answer when the answer itself is empty', () => {
        const items = buildSummaryConversationItems([question, query, finalProse, planUpdate, emptyAnswer, idle], true);

        expect(items.map((item) => item.type)).toEqual(['message', 'work', 'message']);
        expect(items[1]).toMatchObject({ type: 'work', messages: [query, planUpdate] });
        expect(items[2]).toMatchObject({
            type: 'message',
            message: { type: AgentMessageType.ANSWER, timestamp: 4000, message: finalProse.message },
        });
    });

    it('keeps the prose inside the work row while the turn has not ended', () => {
        const items = buildSummaryConversationItems([question, query, finalProse, planUpdate], false);

        expect(items.map((item) => item.type)).toEqual(['message', 'work']);
        expect(items[1]).toMatchObject({ messages: [query, finalProse, planUpdate] });
    });

    it('leaves a turn with a non-empty answer unchanged', () => {
        const answer = { ...emptyAnswer, message: 'Here is the analysis.' };
        const items = buildSummaryConversationItems([question, query, finalProse, planUpdate, answer, idle], true);

        expect(items.map((item) => item.type)).toEqual(['message', 'work', 'message']);
        expect(items[1]).toMatchObject({ messages: [query, finalProse, planUpdate] });
        expect(items[2]).toEqual({ type: 'message', message: answer });
    });

    it('drops an empty answer that has no prose to stand in for it', () => {
        const items = buildSummaryConversationItems([question, query, planUpdate, emptyAnswer, idle], true);

        expect(items.map((item) => item.type)).toEqual(['message', 'work']);
    });

    const earlierPreamble = makeMessage({
        timestamp: 1500,
        message: 'I will start by querying the outstanding orders.',
        details: { display_role: 'tool_preamble', tools: ['update_plan'], streamed: true },
    });
    const earlierPlanUpdate = { ...planUpdate, timestamp: 1600, message: 'Plan created.' };

    it.each(['', '   ', 'Working...'])('does not skip a final preamble with text %j', (message) => {
        const finalPreamble = { ...finalProse, message };
        const work = [earlierPreamble, earlierPlanUpdate, query, finalPreamble, planUpdate];
        const items = buildSummaryConversationItems([question, ...work, emptyAnswer, idle], true);

        expect(items.map((item) => item.type)).toEqual(['message', 'work']);
        expect(items[1]).toMatchObject({ messages: work });
    });

    it('does not reuse earlier prose when the final tool call has no preamble', () => {
        const work = [earlierPreamble, earlierPlanUpdate, query, planUpdate];
        const items = buildSummaryConversationItems([question, ...work, emptyAnswer, idle], true);

        expect(items.map((item) => item.type)).toEqual(['message', 'work']);
        expect(items[1]).toMatchObject({ messages: work });
    });

    it('does not reuse earlier prose for the same tool in a later iteration', () => {
        const firstUpdate = { ...earlierPlanUpdate, details: { ...planUpdate.details, tool_iteration: 1 } };
        const lastUpdate = { ...planUpdate, details: { ...planUpdate.details, tool_iteration: 2 } };
        const work = [earlierPreamble, firstUpdate, lastUpdate];
        const items = buildSummaryConversationItems([question, ...work, emptyAnswer, idle], true);

        expect(items.map((item) => item.type)).toEqual(['message', 'work']);
        expect(items[1]).toMatchObject({ messages: work });
    });

    it('does not reuse earlier prose for a later run of the same tool without iteration metadata', () => {
        const firstUpdate = { ...earlierPlanUpdate, details: { ...planUpdate.details, tool_run_id: 'plan-1' } };
        const lastUpdate = { ...planUpdate, details: { ...planUpdate.details, tool_run_id: 'plan-2' } };
        const work = [earlierPreamble, firstUpdate, lastUpdate];
        const items = buildSummaryConversationItems([question, ...work, emptyAnswer, idle], true);

        expect(items.map((item) => item.type)).toEqual(['message', 'work']);
        expect(items[1]).toMatchObject({ messages: work });
    });

    it('does not promote prose sent with a final call to a tool outside the allowlist', () => {
        const preamble = { ...finalProse, details: { ...finalProse.details, tools: ['execute_shell'] } };
        const finalQuery = { ...query, timestamp: 3050, details: { ...query.details, tool_run_id: 'tool-2' } };
        const work = [query, preamble, finalQuery];
        const items = buildSummaryConversationItems([question, ...work, emptyAnswer, idle], true);

        expect(items.map((item) => item.type)).toEqual(['message', 'work']);
        expect(items[1]).toMatchObject({ messages: work });
    });

    it('does not promote prose when the final batch mixes an allowlisted tool with another tool', () => {
        const preamble = { ...finalProse, details: { ...finalProse.details, tools: ['execute_shell', 'update_plan'] } };
        const finalQuery = { ...query, timestamp: 3050, details: { ...query.details, tool_run_id: 'tool-2' } };
        const work = [query, preamble, finalQuery, planUpdate];
        const items = buildSummaryConversationItems([question, ...work, emptyAnswer, idle], true);

        expect(items.map((item) => item.type)).toEqual(['message', 'work']);
        expect(items[1]).toMatchObject({ messages: work });
    });
});

describe('ModernAgentOutput utils - streamed deduplication', () => {
    it('shows a workstream stream only in its owning workstream', () => {
        const stream = {
            text: 'Child work in progress',
            startTimestamp: 1000,
            workstreamId: 'research',
        };

        expect(isStreamingDataVisibleInWorkstream(stream, 'all')).toBe(false);
        expect(isStreamingDataVisibleInWorkstream(stream, 'main')).toBe(false);
        expect(isStreamingDataVisibleInWorkstream(stream, 'research')).toBe(true);
        expect(isStreamingDataVisibleInWorkstream(stream, 'writing')).toBe(false);

        const streams = new Map([['stream-1', stream]]);
        expect(groupMessagesWithStreaming([], streams, 'all')).toHaveLength(0);
        expect(groupMessagesWithStreaming([], streams, 'research')).toHaveLength(1);
    });

    it('keeps main-agent streams in the main conversation', () => {
        const stream = {
            text: 'Main response in progress',
            startTimestamp: 1000,
        };

        expect(isStreamingDataVisibleInWorkstream(stream, 'all')).toBe(true);
        expect(isStreamingDataVisibleInWorkstream(stream, 'main')).toBe(true);
    });

    it('skips a stale streaming item once an equivalent streamed answer is persisted', () => {
        const answer = makeMessage({
            timestamp: 2000,
            type: AgentMessageType.ANSWER,
            message: 'Here is the final synthesis.',
            details: {
                streamed: true,
            },
        });

        const grouped = groupMessagesWithStreaming(
            [answer],
            new Map([
                [
                    'stream-1',
                    {
                        text: 'Here is the final synthesis.',
                        startTimestamp: 1000,
                        workstreamId: 'main',
                    },
                ],
            ]),
        );

        expect(grouped).toHaveLength(1);
        expect(grouped[0].type).toBe('single');
    });

    it('skips a stale streaming item when the persisted message matches by activity id', () => {
        const answer = makeMessage({
            timestamp: 2000,
            type: AgentMessageType.ANSWER,
            message: 'Different final text',
            details: {
                activity_id: 'activity-1',
            },
        });

        const grouped = groupMessagesWithStreaming(
            [answer],
            new Map([
                [
                    'activity-1',
                    {
                        text: 'partial text',
                        startTimestamp: 1000,
                        workstreamId: 'main',
                        activityId: 'activity-1',
                    },
                ],
            ]),
        );

        expect(grouped).toHaveLength(1);
        expect(grouped[0].type).toBe('single');
    });

    it('does not replace a run-scoped stream with a different stream using the same activity id', () => {
        const answer = makeMessage({
            timestamp: 2000,
            type: AgentMessageType.ANSWER,
            message: 'Different final text',
            details: {
                activity_id: 'activity-1',
                streaming_id: 'run-b-activity-1',
                streaming_id_scope: 'workflow_run',
            },
        });

        expect(
            isStreamReplacedByMessage(
                {
                    text: 'partial text',
                    startTimestamp: 1000,
                    workstreamId: 'main',
                    activityId: 'activity-1',
                    streamingId: 'run-a-activity-1',
                },
                [answer],
            ),
        ).toBe(false);
    });

    it('does not treat a tool event with the same activity id as a replacement for streamed prose', () => {
        const tool = makeMessage({
            timestamp: 2000,
            type: AgentMessageType.THOUGHT,
            message: 'Searching',
            details: {
                activity_id: 'activity-1',
                tool: 'web_search_serper',
                tool_status: 'running',
                tool_run_id: 'tool-1',
            },
        });

        expect(
            isStreamReplacedByMessage(
                {
                    text: 'I will search first.',
                    startTimestamp: 1000,
                    activityId: 'activity-1',
                },
                [tool],
            ),
        ).toBe(false);
    });

    it('replaces matching streamed prose with persisted thinking prose, but not a generic marker', () => {
        const matchingThinking = makeMessage({
            timestamp: 2000,
            type: AgentMessageType.THOUGHT,
            message: 'Launching parallel processing',
            details: {
                activity_id: 'activity-1',
                display_role: 'thinking',
            },
        });
        const genericMarker = makeMessage({
            timestamp: 2000,
            type: AgentMessageType.THOUGHT,
            message: 'Thinking...',
            details: {
                activity_id: 'activity-1',
                display_role: 'thinking',
            },
        });
        const streaming = {
            text: 'Launching parallel processing',
            startTimestamp: 1000,
            activityId: 'activity-1',
        };

        expect(isStreamReplacedByMessage(streaming, [matchingThinking])).toBe(true);
        expect(isStreamReplacedByMessage(streaming, [genericMarker])).toBe(false);
    });
});

describe('ModernAgentOutput utils - adjacent rendered deduplication', () => {
    it('collapses adjacent answer and complete messages with the same text', () => {
        const previous = makeMessage({
            timestamp: 1000,
            type: AgentMessageType.ANSWER,
            message: 'Final answer',
            workstream_id: 'main',
        });
        const current = makeMessage({
            timestamp: 1500,
            type: AgentMessageType.COMPLETE,
            message: 'Final answer',
            workstream_id: 'main',
        });

        expect(shouldCollapseAdjacentRenderedMessage(previous, current)).toBe(true);
    });

    it('collapses the completion message into an answer whose citation markers the finaliser rewrote', () => {
        const id = '6b1215d9bcc709370d6209f5';
        const previous = makeMessage({
            timestamp: 1000,
            type: AgentMessageType.ANSWER,
            message: `The fee is 5% [cite:${id}:p20-2+3]. It is due in May [cite:${id}:p21-4].`,
            workstream_id: 'main',
        });
        const current = makeMessage({
            timestamp: 4000,
            type: AgentMessageType.COMPLETE,
            message: `The fee is 5% [cite:${id}:p20-2] [cite:${id}:p20-3]. It is due in May.`,
            workstream_id: 'main',
        });

        expect(shouldCollapseAdjacentRenderedMessage(previous, current)).toBe(true);
    });

    it('collapses adjacent streamed thought and answer messages with the same text', () => {
        const previous = makeMessage({
            timestamp: 1000,
            type: AgentMessageType.THOUGHT,
            message: 'Synthesizing results',
            workstream_id: 'roundtable',
            details: {
                streamed: true,
            },
        });
        const current = makeMessage({
            timestamp: 1200,
            type: AgentMessageType.ANSWER,
            message: 'Synthesizing results',
            workstream_id: 'roundtable',
            details: {
                streamed: true,
            },
        });

        expect(shouldCollapseAdjacentRenderedMessage(previous, current)).toBe(true);
    });

    it('keeps repeated content when it is from a different workstream', () => {
        const previous = makeMessage({
            timestamp: 1000,
            type: AgentMessageType.ANSWER,
            message: 'Same text',
            workstream_id: 'alpha',
        });
        const current = makeMessage({
            timestamp: 1200,
            type: AgentMessageType.COMPLETE,
            message: 'Same text',
            workstream_id: 'beta',
        });

        expect(shouldCollapseAdjacentRenderedMessage(previous, current)).toBe(false);
    });
});

describe('ModernAgentOutput summary - completion result without an answer', () => {
    const question = makeMessage({ timestamp: 1000, type: AgentMessageType.QUESTION, message: 'How many clients?' });
    const tool = makeMessage({
        timestamp: 2000,
        type: AgentMessageType.THOUGHT,
        message: 'Counting clients...',
        details: { tool: 'search_documents', tool_status: 'completed', tool_run_id: 'call-1' },
    });
    const ending = makeMessage({
        timestamp: 3000,
        type: AgentMessageType.UPDATE,
        message: 'Ending conversation successfully.',
        details: { tool: 'end_conversation', tool_run_id: 'call-2' },
    });
    const complete = makeMessage({
        timestamp: 4000,
        type: AgentMessageType.COMPLETE,
        message: 'There are 42 clients with compliance checks.',
        details: { event_class: 'user_content', streamed: true, end_conversation_status: 'success' },
    });
    const messageTexts = (items: ReturnType<typeof buildSummaryConversationItems>) =>
        items.flatMap((item) => (item.type === 'message' ? [item.message.message] : []));

    it('shows the result of a run that ended through end_conversation', () => {
        const items = buildSummaryConversationItems([question, tool, ending, complete], true);

        expect(items[items.length - 1]).toEqual({ type: 'message', message: complete });
    });

    it.each([
        ['in the work of the turn', [tool, ending]],
        ['alone', []],
    ])('shows a result that repeats the reasoning %s', (_place, work) => {
        const reasoning = makeMessage({
            timestamp: 1500,
            type: AgentMessageType.THOUGHT,
            message: complete.message,
            details: { display_role: 'reasoning' },
        });

        const items = buildSummaryConversationItems([question, reasoning, ...work, complete], true);

        expect(items[items.length - 1]).toEqual({ type: 'message', message: complete });
    });

    it('does not repeat a result the turn already answered', () => {
        const answer = makeMessage({ timestamp: 3500, type: AgentMessageType.ANSWER, message: complete.message });

        const items = buildSummaryConversationItems([question, tool, answer, complete], true);

        expect(messageTexts(items)).toEqual([question.message, answer.message]);
    });

    it('treats an answer with no work after it as final even when the completion differs', () => {
        const answer = makeMessage({ timestamp: 3500, type: AgentMessageType.ANSWER, message: '42 clients.' });

        const items = buildSummaryConversationItems([question, tool, answer, complete], true);

        expect(messageTexts(items)).toEqual([question.message, answer.message]);
    });

    it('shows the result of a run that kept working after an interim answer', () => {
        const interim = makeMessage({ timestamp: 2200, type: AgentMessageType.ANSWER, message: 'Step 1 done.' });

        const items = buildSummaryConversationItems([question, interim, tool, ending, complete], true);

        expect(messageTexts(items)).toEqual([question.message, interim.message, complete.message]);
    });

    it('shows a streamed result once', () => {
        const streamed = buildSummaryDisplayMessages(
            [question, tool, complete],
            new Map([
                [
                    'stream-1',
                    {
                        text: complete.message as string,
                        workstreamId: 'main',
                        isComplete: true,
                        startTimestamp: 3500,
                    },
                ],
            ]),
        );

        const items = buildSummaryConversationItems(streamed, true);

        expect(messageTexts(items)).toEqual([question.message, complete.message]);
    });

    it('shows the result when only an earlier turn was answered', () => {
        const firstAnswer = makeMessage({ timestamp: 500, type: AgentMessageType.ANSWER, message: 'Hello.' });
        const firstQuestion = makeMessage({ timestamp: 100, type: AgentMessageType.QUESTION, message: 'Hi' });

        const items = buildSummaryConversationItems([firstQuestion, firstAnswer, question, tool, complete], true);

        expect(messageTexts(items)).toEqual([
            firstQuestion.message,
            firstAnswer.message,
            question.message,
            complete.message,
        ]);
    });

    it('shows the result of a run with no user question', () => {
        expect(messageTexts(buildSummaryConversationItems([tool, complete], true))).toEqual([complete.message]);
    });

    it('ignores empty and placeholder completion text', () => {
        const empty = makeMessage({ ...complete, message: '  ' });
        const placeholder = makeMessage({ ...complete, message: 'Working...' });

        expect(messageTexts(buildSummaryConversationItems([question, tool, empty], true))).toEqual([question.message]);
        expect(messageTexts(buildSummaryConversationItems([question, tool, placeholder], true))).toEqual([
            question.message,
        ]);
    });

    it('still hides the idle status text', () => {
        const idle = makeMessage({
            timestamp: 4000,
            type: AgentMessageType.IDLE,
            message: 'Waiting for your command...',
        });

        expect(messageTexts(buildSummaryConversationItems([question, tool, idle], true))).toEqual([question.message]);
    });

    it('does not repeat the summary of a run the stall breaker stopped', () => {
        const summary = 'Stopped: the agent called search_documents with the same input 4 times in a row.';
        const error = makeMessage({
            timestamp: 3000,
            type: AgentMessageType.ERROR,
            message: summary,
            details: { event_class: 'user_content', status_reason: 'tool_loop_circuit_breaker' },
        });

        const stopped = makeMessage({
            ...complete,
            message: summary,
            details: {
                ...complete.details,
                end_conversation_status: 'failure',
                end_conversation_reason: 'tool_loop_circuit_breaker',
            },
        });

        const items = buildSummaryConversationItems([tool, error, stopped], true);

        expect(messageTexts(items)).toEqual([summary]);
    });

    it('does not repeat the last tool preamble of a run stopped mid-task', () => {
        const preamble = makeMessage({
            timestamp: 1500,
            type: AgentMessageType.THOUGHT,
            message: 'Now I will fetch the next page.',
            details: { display_role: 'tool_preamble', tool: 'search_documents', streamed: true },
        });

        const items = buildSummaryConversationItems([preamble, tool, { ...complete, message: preamble.message }], true);

        expect(items.some((item) => item.type === 'message' && item.message.type === AgentMessageType.COMPLETE)).toBe(
            false,
        );
    });

    it.each(['end_conversation', 'browser_finish'])('shows a result the agent also wrote alongside %s', (closer) => {
        const preamble = makeMessage({
            timestamp: 2500,
            type: AgentMessageType.THOUGHT,
            message: complete.message,
            details: { display_role: 'tool_preamble', tools: [closer], streamed: true },
        });

        const items = buildSummaryConversationItems([question, tool, preamble, ending, complete], true);

        expect(items[items.length - 1]).toEqual({ type: 'message', message: complete });
    });

    it('does not show a status completion as a result', () => {
        const processComplete = makeMessage({
            timestamp: 4000,
            type: AgentMessageType.COMPLETE,
            message: 'Process completed at Final (final)',
            // Every posted COMPLETE carries user_content, status lines included.
            details: { event_class: 'user_content', process_event: 'completed', process_run_id: 'process-1' },
        });

        expect(messageTexts(buildSummaryConversationItems([tool, processComplete], true))).toEqual([]);
    });

    it('does not show a workstream result meant for the parent agent', () => {
        const childComplete = { ...complete, workstream_id: 'child-1', message: '{"clients": 42}' };

        expect(messageTexts(buildSummaryConversationItems([tool, childComplete], true))).toEqual([]);
    });
});

describe('insertMessageInTimeline', () => {
    const message = (type: AgentMessageType, seq: number): AgentMessage => ({
        timestamp: 1_000,
        workflow_run_id: 'run-1',
        type,
        message: AgentMessageType[type],
        seq,
    });

    it('orders messages stored in the same millisecond by seq, whatever order they arrive in', () => {
        const timeline: AgentMessage[] = [];
        insertMessageInTimeline(timeline, message(AgentMessageType.COMPLETE, 2));
        insertMessageInTimeline(timeline, message(AgentMessageType.ANSWER, 1));
        expect(timeline.map((m) => m.seq)).toEqual([1, 2]);
    });
});

describe('ModernAgentOutput utils - model reasoning', () => {
    const question = makeMessage({ timestamp: 1000, type: AgentMessageType.QUESTION, message: 'Which one?' });
    const reasoning = makeMessage({
        timestamp: 2000,
        message: 'Compare both options',
        details: {
            display_role: 'reasoning',
            streamed: true,
            streaming_id: 'stream-1',
            streaming_id_scope: 'workflow_run',
            activity_group_id: 'group-1',
        },
    });
    const tool = makeMessage({
        timestamp: 2100,
        message: 'Searching',
        details: { tool: 'search_documents', tool_status: 'completed', activity_group_id: 'group-1' },
    });
    const answer = makeMessage({ timestamp: 3000, type: AgentMessageType.ANSWER, message: 'The first one' });
    const itemTypes = (messages: AgentMessage[], isCompleted = true) =>
        buildSummaryConversationItems(messages, isCompleted).map((item) =>
            item.type === 'work' ? item.messages.map((message) => message.message) : item.message.message,
        );

    it('shows the reasoning of a turn without tools as its own item above the answer', () => {
        expect(itemTypes([question, reasoning, answer])).toEqual([
            'Which one?',
            'Compare both options',
            'The first one',
        ]);
    });

    it('keeps the reasoning of a turn with tools in its work', () => {
        expect(itemTypes([question, reasoning, tool, answer])).toEqual([
            'Which one?',
            ['Compare both options', 'Searching'],
            'The first one',
        ]);
    });

    it('still shows the prose of the last tool call when reasoning precedes the empty answer', () => {
        const preamble = makeMessage({
            timestamp: 2050,
            message: 'All done: the first one.',
            details: { display_role: 'tool_preamble', tools: ['update_plan'], tool_iteration: 1 },
        });
        const plan = makeMessage({
            timestamp: 2060,
            message: 'Plan updated',
            details: { tool: 'update_plan', tool_status: 'completed', tool_iteration: 1 },
        });
        const emptyAnswer = makeMessage({ timestamp: 3000, type: AgentMessageType.ANSWER, message: '' });

        expect(itemTypes([question, preamble, plan, { ...reasoning, timestamp: 2500 }, emptyAnswer]).at(-1)).toBe(
            'All done: the first one.',
        );
    });

    it('shows activity while only reasoning has arrived', () => {
        const items = buildSummaryConversationItems([question, reasoning], false);
        expect(shouldShowSummaryActivityFallback(items, true, false)).toBe(true);
    });

    it('does not let stored reasoning hide the text of a stream that separates them', () => {
        const stream = {
            text: 'The first',
            startTimestamp: 1500,
            streamingId: 'stream-1',
        };
        expect(isStreamReplacedByMessage({ ...stream, isTyped: true }, [reasoning])).toBe(false);
        expect(isStreamReplacedByMessage(stream, [reasoning])).toBe(true);
    });

    it('turns the live reasoning of a stream into a message of its own', () => {
        const streams = new Map([
            ['stream-1', { text: 'The first one', reasoning: 'Compare', isTyped: true, startTimestamp: 1500 }],
        ]);

        expect(buildSummaryDisplayMessages([question], streams).map((m) => [m.type, m.message])).toEqual([
            [AgentMessageType.QUESTION, 'Which one?'],
            [AgentMessageType.THOUGHT, 'Compare'],
            [AgentMessageType.ANSWER, 'The first one'],
        ]);
    });

    it('keeps reasoning out of the tool groups of the details view', () => {
        const groups = groupMessagesWithStreaming([question, reasoning, tool], new Map());
        expect(groups.map((group) => group.type)).toEqual(['single', 'single', 'tool_group']);
    });
});
