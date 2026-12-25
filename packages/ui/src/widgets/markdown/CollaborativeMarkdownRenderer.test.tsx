/** @vitest-environment jsdom */

import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Element } from 'hast';
import type { HTMLAttributes } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../../i18n/index.js';
import {
    applyMarkdownEditingChange,
    CollaborativeMarkdownRenderer,
    createMarkdownBlockAnchor,
    formatMarkdownEditingAction,
    type MarkdownEditingAction,
} from './CollaborativeMarkdownRenderer.js';

afterEach(() => {
    cleanup();
});

function elementAt(start: number, end: number): Element {
    return {
        type: 'element',
        tagName: 'p',
        properties: {},
        children: [],
        position: {
            start: { line: 1, column: start + 1, offset: start },
            end: { line: 1, column: end + 1, offset: end },
        },
    };
}

function renderBlocks(markdown: string) {
    return render(
        <I18nProvider lng="en">
            <CollaborativeMarkdownRenderer
                resource={{ kind: 'store_document', document_id: 'document-1' }}
                onAction={vi.fn()}
            >
                {markdown}
            </CollaborativeMarkdownRenderer>
        </I18nProvider>,
    );
}

function blockForText(text: string): HTMLElement {
    const block = screen.getByText(text).closest('[data-collaborative-block]');
    if (!(block instanceof HTMLElement)) {
        throw new Error(`Expected "${text}" to be inside a collaborative block`);
    }
    return block;
}

function hoverBlockForText(text: string): HTMLElement {
    const block = blockForText(text);
    fireEvent.mouseEnter(block);
    return block;
}

describe('collaborative Markdown actions', () => {
    it('anchors a block with its range and surrounding source context', () => {
        const markdown = 'Before\n\nSelected paragraph\n\nAfter';
        const start = markdown.indexOf('Selected');
        const end = start + 'Selected paragraph'.length;

        expect(createMarkdownBlockAnchor(markdown, elementAt(start, end), 'paragraph')).toEqual({
            block_id: `paragraph:${start}:${end}`,
            block_type: 'paragraph',
            source_range: { start, end },
            exact_text: 'Selected paragraph',
            prefix: 'Before\n\n',
            suffix: '\n\nAfter',
            occurrence_index: 0,
        });
    });

    it('disambiguates repeated blocks under the same heading', () => {
        const markdown = '# Section\n\nRepeated\n\nRepeated';
        const start = markdown.lastIndexOf('Repeated');
        const end = start + 'Repeated'.length;

        expect(createMarkdownBlockAnchor(markdown, elementAt(start, end), 'paragraph')).toEqual(
            expect.objectContaining({
                heading_path: ['Section'],
                exact_text: 'Repeated',
                occurrence_index: 1,
            }),
        );
    });

    it('formats a direct artifact edit as an actionable agent message', () => {
        const action: MarkdownEditingAction = {
            operation_id: 'operation-1',
            resource: { kind: 'agent_artifact', run_id: 'run-1', path: 'draft.md' },
            base_version: 'etag-1',
            action: 'edit',
            anchor: {
                block_id: 'paragraph:0:3',
                block_type: 'paragraph',
                exact_text: 'Old',
            },
            user_change: { before: 'Old', after: 'New' },
        };

        expect(formatMarkdownEditingAction(action)).toContain('artifact:draft.md (run run-1)');
        expect(formatMarkdownEditingAction(action)).toContain('Before:\n```markdown\nOld');
        expect(formatMarkdownEditingAction(action)).toContain('After:\n```markdown\nNew');
    });

    it('uses a longer message fence when selected source contains a fenced code block', () => {
        const action: MarkdownEditingAction = {
            operation_id: 'operation-1',
            resource: { kind: 'agent_artifact', run_id: 'run-1', path: 'draft.md' },
            action: 'comment',
            anchor: {
                block_id: 'code_block:0:21',
                block_type: 'code_block',
                exact_text: '```ts\nconst n = 1;\n```',
            },
            comment: 'Rename this variable.',
        };

        expect(formatMarkdownEditingAction(action)).toContain(
            'Selected content:\n````markdown\n```ts\nconst n = 1;\n```\n````',
        );
    });

    it('submits a comment with the selected source block and version', async () => {
        const onAction = vi.fn();
        render(
            <I18nProvider lng="en">
                <CollaborativeMarkdownRenderer
                    resource={{ kind: 'store_document', document_id: 'document-1' }}
                    baseVersion="etag-1"
                    onAction={onAction}
                >
                    {'First paragraph.\n\nSecond paragraph.'}
                </CollaborativeMarkdownRenderer>
            </I18nProvider>,
        );

        const selectedBlock = hoverBlockForText('Second paragraph.');
        fireEvent.click(within(selectedBlock).getByRole('button', { name: 'Comment on selection' }));
        fireEvent.change(within(selectedBlock).getByRole('textbox'), {
            target: { value: 'Make this more specific.' },
        });
        fireEvent.click(screen.getByRole('button', { name: 'Send' }));

        await waitFor(() => expect(onAction).toHaveBeenCalledTimes(1));
        expect(onAction).toHaveBeenCalledWith(
            expect.objectContaining({
                resource: { kind: 'store_document', document_id: 'document-1' },
                base_version: 'etag-1',
                action: 'comment',
                comment: 'Make this more specific.',
                anchor: expect.objectContaining({
                    block_type: 'paragraph',
                    exact_text: 'Second paragraph.',
                }),
            }),
        );
    });

    it('briefly highlights blocks that changed between document revisions', async () => {
        const onAction = vi.fn();
        const { rerender } = render(
            <I18nProvider lng="en">
                <CollaborativeMarkdownRenderer
                    resource={{ kind: 'store_document', document_id: 'document-1' }}
                    onAction={onAction}
                >
                    {'Original paragraph.'}
                </CollaborativeMarkdownRenderer>
            </I18nProvider>,
        );

        rerender(
            <I18nProvider lng="en">
                <CollaborativeMarkdownRenderer
                    resource={{ kind: 'store_document', document_id: 'document-2' }}
                    highlightChangesFrom="Original paragraph."
                    highlightVersion={1}
                    onAction={onAction}
                >
                    {'Updated paragraph.'}
                </CollaborativeMarkdownRenderer>
            </I18nProvider>,
        );

        await waitFor(() => {
            expect(screen.getByText('Updated paragraph.').parentElement?.className).toContain('bg-mixer-success/15');
        });
    });

    it('preserves a typed draft when a document refresh invalidates its block anchor', async () => {
        const onAction = vi.fn();
        const { rerender } = render(
            <I18nProvider lng="en">
                <CollaborativeMarkdownRenderer
                    resource={{ kind: 'store_document', document_id: 'document-1' }}
                    onAction={onAction}
                >
                    {'Original paragraph.'}
                </CollaborativeMarkdownRenderer>
            </I18nProvider>,
        );

        const selectedBlock = hoverBlockForText('Original paragraph.');
        fireEvent.click(within(selectedBlock).getByRole('button', { name: 'Comment on selection' }));
        fireEvent.change(within(selectedBlock).getByRole('textbox'), {
            target: { value: 'Keep this draft recoverable.' },
        });

        rerender(
            <I18nProvider lng="en">
                <CollaborativeMarkdownRenderer
                    resource={{ kind: 'store_document', document_id: 'document-2' }}
                    onAction={onAction}
                >
                    {'Inserted paragraph.\n\nOriginal paragraph.'}
                </CollaborativeMarkdownRenderer>
            </I18nProvider>,
        );

        await waitFor(() => {
            expect(screen.getByText('Your draft was preserved')).not.toBeNull();
            expect(screen.getByDisplayValue('Keep this draft recoverable.')).not.toBeNull();
        });
    });

    it('keeps source anchors aligned when normal rendering would rewrite earlier Markdown', async () => {
        const onAction = vi.fn();
        render(
            <I18nProvider lng="en">
                <CollaborativeMarkdownRenderer
                    resource={{ kind: 'store_document', document_id: 'document-1' }}
                    onAction={onAction}
                >
                    {'Revenue was between $100M and $500M.\n\nKeep this exact.'}
                </CollaborativeMarkdownRenderer>
            </I18nProvider>,
        );

        const selectedBlock = hoverBlockForText('Keep this exact.');
        fireEvent.click(within(selectedBlock).getByRole('button', { name: 'Comment on selection' }));
        fireEvent.change(within(selectedBlock).getByRole('textbox'), {
            target: { value: 'Add evidence.' },
        });
        fireEvent.click(screen.getByRole('button', { name: 'Send' }));

        await waitFor(() => expect(onAction).toHaveBeenCalledTimes(1));
        expect(onAction).toHaveBeenCalledWith(
            expect.objectContaining({
                anchor: expect.objectContaining({
                    exact_text: 'Keep this exact.',
                    source_range: {
                        start: 'Revenue was between $100M and $500M.\n\n'.length,
                        end: 'Revenue was between $100M and $500M.\n\nKeep this exact.'.length,
                    },
                }),
            }),
        );
    });

    it('renders currency as text and anchors it to the unmodified source', async () => {
        const onAction = vi.fn();
        const currency = 'Totals ($49,137,431.65) equal the sub-totals ($49,137,431.65).';
        const { container } = render(
            <I18nProvider lng="en">
                <CollaborativeMarkdownRenderer
                    resource={{ kind: 'store_document', document_id: 'document-1' }}
                    onAction={onAction}
                >
                    {`${currency}\n\nWhere $x = \\frac{1}{2}$ holds.`}
                </CollaborativeMarkdownRenderer>
            </I18nProvider>,
        );

        expect(container.querySelectorAll('code')).toHaveLength(1);
        const selectedBlock = hoverBlockForText(currency);
        fireEvent.click(within(selectedBlock).getByRole('button', { name: 'Comment on selection' }));
        fireEvent.change(within(selectedBlock).getByRole('textbox'), { target: { value: 'Check the sum.' } });
        fireEvent.click(screen.getByRole('button', { name: 'Send' }));

        await waitFor(() => expect(onAction).toHaveBeenCalledTimes(1));
        expect(onAction).toHaveBeenCalledWith(
            expect.objectContaining({
                anchor: expect.objectContaining({
                    exact_text: currency,
                    source_range: { start: 0, end: currency.length },
                }),
            }),
        );
    });

    it('hides editing controls on a read-only surface', () => {
        render(
            <I18nProvider lng="en">
                <CollaborativeMarkdownRenderer
                    resource={{ kind: 'agent_artifact', run_id: 'run-1', path: 'draft.md' }}
                    readOnly
                    onAction={vi.fn()}
                >
                    {'Read only paragraph.'}
                </CollaborativeMarkdownRenderer>
            </I18nProvider>,
        );

        expect(screen.queryByRole('button', { name: 'Comment on selection' })).toBeNull();
        expect(screen.queryByRole('button', { name: 'Edit selection' })).toBeNull();
    });

    it('keeps comments enabled while content mutations are locked', async () => {
        const onAction = vi.fn();
        render(
            <I18nProvider lng="en">
                <CollaborativeMarkdownRenderer
                    resource={{ kind: 'agent_artifact', run_id: 'run-1', path: 'draft.md' }}
                    readOnly
                    allowComments
                    onAction={onAction}
                >
                    {'Locked paragraph.'}
                </CollaborativeMarkdownRenderer>
            </I18nProvider>,
        );

        expect(screen.queryByRole('button', { name: 'Edit selection' })).toBeNull();
        const block = hoverBlockForText('Locked paragraph.');
        expect(within(block).queryByRole('button', { name: 'Edit selection' })).toBeNull();
        fireEvent.click(within(block).getByRole('button', { name: 'Comment on selection' }));
        fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Add supporting evidence.' } });
        fireEvent.click(screen.getByRole('button', { name: 'Send' }));

        await waitFor(() => expect(onAction).toHaveBeenCalledTimes(1));
        expect(onAction).toHaveBeenCalledWith(
            expect.objectContaining({
                action: 'comment',
                comment: 'Add supporting evidence.',
                anchor: expect.objectContaining({ exact_text: 'Locked paragraph.' }),
            }),
        );
    });

    it('prevents an open component editor from submitting after the surface becomes read-only', () => {
        const onAction = vi.fn();
        const view = render(
            <I18nProvider lng="en">
                <CollaborativeMarkdownRenderer
                    resource={{ kind: 'agent_artifact', run_id: 'run-1', path: 'draft.md' }}
                    onAction={onAction}
                >
                    {'Editable paragraph.'}
                </CollaborativeMarkdownRenderer>
            </I18nProvider>,
        );

        const block = hoverBlockForText('Editable paragraph.');
        fireEvent.click(within(block).getByRole('button', { name: 'Comment on selection' }));
        fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Keep this draft.' } });

        view.rerender(
            <I18nProvider lng="en">
                <CollaborativeMarkdownRenderer
                    resource={{ kind: 'agent_artifact', run_id: 'run-1', path: 'draft.md' }}
                    readOnly
                    onAction={onAction}
                >
                    {'Editable paragraph.'}
                </CollaborativeMarkdownRenderer>
            </I18nProvider>,
        );

        expect(screen.getByRole('textbox')).toHaveProperty('disabled', true);
        const sendButton = screen.getByRole('button', { name: 'Send' });
        expect(sendButton).toHaveProperty('disabled', true);
        fireEvent.click(sendButton);
        expect(onAction).not.toHaveBeenCalled();
    });

    it('selects a list as one group instead of individual bullets', async () => {
        const onAction = vi.fn();
        const markdown = '- First bullet\n- Second bullet';
        render(
            <I18nProvider lng="en">
                <CollaborativeMarkdownRenderer
                    resource={{ kind: 'store_document', document_id: 'document-1' }}
                    onAction={onAction}
                >
                    {markdown}
                </CollaborativeMarkdownRenderer>
            </I18nProvider>,
        );

        // One control set for the whole list, none per bullet.
        const listBlock = hoverBlockForText('First bullet');
        expect(within(listBlock).getAllByRole('button', { name: 'Comment on selection' })).toHaveLength(1);

        fireEvent.click(within(listBlock).getByRole('button', { name: 'Edit selection' }));
        fireEvent.change(screen.getByRole('textbox'), {
            target: { value: '- First bullet\n- Second bullet\n- Third bullet' },
        });
        fireEvent.click(screen.getByRole('button', { name: 'Send' }));

        await waitFor(() => expect(onAction).toHaveBeenCalledTimes(1));
        expect(onAction).toHaveBeenCalledWith(
            expect.objectContaining({
                action: 'edit',
                anchor: expect.objectContaining({
                    block_type: 'list',
                    exact_text: '- First bullet\n- Second bullet',
                }),
                user_change: {
                    before: '- First bullet\n- Second bullet',
                    after: '- First bullet\n- Second bullet\n- Third bullet',
                },
            }),
        );
    });

    it('uses the rich component editor for a selected block', async () => {
        // delay:null types synchronously so ProseMirror doesn't drop characters between renders.
        const user = userEvent.setup({ delay: null });
        const onAction = vi.fn();
        render(
            <I18nProvider lng="en">
                <CollaborativeMarkdownRenderer
                    resource={{ kind: 'store_document', document_id: 'document-1' }}
                    onAction={onAction}
                >
                    {'Original paragraph.'}
                </CollaborativeMarkdownRenderer>
            </I18nProvider>,
        );

        const block = hoverBlockForText('Original paragraph.');
        fireEvent.click(within(block).getByRole('button', { name: 'Edit selection' }));
        const editor = await screen.findByRole('textbox');
        // Wait for the draft to hydrate, then select the whole paragraph and paste the replacement
        // in one operation — char-by-char typing races ProseMirror in jsdom and drops chars.
        await waitFor(() => expect(editor.textContent ?? '').toContain('Original paragraph.'));
        await user.tripleClick(editor);
        await user.paste('Revised paragraph.');
        fireEvent.click(screen.getByRole('button', { name: 'Send' }));

        await waitFor(() => expect(onAction).toHaveBeenCalledTimes(1));
        expect(onAction).toHaveBeenCalledWith(
            expect.objectContaining({
                action: 'edit',
                user_change: {
                    before: 'Original paragraph.',
                    after: expect.stringContaining('Revised paragraph.'),
                },
            }),
        );
    });

    it('inserts a new component after a selected block as an already-applicable edit', async () => {
        const user = userEvent.setup({ delay: null });
        const onAction = vi.fn();
        render(
            <I18nProvider lng="en">
                <CollaborativeMarkdownRenderer
                    resource={{ kind: 'agent_artifact', run_id: 'run-1', path: 'draft.md' }}
                    onAction={onAction}
                >
                    {'Original paragraph.'}
                </CollaborativeMarkdownRenderer>
            </I18nProvider>,
        );

        const block = hoverBlockForText('Original paragraph.');
        await user.click(within(block).getByRole('button', { name: 'Insert component after this block' }));
        // Leaving the block while the portaled dropdown menu is open must keep the menu mounted.
        fireEvent.mouseLeave(block);
        await user.click(await screen.findByRole('menuitem', { name: 'Paragraph' }));

        // The lazy editor first renders a textarea with the same template text. Wait for
        // the actual rich-text editor before selecting and pasting into its content.
        const editor = await waitFor(() => {
            const textbox = screen.getByRole('textbox');
            expect(textbox.getAttribute('contenteditable')).toBe('true');
            expect(textbox.textContent).toBe('Paragraph');
            return textbox;
        });
        await user.click(editor);
        await user.keyboard('{Control>}a{/Control}');
        // Paste in one operation — char-by-char typing races ProseMirror in jsdom and drops chars.
        await user.paste('Inserted paragraph.');
        await waitFor(() => expect(editor.textContent).toBe('Inserted paragraph.'));
        fireEvent.click(screen.getByRole('button', { name: 'Send' }));

        await waitFor(() => expect(onAction).toHaveBeenCalledTimes(1));
        expect(onAction).toHaveBeenCalledWith(
            expect.objectContaining({
                action: 'edit',
                user_change: {
                    before: 'Original paragraph.',
                    after: 'Original paragraph.\n\nInserted paragraph.',
                },
            }),
        );
    });

    it('applies an anchored edit to the markdown source', () => {
        const markdown = '# Title\n\n- First bullet\n- Second bullet\n\nTail paragraph.';
        const start = markdown.indexOf('- First');
        const end = markdown.indexOf('\n\nTail');
        const action: MarkdownEditingAction = {
            operation_id: 'operation-1',
            resource: { kind: 'store_document', document_id: 'document-1' },
            action: 'edit',
            anchor: {
                block_id: `list:${start}:${end}`,
                block_type: 'list',
                source_range: { start, end },
                exact_text: markdown.slice(start, end),
            },
            user_change: {
                before: markdown.slice(start, end),
                after: '- First bullet\n- Second bullet\n- Third bullet',
            },
        };

        expect(applyMarkdownEditingChange(markdown, action)).toBe(
            '# Title\n\n- First bullet\n- Second bullet\n- Third bullet\n\nTail paragraph.',
        );
    });

    it('recovers a shifted anchor through its prefix context and rejects ambiguity', () => {
        const shifted: MarkdownEditingAction = {
            operation_id: 'operation-2',
            resource: { kind: 'store_document', document_id: 'document-1' },
            action: 'edit',
            anchor: {
                block_id: 'paragraph:0:0',
                block_type: 'paragraph',
                source_range: { start: 0, end: 6 },
                exact_text: 'Target',
                prefix: 'Intro.\n\n',
            },
            user_change: { before: 'Target', after: 'Changed' },
        };

        // The range no longer matches, but the prefix disambiguates the occurrence.
        expect(applyMarkdownEditingChange('Header.\n\nIntro.\n\nTarget', shifted)).toBe('Header.\n\nIntro.\n\nChanged');
        // Range mismatch, two occurrences, and no usable prefix: refuse to guess.
        expect(
            applyMarkdownEditingChange('Intro.\n\nTarget\n\nTarget', {
                ...shifted,
                anchor: { ...shifted.anchor, prefix: undefined },
            }),
        ).toBeUndefined();
    });

    it('keeps idle DOM bounded and mounts block actions on hover', () => {
        const doc = Array.from({ length: 50 }, (_, i) => `Idle paragraph ${i}.`).join('\n\n');
        const { container } = render(
            <I18nProvider lng="en">
                <CollaborativeMarkdownRenderer
                    resource={{ kind: 'store_document', document_id: 'document-idle' }}
                    onAction={vi.fn()}
                >
                    {doc}
                </CollaborativeMarkdownRenderer>
            </I18nProvider>,
        );

        // Idle blocks do not eagerly mount per-block toolbars, tooltips, or dropdowns: only a named tab stop.
        expect(screen.getAllByRole('button')).toHaveLength(50);
        expect(screen.getAllByRole('button', { name: 'Block actions' })).toHaveLength(50);
        // 1 md-content root + 50 block wrappers + 50 paragraphs + 50 tab stops = 151 DOM elements.
        expect(container.querySelectorAll('*').length).toBeLessThanOrEqual(160);

        const firstBlock = hoverBlockForText('Idle paragraph 0.');
        for (const name of ['Comment on selection', 'Edit selection', 'Insert component after this block']) {
            expect(within(firstBlock).getByRole('button', { name })).toBeDefined();
        }
        expect(within(firstBlock).queryByRole('button', { name: 'Block actions' })).toBeNull();

        fireEvent.mouseLeave(firstBlock);
        expect(screen.getAllByRole('button')).toHaveLength(50);
    });

    it('gives every tab stop an accessible name and walks the block actions in both directions', async () => {
        const user = userEvent.setup();
        renderBlocks('First paragraph.\n\nSecond paragraph.');
        const names = ['Comment on selection', 'Edit selection', 'Insert component after this block'];
        const focusedAction = () => {
            const focused = document.activeElement as HTMLElement;
            const block = focused.closest('[data-collaborative-block]');
            return `${block?.querySelector('p')?.textContent} ${focused.getAttribute('aria-label')}`;
        };
        const expected = ['First paragraph.', 'Second paragraph.'].flatMap((text) =>
            names.map((name) => `${text} ${name}`),
        );

        const forwards: string[] = [];
        for (let i = 0; i < expected.length; i++) {
            await user.tab();
            forwards.push(focusedAction());
        }
        expect(forwards).toEqual(expected);
        // Focus is past the first block, so its toolbar is unmounted again.
        await waitFor(() => expect(screen.getAllByRole('button', { name: 'Comment on selection' })).toHaveLength(1));

        const backwards = [focusedAction()];
        for (let i = 1; i < expected.length; i++) {
            await user.tab({ shift: true });
            backwards.push(focusedAction());
        }
        expect(backwards).toEqual([...expected].reverse());

        await user.tab({ shift: true });
        expect(document.activeElement).toBe(document.body);
    });

    it('does not make the block itself focusable, so clicking its text does not pin the toolbar', async () => {
        const user = userEvent.setup();
        renderBlocks('First paragraph.\n\nSecond paragraph.');
        const block = blockForText('First paragraph.');
        expect(block.hasAttribute('tabindex')).toBe(false);

        await user.click(screen.getByText('First paragraph.'));
        expect(document.activeElement).toBe(document.body);
        await user.hover(screen.getByText('Second paragraph.'));
        expect(within(block).queryByRole('button', { name: 'Comment on selection' })).toBeNull();
    });

    it('leaves the visibility of the toolbar to the browser hover and focus state', async () => {
        const user = userEvent.setup();
        renderBlocks('First paragraph.');
        const block = hoverBlockForText('First paragraph.');
        const toolbar = () =>
            within(block).getByRole('button', { name: 'Comment on selection' }).parentElement as HTMLElement;
        const isHiddenWhenIdle = () =>
            toolbar().classList.contains('opacity-0') && toolbar().classList.contains('pointer-events-none');
        expect(isHiddenWhenIdle()).toBe(true);

        // Selected: always visible.
        await user.click(within(block).getByRole('button', { name: 'Comment on selection' }));
        expect(isHiddenWhenIdle()).toBe(false);

        // Cancel removes the button under the pointer. No leave or blur event follows, and nothing keeps it visible.
        await user.click(screen.getByRole('button', { name: /cancel/i }));
        expect(isHiddenWhenIdle()).toBe(true);
    });

    it('returns focus to the insert button when its menu closes', async () => {
        const user = userEvent.setup();
        renderBlocks('First paragraph.');
        await user.tab();
        await user.tab();
        await user.tab();
        const insert = screen.getByRole('button', { name: 'Insert component after this block' });
        expect(document.activeElement).toBe(insert);
        await user.keyboard('{Enter}');
        expect(await screen.findByRole('menuitem', { name: 'Paragraph' })).toBeDefined();
        await user.keyboard('{Escape}');
        await waitFor(() => expect(document.activeElement).toBe(insert));
    });

    it('isolates activeEditing updates so clicking Edit on 1 of 200 blocks does not re-render untouched blocks', () => {
        const doc = Array.from({ length: 200 }, (_, i) => `Paragraph number ${i}.`).join('\n\n');
        const renderCounts = new Map<string, number>();

        function TrackedParagraph({ children, ...rest }: HTMLAttributes<HTMLParagraphElement>) {
            const key = String(children);
            renderCounts.set(key, (renderCounts.get(key) ?? 0) + 1);
            return <p {...rest}>{children}</p>;
        }

        const components = { p: TrackedParagraph };

        render(
            <I18nProvider lng="en">
                <CollaborativeMarkdownRenderer
                    resource={{ kind: 'store_document', document_id: 'document-200' }}
                    components={components}
                    onAction={vi.fn()}
                >
                    {doc}
                </CollaborativeMarkdownRenderer>
            </I18nProvider>,
        );

        expect(renderCounts.size).toBe(200);
        const beforeCounts = new Map(renderCounts);

        const targetBlock = hoverBlockForText('Paragraph number 42.');
        fireEvent.click(within(targetBlock).getByRole('button', { name: 'Edit selection' }));

        // None of the other 199 paragraphs should have re-rendered when block 42 entered edit mode.
        let rerenderedUntouched = 0;
        for (let i = 0; i < 200; i++) {
            if (i === 42) continue;
            const key = `Paragraph number ${i}.`;
            if ((renderCounts.get(key) ?? 0) !== (beforeCounts.get(key) ?? 0)) {
                rerenderedUntouched++;
            }
        }
        expect(rerenderedUntouched).toBe(0);
    });
});
