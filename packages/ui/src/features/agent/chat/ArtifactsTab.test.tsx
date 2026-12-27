/** @vitest-environment jsdom */

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../../../i18n/index.js';
import { ArtifactsTab } from './ArtifactsTab.js';

const { artifactTree } = vi.hoisted(() => ({
    artifactTree: {
        nodes: [] as { name: string; path: string; isDirectory: boolean; children: [] }[],
        versions: {} as Record<string, string>,
    },
}));

vi.mock('@vertesia/ui/session', () => ({
    useUserSession: () => ({ client: {} }),
}));

vi.mock('@vertesia/ui/widgets', () => ({
    ArtifactEditingSurface: ({ viewMode }: { viewMode?: 'components' | 'document' }) => (
        <div data-testid="artifact-editing-surface" data-view-mode={viewMode} />
    ),
}));

vi.mock('../../document-viewer/UniversalDocumentViewer.js', () => ({
    UniversalDocumentViewer: ({ source }: { source: { fileName: string; version?: string } }) => (
        <div data-testid="preview" data-file={source.fileName} data-version={source.version} />
    ),
}));

vi.mock('./hooks/useArtifacts.js', () => ({
    useArtifacts: () => ({
        tree: artifactTree.nodes,
        totalCount: 1,
        systemHiddenCount: 0,
        versions: artifactTree.versions,
        flatFiles: [{ path: 'drafts/brief.md' }, ...artifactTree.nodes],
        isLoading: false,
        error: undefined,
        refresh: vi.fn(),
    }),
}));

afterEach(() => {
    cleanup();
    artifactTree.nodes = [];
    artifactTree.versions = {};
});

function renderArtifactEditor(props?: Partial<ComponentProps<typeof ArtifactsTab>>) {
    return render(
        <I18nProvider lng="en">
            <ArtifactsTab runId="run-1" selectedPath="drafts/brief.md" onSendMessage={vi.fn()} {...props} />
        </I18nProvider>,
    );
}

describe('ArtifactsTab', () => {
    it('opens editable artifacts in block mode by default', () => {
        renderArtifactEditor();

        expect(screen.getByTestId('artifact-editing-surface').getAttribute('data-view-mode')).toBe('components');
        expect(screen.getByRole('button', { name: 'Block mode' }).getAttribute('aria-pressed')).toBe('true');
    });

    it('allows switching from block mode to the full editor', () => {
        renderArtifactEditor();

        fireEvent.click(screen.getByRole('button', { name: 'Edit mode' }));

        expect(screen.getByTestId('artifact-editing-surface').getAttribute('data-view-mode')).toBe('document');
        expect(screen.getByRole('button', { name: 'Edit mode' }).getAttribute('aria-pressed')).toBe('true');
    });

    it('loads an open preview again only when the listing shows its file rewritten', async () => {
        artifactTree.nodes = [{ name: 'report.pdf', path: 'out/report.pdf', isDirectory: false, children: [] }];
        let listings = 0;
        // A new listing re-renders the tab, as the hook's state does.
        const view = (versions: Record<string, string>) => {
            artifactTree.versions = versions;
            return (
                <I18nProvider lng="en">
                    <ArtifactsTab runId="run-1" refreshKey={++listings} />
                </I18nProvider>
            );
        };
        const { rerender } = render(view({ 'out/report.pdf': 'g1' }));
        fireEvent.click(screen.getByText('report.pdf'));
        expect((await screen.findByTestId('preview')).getAttribute('data-version')).toBe('g1');

        rerender(view({ 'out/report.pdf': 'g1', 'out/notes.md': 'g7' }));
        expect(screen.getByTestId('preview').getAttribute('data-version')).toBe('g1');

        rerender(view({ 'out/report.pdf': 'g2', 'out/notes.md': 'g7' }));
        expect(screen.getByTestId('preview').getAttribute('data-version')).toBe('g2');
    });

    it.each(['tsx', 'jsx'])('loads a %s preview again when its render is written', async (extension) => {
        artifactTree.nodes = [
            { name: `card.${extension}`, path: `ui/card.${extension}`, isDirectory: false, children: [] },
        ];
        let listings = 0;
        // A new listing re-renders the tab, as the hook's state does.
        const view = (versions: Record<string, string>) => {
            artifactTree.versions = versions;
            return (
                <I18nProvider lng="en">
                    <ArtifactsTab runId="run-1" refreshKey={++listings} />
                </I18nProvider>
            );
        };
        const { rerender } = render(view({ [`ui/card.${extension}`]: 's1' }));
        fireEvent.click(screen.getByText(`card.${extension}`));
        const before = (await screen.findByTestId('preview')).getAttribute('data-version');

        rerender(view({ [`ui/card.${extension}`]: 's1', 'ui/card.render.json': 'm1', 'ui/card.png': 'p1' }));
        expect(screen.getByTestId('preview').getAttribute('data-version')).not.toBe(before);
    });
});
