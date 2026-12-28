import { fireEvent, screen, within } from '@testing-library/react';
import { type ConversationFile, FileProcessingStatus } from '@vertesia/common';
import { describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../../../__tests__/test-utils.js';
import MessageInput from './MessageInput';

describe('MessageInput', () => {
    it('shows the notice above the input', () => {
        renderWithProviders(<MessageInput onSend={vi.fn()} notice={<p>The run failed</p>} />);

        const notice = screen.getByText('The run failed');
        const input = screen.getByPlaceholderText(/Type your message/);
        expect(notice.compareDocumentPosition(input)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    });

    it('keeps document search and shortcut help inside the compact composer', async () => {
        const renderDocumentSearch = vi.fn(() => null);

        renderWithProviders(
            <MessageInput
                onSend={vi.fn()}
                renderDocumentSearch={renderDocumentSearch}
                selectedDocuments={[{ id: 'doc-1', name: 'Loan package' }]}
                isCompleted
            />,
        );

        expect(screen.getByPlaceholderText(/Type your message/)).not.toBeNull();
        expect(screen.getByText('Loan package')).not.toBeNull();

        fireEvent.pointerDown(screen.getByRole('button', { name: /Add attachment/i }));
        fireEvent.click(await screen.findByText('Attach Documents'));

        expect(renderDocumentSearch).toHaveBeenLastCalledWith(
            expect.objectContaining({
                isOpen: true,
            }),
        );
    });

    it('keeps upload available while the composer is disabled by a running agent', () => {
        const onFilesSelected = vi.fn();
        const { container } = renderWithProviders(
            <MessageInput onSend={vi.fn()} onFilesSelected={onFilesSelected} disabled isStreaming />,
        );

        const menuTrigger = screen.getByRole('button', { name: /Add attachment/i });
        expect((menuTrigger as HTMLButtonElement).disabled).toBe(false);

        const input = container.querySelector('input[type="file"]');
        const file = new File(['hello'], 'hello.txt', { type: 'text/plain' });
        if (!input) {
            throw new Error('Expected hidden file input to be rendered');
        }

        fireEvent.change(input, {
            target: {
                files: [file],
            },
        });

        expect(onFilesSelected).toHaveBeenCalledWith([file]);
    });

    it('does not send or clear the text when Enter is pressed while files are still processing', () => {
        const onSend = vi.fn();
        renderWithProviders(<MessageInput onSend={onSend} onFilesSelected={vi.fn()} hasProcessingFiles />);

        const textbox = screen.getByRole('textbox') as HTMLTextAreaElement;
        fireEvent.change(textbox, { target: { value: 'please analyze this' } });
        fireEvent.keyDown(textbox, { key: 'Enter' });

        expect(onSend).not.toHaveBeenCalled();
        // The typed text must be retained so the user doesn't have to re-type it.
        expect(textbox.value).toBe('please analyze this');
    });

    it('sends and clears the text on Enter once files have finished processing', () => {
        const onSend = vi.fn();
        renderWithProviders(<MessageInput onSend={onSend} onFilesSelected={vi.fn()} />);

        const textbox = screen.getByRole('textbox') as HTMLTextAreaElement;
        fireEvent.change(textbox, { target: { value: 'please analyze this' } });
        fireEvent.keyDown(textbox, { key: 'Enter' });

        expect(onSend).toHaveBeenCalledWith('please analyze this');
        expect(textbox.value).toBe('');
    });

    it('renders attachment actions before the MCP slot', () => {
        renderWithProviders(<MessageInput onSend={vi.fn()} mcpSlot={<button type="button">MCP</button>} isCompleted />);

        const attachmentButton = screen.getByRole('button', { name: /Add attachment/i });
        const mcpButton = screen.getByRole('button', { name: 'MCP' });

        expect(attachmentButton.compareDocumentPosition(mcpButton) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });

    it('accepts dropped files when upload is enabled', () => {
        const onFilesSelected = vi.fn();
        const { container } = renderWithProviders(<MessageInput onSend={vi.fn()} onFilesSelected={onFilesSelected} />);
        const dropTarget = container.firstElementChild;
        const file = new File(['hello'], 'hello.txt', { type: 'text/plain' });

        if (!dropTarget) {
            throw new Error('Expected composer drop target to be rendered');
        }

        fireEvent.dragOver(dropTarget, {
            dataTransfer: {
                files: [file],
            },
        });

        expect(screen.getByText('Drop files to upload')).not.toBeNull();

        fireEvent.drop(dropTarget, {
            dataTransfer: {
                files: [file],
            },
        });

        expect(onFilesSelected).toHaveBeenCalledWith([file]);
    });

    it('does not show a local drop area when parent drag handling is enabled', () => {
        const onFilesSelected = vi.fn();
        const { container } = renderWithProviders(
            <MessageInput onSend={vi.fn()} onFilesSelected={onFilesSelected} disableDropZone />,
        );
        const dropTarget = container.firstElementChild;
        const file = new File(['hello'], 'hello.txt', { type: 'text/plain' });

        if (!dropTarget) {
            throw new Error('Expected composer drop target to be rendered');
        }

        fireEvent.dragOver(dropTarget, {
            dataTransfer: {
                files: [file],
            },
        });
        fireEvent.drop(dropTarget, {
            dataTransfer: {
                files: [file],
            },
        });

        expect(screen.queryByText('Drop files to upload')).toBeNull();
        expect(onFilesSelected).not.toHaveBeenCalled();
    });

    it('allows removing a processed file chip', () => {
        const onRemoveFile = vi.fn();
        const processingFiles = new Map<string, ConversationFile>([
            [
                'file-1',
                {
                    id: 'file-1',
                    name: 'wrong.png',
                    content_type: 'image/png',
                    size: 1,
                    status: FileProcessingStatus.READY,
                    started_at: 1_000,
                },
            ],
        ]);

        renderWithProviders(
            <MessageInput
                onSend={vi.fn()}
                onFilesSelected={vi.fn()}
                processingFiles={processingFiles}
                onRemoveFile={onRemoveFile}
            />,
        );

        fireEvent.click(screen.getByRole('button', { name: /Remove wrong.png/i }));

        expect(onRemoveFile).toHaveBeenCalledWith('file-1');
    });

    it('renders image processing files as thumbnails when a preview URL is available', () => {
        const processingFiles = new Map<string, ConversationFile>([
            [
                'file-1',
                {
                    id: 'file-1',
                    name: 'wrong.png',
                    content_type: 'image/png',
                    size: 1,
                    status: FileProcessingStatus.READY,
                    started_at: 1_000,
                    preview_url: 'blob:wrong',
                } as ConversationFile & { preview_url: string },
            ],
        ]);

        renderWithProviders(
            <MessageInput
                onSend={vi.fn()}
                onFilesSelected={vi.fn()}
                processingFiles={processingFiles}
                onRemoveFile={vi.fn()}
            />,
        );

        expect(screen.getByRole('img', { name: 'wrong.png' })).not.toBeNull();
        expect(screen.getByText('Ready')).not.toBeNull();
    });

    it('collapses large attachment lists while preserving attachment actions', () => {
        const onRemoveDocument = vi.fn();
        const selectedDocuments = ['Alpha', 'Beta', 'Gamma', 'Delta', 'Epsilon'].map((name, index) => ({
            id: `doc-${index}`,
            name,
        }));

        renderWithProviders(
            <MessageInput onSend={vi.fn()} selectedDocuments={selectedDocuments} onRemoveDocument={onRemoveDocument} />,
        );

        expect(screen.getByText('Alpha')).not.toBeNull();
        expect(screen.getByText('Gamma')).not.toBeNull();
        expect(screen.queryByText('Delta')).toBeNull();
        expect(screen.getByText('+2')).not.toBeNull();

        fireEvent.click(screen.getByRole('button', { name: /show more/i }));

        expect(screen.getByText('Delta')).not.toBeNull();
        expect(screen.getByText('Epsilon')).not.toBeNull();
        expect(screen.getByRole('button', { name: /show less/i })).not.toBeNull();

        fireEvent.click(screen.getByRole('button', { name: /Remove Epsilon/i }));

        expect(onRemoveDocument).toHaveBeenCalledWith('doc-4');

        fireEvent.click(screen.getByRole('button', { name: /show less/i }));

        expect(screen.queryByText('Delta')).toBeNull();
        expect(screen.getByText('+2')).not.toBeNull();
    });

    it('renders context usage and triggers manual compaction', async () => {
        const onCompactContext = vi.fn();

        renderWithProviders(
            <MessageInput
                onSend={vi.fn()}
                contextWindowUsage={{
                    usedTokens: 50_000,
                    checkpointTokens: 100_000,
                    usedPercent: 50,
                    remainingPercent: 50,
                }}
                onCompactContext={onCompactContext}
                isStreaming
            />,
        );

        const contextButton = screen.getByRole('button', { name: /50% context used/i });

        fireEvent.pointerMove(contextButton);

        expect((await screen.findAllByText('Context size: 50K / 100K tokens')).length).toBeGreaterThan(0);

        fireEvent.click(contextButton);

        expect(onCompactContext).toHaveBeenCalledTimes(1);
    });

    it('shows active workstream names above the compact composer', () => {
        renderWithProviders(
            <MessageInput
                onSend={vi.fn()}
                isStreaming
                activeWorkstreams={[
                    {
                        workstream_id: 'qa_tasks',
                        launch_id: 'launch-1',
                        elapsed_ms: 0,
                        deadline_ms: 0,
                        remaining_ms: 0,
                        status: 'running',
                    },
                    {
                        workstream_id: 'qa_assignee',
                        launch_id: 'launch-2',
                        elapsed_ms: 0,
                        deadline_ms: 0,
                        remaining_ms: 0,
                        status: 'running',
                        phase: 'browser_use',
                    },
                ]}
            />,
        );

        const tray = document.querySelector('[data-agent-active-workstreams]');
        if (!(tray instanceof HTMLElement)) {
            throw new Error('Expected active workstream tray to be rendered');
        }

        expect(within(tray).getByText('Agent has 2 active workstreams running')).not.toBeNull();
        expect(within(tray).getByText('QA Tasks')).not.toBeNull();
        expect(within(tray).getByText('QA Assignee')).not.toBeNull();
        expect(within(tray).getByText('Browser Use')).not.toBeNull();
        expect(
            tray.compareDocumentPosition(screen.getByRole('textbox')) & Node.DOCUMENT_POSITION_FOLLOWING,
        ).toBeTruthy();
    });

    it('collapses large workstream lists and navigates from a selected workstream', () => {
        const onSelectWorkstream = vi.fn();
        const activeWorkstreams = ['alpha', 'beta', 'gamma', 'delta', 'epsilon'].map((workstream_id, index) => ({
            workstream_id,
            launch_id: `launch-${index}`,
            elapsed_ms: 0,
            deadline_ms: 0,
            remaining_ms: 0,
            status: 'running' as const,
        }));

        renderWithProviders(
            <MessageInput
                onSend={vi.fn()}
                isStreaming
                activeWorkstreams={activeWorkstreams}
                onSelectWorkstream={onSelectWorkstream}
            />,
        );

        expect(screen.getByRole('button', { name: 'Alpha' })).not.toBeNull();
        expect(screen.getByRole('button', { name: 'Gamma' })).not.toBeNull();
        expect(screen.queryByRole('button', { name: 'Delta' })).toBeNull();
        expect(screen.getByText('+2')).not.toBeNull();
        expect(screen.getByText('Show more')).not.toBeNull();

        fireEvent.click(screen.getByRole('button', { name: /show more/i }));

        expect(screen.getByRole('button', { name: 'Delta' })).not.toBeNull();
        expect(screen.getByRole('button', { name: 'Epsilon' })).not.toBeNull();
        expect(screen.getByRole('button', { name: /show less/i })).not.toBeNull();

        fireEvent.click(screen.getByRole('button', { name: 'Delta' }));

        expect(onSelectWorkstream).toHaveBeenCalledWith('delta');
        expect(screen.queryByRole('button', { name: 'Delta' })).toBeNull();
        expect(screen.getByRole('button', { name: /show more/i })).not.toBeNull();
    });
});

it('shows remaining USD, fallback tokens and incomplete accounting in the context tooltip', async () => {
    renderWithProviders(
        <MessageInput
            onSend={vi.fn()}
            onCompactContext={vi.fn()}
            contextWindowUsage={{ usedTokens: 1000, checkpointTokens: 10000, usedPercent: 10, remainingPercent: 90 }}
            remainingBudget={{
                limitUsd: 2,
                remainingUsd: 1.75,
                limitTokens: 1000000,
                remainingTokens: 980000,
                incomplete: true,
            }}
        />,
    );
    fireEvent.pointerMove(screen.getByRole('button', { name: /10% context used/i }));
    expect((await screen.findAllByText('Run budget remaining: $1.7500 / $2.0000')).length).toBeGreaterThan(0);
    expect(screen.getAllByText('Fallback tokens remaining: 980K / 1,000K').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Accounting incomplete; remaining budget may be overstated.').length).toBeGreaterThan(0);
});
