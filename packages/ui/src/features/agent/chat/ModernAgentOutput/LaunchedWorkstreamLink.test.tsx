// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { type AgentMessage, AgentMessageType } from '@vertesia/common';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getWorkstreamsByToolCall } from '../workstreams.js';
import { LaunchedWorkstreamLink, LaunchedWorkstreamsContext } from './LaunchedWorkstreamLink.js';

vi.mock('@vertesia/ui/i18n', () => ({
    useUITranslation: () => ({ t: (key: string, values?: { workstream?: string }) => `${key} ${values?.workstream}` }),
}));

const launched: AgentMessage = {
    timestamp: 1_000,
    workflow_run_id: 'run-1',
    type: AgentMessageType.UPDATE,
    message: 'launched',
    workstream_id: 'pricing',
    details: {
        workstream_event: 'launched',
        workstream_id: 'pricing',
        launch_id: 'launch-1',
        launch_tool_use_id: 'tool-1',
    },
};

function renderLink(toolUseId: string | undefined, onSelect = vi.fn()) {
    render(
        <LaunchedWorkstreamsContext.Provider value={{ byToolUseId: getWorkstreamsByToolCall([launched]), onSelect }}>
            <LaunchedWorkstreamLink toolUseId={toolUseId} />
        </LaunchedWorkstreamsContext.Provider>,
    );
    return onSelect;
}

describe('LaunchedWorkstreamLink', () => {
    afterEach(cleanup);

    it('opens the sub-agent the tool call launched', () => {
        const onSelect = renderLink('tool-1');
        fireEvent.click(screen.getByRole('button', { name: 'agent.openWorkstream Pricing' }));
        expect(onSelect).toHaveBeenCalledWith('pricing');
    });

    it.each(['tool-2', undefined])('shows nothing for a tool call that launched none (%s)', (toolUseId) => {
        renderLink(toolUseId);
        expect(screen.queryByRole('button')).toBeNull();
    });
});
