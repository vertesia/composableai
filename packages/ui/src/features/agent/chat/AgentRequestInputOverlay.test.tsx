import { fireEvent, screen, waitFor } from '@testing-library/react';
import { AgentMessageType, type McpConnectUxConfig } from '@vertesia/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { axe } from '../../../__tests__/axe-helper.js';
import { renderWithProviders } from '../../../__tests__/test-utils.js';
import { AgentRequestInputOverlay } from './AgentRequestInputOverlay';
import type { RequestInputMessageWithUx } from './ModernAgentOutput/requestInputMessages';

const mocks = vi.hoisted(() => ({
    getCollectionStatus: vi.fn(),
}));

vi.mock('@vertesia/ui/session', () => ({
    useUserSession: () => ({
        client: {
            remoteMcpConnections: {
                getCollectionStatus: mocks.getCollectionStatus,
            },
        },
    }),
}));

vi.mock('../../oauth/RemoteMcpConnectionButton.js', () => ({
    RemoteMcpConnectionButton: ({ onAuthChange }: { onAuthChange: () => void }) => (
        <button type="button" onClick={onAuthChange}>
            Connect
        </button>
    ),
}));

vi.mock('../../oauth/McpStepUpButton.js', () => ({
    McpStepUpButton: ({ onGranted, requiredScope }: { onGranted: () => void; requiredScope: string }) => (
        <button type="button" onClick={onGranted}>
            Grant {requiredScope}
        </button>
    ),
}));

function createMcpRequestMessage(): RequestInputMessageWithUx {
    return {
        type: AgentMessageType.REQUEST_INPUT,
        timestamp: 1,
        workflow_run_id: 'run-1',
        workstream_id: 'main',
        message: 'Connect to Jira to continue.',
        details: {
            request_id: 'request-mcp-1',
            ux: {
                mcp_connect: {
                    app_install_id: 'app1',
                    collection_id: 'jira',
                    name: 'Jira',
                },
            },
        },
    };
}

function createToolApprovalRequestMessage(): RequestInputMessageWithUx {
    return {
        type: AgentMessageType.REQUEST_INPUT,
        timestamp: 1,
        workflow_run_id: 'run-1',
        workstream_id: 'main',
        message: 'Approve Write Artifact: quotes.md?',
        details: {
            request_id: 'write_artifact:name:quotes.md',
            tool_approval: {
                tool_name: 'write_artifact',
                tool_title: 'Write Artifact',
                target: 'name:quotes.md',
                approval_key: 'write_artifact:name:quotes.md',
            },
            ux: {
                options: [
                    { id: 'allow_once', label: 'Allow once' },
                    { id: 'allow_for_run', label: 'Allow this action for this run' },
                    { id: 'deny', label: 'Deny' },
                ],
                free_response: {
                    placeholder: 'No, and tell the agent what to do differently',
                    submit_label: 'Submit',
                    metadata: {
                        tool_approval_response: {
                            decision: 'deny_with_feedback',
                            approval_key: 'write_artifact:name:quotes.md',
                        },
                    },
                },
            },
        },
    };
}

function createFormRequestMessage(): RequestInputMessageWithUx {
    return {
        type: AgentMessageType.REQUEST_INPUT,
        timestamp: 1,
        workflow_run_id: 'run-1',
        workstream_id: 'main',
        message: 'Where should it run?\n\n- Region (required; one of: Europe)',
        details: {
            request_id: 'toolu_form',
            expires_at: '2126-01-31T09:00:00Z',
            prompt: 'Where should it run?',
            response_schema: {
                type: 'object',
                properties: { region: { type: 'string', title: 'Region', oneOf: [{ const: 'eu', title: 'Europe' }] } },
                required: ['region'],
            },
        },
    };
}

describe('AgentRequestInputOverlay', () => {
    describe('for a question with a response schema', () => {
        function setup(props: { readOnly?: boolean; message?: RequestInputMessageWithUx } = {}) {
            const onSendMessage = vi.fn();
            const { container } = renderWithProviders(
                <AgentRequestInputOverlay
                    message={createFormRequestMessage()}
                    onSendMessage={onSendMessage}
                    {...props}
                />,
            );
            return { container, onSendMessage };
        }

        it('shows the form under the question alone, and when to answer by', async () => {
            const { container } = setup();
            expect(screen.getByText('Where should it run?')).toBeTruthy();
            expect(screen.queryByText(/one of: Europe/)).toBeNull();
            expect(screen.getByText(/^Answer by .*2126/)).toBeTruthy();
            expect(await axe(container, { exclude: ['.agent-ask-question'] })).toHaveNoViolations();
        });

        it('sends the answer as text and as its values', () => {
            const { onSendMessage } = setup();
            fireEvent.change(screen.getByLabelText(/^Region/), { target: { value: 'eu' } });
            fireEvent.click(screen.getByRole('button', { name: 'Submit' }));
            expect(onSendMessage).toHaveBeenCalledWith('Europe', {
                request_input_response: { request_id: 'toolu_form', action: 'accept', content: { region: 'eu' } },
            });
        });

        it('sends a refusal to answer', () => {
            const { onSendMessage } = setup();
            fireEvent.click(screen.getByRole('button', { name: 'Decline to answer' }));
            expect(onSendMessage).toHaveBeenCalledWith('I decline to answer.', {
                request_input_response: { request_id: 'toolu_form', action: 'decline' },
            });
        });

        it('still takes free text, sent without values', () => {
            const { onSendMessage } = setup();
            fireEvent.change(screen.getByPlaceholderText('Or type a different response...'), {
                target: { value: 'wherever is cheapest' },
            });
            fireEvent.click(screen.getByRole('button', { name: 'Send' }));
            expect(onSendMessage).toHaveBeenCalledWith('wherever is cheapest', {
                request_input_response: { request_id: 'toolu_form' },
            });
        });

        it('shows the whole message, fields included, to someone who cannot answer', () => {
            setup({ readOnly: true });
            expect(screen.getByText(/one of: Europe/)).toBeTruthy();
            expect(screen.queryByRole('button', { name: 'Submit' })).toBeNull();
        });
    });

    it('hides questions without submitting and preserves the response draft', () => {
        const onSendMessage = vi.fn();
        renderWithProviders(
            <AgentRequestInputOverlay message={createToolApprovalRequestMessage()} onSendMessage={onSendMessage} />,
        );
        const input = screen.getByPlaceholderText('No, and tell the agent what to do differently');
        fireEvent.change(input, { target: { value: 'My draft' } });
        const hideButton = screen.getByRole('button', { name: 'Hide questions' });
        const contentId = hideButton.getAttribute('aria-controls');

        fireEvent.click(hideButton);

        const showButton = screen.getByRole('button', { name: 'Show questions' });
        expect(showButton.getAttribute('aria-expanded')).toBe('false');
        expect(document.getElementById(contentId ?? '')?.hidden).toBe(true);
        expect(screen.queryByRole('button', { name: 'Allow once' })).toBeNull();
        expect(screen.queryByRole('textbox')).toBeNull();
        expect(screen.getByText('Approve Write Artifact: quotes.md?').closest('[hidden]')).toBeNull();
        expect(screen.queryByText('Pending questions')).toBeNull();
        expect(onSendMessage).not.toHaveBeenCalled();

        fireEvent.click(showButton);

        expect(screen.getByRole('button', { name: 'Hide questions' }).getAttribute('aria-expanded')).toBe('true');
        expect(document.getElementById(contentId ?? '')?.hidden).toBe(false);
        expect(screen.getByRole('textbox')).toBe(input);
        expect((input as HTMLInputElement).value).toBe('My draft');
        fireEvent.click(screen.getByRole('button', { name: 'Submit' }));
        expect(onSendMessage).toHaveBeenCalledWith('My draft', expect.any(Object));
    });

    it('preserves multiple selected options when collapsed', () => {
        const message = createToolApprovalRequestMessage();
        message.details.ux = { ...message.details.ux, multiSelect: true };
        const onSendMessage = vi.fn();
        renderWithProviders(<AgentRequestInputOverlay message={message} onSendMessage={onSendMessage} />);
        const checkboxes = screen.getAllByRole('checkbox');
        fireEvent.click(checkboxes[0]);
        fireEvent.click(checkboxes[1]);
        fireEvent.click(screen.getByRole('button', { name: 'Hide questions' }));
        expect(screen.queryByRole('checkbox')).toBeNull();
        fireEvent.click(screen.getByRole('button', { name: 'Show questions' }));
        expect((screen.getAllByRole('checkbox')[0] as HTMLInputElement).checked).toBe(true);
        expect((screen.getAllByRole('checkbox')[1] as HTMLInputElement).checked).toBe(true);
        fireEvent.click(screen.getByRole('button', { name: /submit.*2/i }));
        expect(onSendMessage).toHaveBeenCalledWith('allow_once, allow_for_run', expect.any(Object));
    });

    it('keeps the same request collapsed across updates and expands a new request', () => {
        const message = createToolApprovalRequestMessage();
        const onSendMessage = vi.fn();
        const { rerender } = renderWithProviders(
            <AgentRequestInputOverlay message={message} onSendMessage={onSendMessage} />,
        );
        fireEvent.click(screen.getByRole('button', { name: 'Hide questions' }));
        rerender(<AgentRequestInputOverlay message={{ ...message }} onSendMessage={onSendMessage} />);
        expect(screen.getByRole('button', { name: 'Show questions' })).not.toBeNull();
        rerender(<AgentRequestInputOverlay message={createMcpRequestMessage()} onSendMessage={onSendMessage} />);
        expect(screen.getByRole('button', { name: 'Hide questions' })).not.toBeNull();
        expect(screen.getByRole('button', { name: 'Connect' })).not.toBeNull();
    });

    it('allows collapsing disabled prompts', () => {
        renderWithProviders(<AgentRequestInputOverlay message={createMcpRequestMessage()} disabled />);
        fireEvent.click(screen.getByRole('button', { name: 'Hide questions' }));
        expect(screen.getByRole('button', { name: 'Show questions' })).not.toBeNull();
        expect(screen.queryByRole('button', { name: 'Connect' })).toBeNull();
    });

    beforeEach(() => {
        vi.clearAllMocks();
        mocks.getCollectionStatus.mockResolvedValue({ authenticated: true });
    });

    it('lets the user decline an MCP connection request', () => {
        const onSendMessage = vi.fn();

        renderWithProviders(
            <AgentRequestInputOverlay message={createMcpRequestMessage()} onSendMessage={onSendMessage} />,
        );

        expect(screen.getAllByRole('button').map((button) => button.textContent)).toEqual(['', 'Connect', 'Decline']);

        fireEvent.click(screen.getByRole('button', { name: /decline/i }));

        expect(onSendMessage).toHaveBeenCalledTimes(1);
        expect(onSendMessage).toHaveBeenCalledWith("I don't want to connect to Jira. Continue without it.", {
            request_input_response: { request_id: 'request-mcp-1' },
        });
    });

    it('correlates a successful MCP connection response', async () => {
        const onMcpConnected = vi.fn();

        renderWithProviders(
            <AgentRequestInputOverlay
                message={createMcpRequestMessage()}
                onSendMessage={vi.fn()}
                onMcpConnected={onMcpConnected}
            />,
        );

        fireEvent.click(screen.getByRole('button', { name: 'Connect' }));

        await waitFor(() => {
            expect(onMcpConnected).toHaveBeenCalledWith(expect.objectContaining({ collection_id: 'jira' }), {
                request_input_response: { request_id: 'request-mcp-1' },
            });
        });
    });

    it('asks a connected user to grant the refused scope, and resumes once they reconnect', () => {
        const onMcpConnected = vi.fn();
        const message = createMcpRequestMessage();
        const ux = (message.details as { ux: { mcp_connect: McpConnectUxConfig } }).ux;
        ux.mcp_connect = { ...ux.mcp_connect, required_scope: 'write:jira-work', refused_tool: 'jira__create_issue' };

        renderWithProviders(
            <AgentRequestInputOverlay message={message} onSendMessage={vi.fn()} onMcpConnected={onMcpConnected} />,
        );

        expect(screen.queryByRole('button', { name: 'Connect' })).toBeNull();
        fireEvent.click(screen.getByRole('button', { name: 'Grant write:jira-work' }));

        expect(mocks.getCollectionStatus).not.toHaveBeenCalled();
        expect(onMcpConnected).toHaveBeenCalledWith(expect.objectContaining({ required_scope: 'write:jira-work' }), {
            request_input_response: { request_id: 'request-mcp-1' },
        });
    });

    it('sends a commented tool approval denial with structured metadata', () => {
        const onSendMessage = vi.fn();

        renderWithProviders(
            <AgentRequestInputOverlay message={createToolApprovalRequestMessage()} onSendMessage={onSendMessage} />,
        );

        fireEvent.change(screen.getByPlaceholderText('No, and tell the agent what to do differently'), {
            target: { value: 'Do not write a file. Put the summary in chat.' },
        });
        fireEvent.click(screen.getByRole('button', { name: 'Submit' }));

        expect(onSendMessage).toHaveBeenCalledTimes(1);
        expect(onSendMessage).toHaveBeenCalledWith('Do not write a file. Put the summary in chat.', {
            tool_approval_response: {
                decision: 'deny_with_feedback',
                approval_key: 'write_artifact:name:quotes.md',
            },
            request_input_response: {
                request_id: 'write_artifact:name:quotes.md',
            },
        });
    });

    it('sends a tool approval option with structured metadata', () => {
        const onSendMessage = vi.fn();

        renderWithProviders(
            <AgentRequestInputOverlay message={createToolApprovalRequestMessage()} onSendMessage={onSendMessage} />,
        );

        fireEvent.click(screen.getByRole('button', { name: 'Allow this action for this run' }));

        expect(onSendMessage).toHaveBeenCalledTimes(1);
        expect(onSendMessage).toHaveBeenCalledWith('allow_for_run', {
            tool_approval_response: {
                decision: 'allow_for_run',
                approval_key: 'write_artifact:name:quotes.md',
            },
            request_input_response: {
                request_id: 'write_artifact:name:quotes.md',
            },
        });
    });

    it('sends a bare option id for prompts that are not tool approvals', () => {
        const onSendMessage = vi.fn();
        const message = createToolApprovalRequestMessage();
        delete (message.details as Record<string, unknown>).tool_approval;

        renderWithProviders(<AgentRequestInputOverlay message={message} onSendMessage={onSendMessage} />);

        fireEvent.click(screen.getByRole('button', { name: 'Allow once' }));

        expect(onSendMessage).toHaveBeenCalledTimes(1);
        expect(onSendMessage).toHaveBeenCalledWith('allow_once', {
            request_input_response: { request_id: 'write_artifact:name:quotes.md' },
        });
    });

    it('renders legacy field-prefixed tool approval prompts with a friendly target', () => {
        const message = createToolApprovalRequestMessage();
        message.message = 'Approve Write Artifact: name quotes.md?';

        renderWithProviders(<AgentRequestInputOverlay message={message} onSendMessage={vi.fn()} />);

        expect(screen.getByText('Approve Write Artifact: quotes.md?')).not.toBeNull();
        expect(screen.queryByText('Approve Write Artifact: name quotes.md?')).toBeNull();
    });

    it('shows a tool approval to a read-only viewer without any way to answer it', () => {
        renderWithProviders(<AgentRequestInputOverlay message={createToolApprovalRequestMessage()} readOnly />);

        expect(screen.getByText('Approve Write Artifact: quotes.md?')).not.toBeNull();
        expect(
            screen.getByText('The agent is waiting for a response from someone allowed to act on this run.'),
        ).not.toBeNull();
        expect(screen.queryAllByRole('button')).toHaveLength(0);
        expect(screen.queryAllByRole('textbox')).toHaveLength(0);
    });

    it('shows an MCP connection request to a read-only viewer without the connect or decline controls', () => {
        renderWithProviders(<AgentRequestInputOverlay message={createMcpRequestMessage()} readOnly />);

        expect(screen.getByText('Connect to Jira to continue.')).not.toBeNull();
        expect(screen.queryAllByRole('button')).toHaveLength(0);
    });

    describe('tool call arguments', () => {
        function createUpdateTypeMessage(): RequestInputMessageWithUx {
            const message = createToolApprovalRequestMessage();
            message.message = 'Approve Content Types: Create or Update Type: Policy Directive?';
            message.details.tool_approval = {
                tool_name: 'create_or_update_type',
                tool_title: 'Content Types: Create or Update Type',
                target: 'name:Policy Directive',
                approval_key: 'create_or_update_type:name:Policy Directive',
                input: {
                    name: 'Policy Directive',
                    description: `Rewritten description. ${'More words. '.repeat(30)}`,
                    api_key: '[REDACTED]',
                    tags: ['policy', 'directive'],
                    object_schema: {
                        type: 'object',
                        properties: { title: { type: 'string' }, status: { type: 'string', enum: ['draft', 'final'] } },
                    },
                    is_chunkable: false,
                    notes: null,
                },
            };
            return message;
        }

        it('shows the arguments without opening the editor, the rest behind a toggle', () => {
            renderWithProviders(
                <AgentRequestInputOverlay message={createUpdateTypeMessage()} onSendMessage={vi.fn()} />,
            );

            const section = screen.getByRole('region', { name: 'Arguments of this call' });
            expect(section.textContent).toContain('Policy Directive');
            expect(section.textContent).toContain('Rewritten description.');
            expect(section.textContent).toContain('Redacted');
            expect(section.textContent).not.toContain('[REDACTED]');
            expect(screen.queryByText('Schema with 2 properties')).toBeNull();

            const toggle = screen.getByRole('button', { name: 'Show all 7 arguments' });
            expect(toggle.getAttribute('aria-expanded')).toBe('false');
            fireEvent.click(toggle);

            expect(screen.getByText('Schema with 2 properties')).not.toBeNull();
            expect(screen.getByText(/one of draft, final/)).not.toBeNull();
            expect(screen.getByText('2 items')).not.toBeNull();
            expect(screen.getByRole('button', { name: 'Show fewer arguments' }).getAttribute('aria-expanded')).toBe(
                'true',
            );
        });

        it('clamps a long text until the reader expands it', () => {
            renderWithProviders(
                <AgentRequestInputOverlay message={createUpdateTypeMessage()} onSendMessage={vi.fn()} />,
            );

            const more = screen.getByRole('button', { name: 'Show more' });
            const text = document.getElementById(more.getAttribute('aria-controls') ?? '');
            expect(text?.className).toContain('line-clamp-3');
            fireEvent.click(more);
            expect(text?.className).not.toContain('line-clamp-3');
        });

        it('titles the prompt with the summary the tool declares', () => {
            const message = createToolApprovalRequestMessage();
            message.details.tool_approval = {
                tool_name: 'content_source_set_sample',
                tool_title: 'Content Source: Set Sample',
                action_summary: 'Content Source: Set Sample: sync a sample of about 10% of the files',
                summary: 'sync a sample of about 10% of the files',
                approval_key: 'content_source_set_sample:abc',
                input: { content_source_id: 'cs1', sample_percent: 10 },
            };

            renderWithProviders(<AgentRequestInputOverlay message={message} onSendMessage={vi.fn()} />);

            expect(
                screen.getByText('Approve Content Source: Set Sample: sync a sample of about 10% of the files?'),
            ).not.toBeNull();
            expect(screen.getByText('Content source ID')).not.toBeNull();
        });

        it('drops the placeholder older prompts carry in their title', () => {
            const message = createToolApprovalRequestMessage();
            message.details.tool_approval = {
                tool_name: 'run_intake',
                action_summary: 'Run Intake: tool action',
                approval_key: 'run_intake:abc',
            };

            renderWithProviders(<AgentRequestInputOverlay message={message} onSendMessage={vi.fn()} />);

            expect(screen.getByText('Approve Run Intake?')).not.toBeNull();
        });

        it('has no accessibility violations', async () => {
            const { container } = renderWithProviders(
                <AgentRequestInputOverlay message={createUpdateTypeMessage()} onSendMessage={vi.fn()} />,
            );
            fireEvent.click(screen.getByRole('button', { name: 'Show all 7 arguments' }));

            expect(await axe(container)).toHaveNoViolations();
        });
    });
});
