// @vitest-environment jsdom
import { cleanup, render, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const captured: { components?: Record<string, (props: { code: string }) => ReactNode> } = {};

vi.mock('@vertesia/ui/session', () => ({ useUserSession: () => ({ client: {} }) }));
vi.mock('@vertesia/ui/env', () => ({ Env: { endpoints: { gateway: undefined }, logger: { warn: vi.fn() } } }));
vi.mock('@vertesia/fusion-ux', () => ({ FusionFragmentHandler: () => null }));
vi.mock('./ProposalCodeBlockHandler', () => ({ ProposalCodeBlockHandler: () => null }));
vi.mock('./VegaLiteChart', () => ({ VegaLiteChart: () => null }));
vi.mock('./SandboxedWidgetFrame', () => ({ SandboxedWidgetFrame: () => <div data-testid="sandboxed" /> }));
vi.mock('@vertesia/ui/widgets', () => ({
    CodeBlockRendererProvider: ({
        components,
        children,
    }: {
        components: Record<string, (props: { code: string }) => ReactNode>;
        children: ReactNode;
    }) => {
        captured.components = components;
        return <>{children}</>;
    },
}));
vi.mock('./sharedReads', () => ({
    getInstalledToolAppsShared: async () => [
        { manifest: { name: 'maps', endpoint: 'https://tools.example.test/api' } },
    ],
}));
vi.mock('./skillWidgetSources', async (importOriginal) => ({
    ...(await importOriginal<typeof import('./skillWidgetSources')>()),
    skillWidgetSources: () => [{ type: 'widgets', url: 'https://tools.example.test/api/widgets' }],
}));

import { SkillWidgetProvider } from './SkillWidgetProvider';

function renderWidget(name: string) {
    const Widget = captured.components?.[name];
    if (!Widget) throw new Error(`No renderer for ${name}`);
    return render(<Widget code="{}" />);
}

describe('SkillWidgetProvider', () => {
    afterEach(() => {
        cleanup();
        vi.unstubAllGlobals();
        captured.components = undefined;
    });

    it('renders remote widgets under the current isolation policy, not the one they were fetched under', async () => {
        vi.stubGlobal(
            'fetch',
            vi.fn(async () => Response.json({ widgets: { map: { url: 'https://tools.example.test/w/map.js' } } })),
        );
        const { rerender } = render(<SkillWidgetProvider widgetIsolation="descriptor">x</SkillWidgetProvider>);
        await waitFor(() => expect(captured.components?.map).toBeDefined());
        expect(renderWidget('map').queryByTestId('sandboxed')).toBeNull();

        rerender(<SkillWidgetProvider widgetIsolation="sandbox">x</SkillWidgetProvider>);
        expect(renderWidget('map').queryByTestId('sandboxed')).not.toBeNull();
    });
});
