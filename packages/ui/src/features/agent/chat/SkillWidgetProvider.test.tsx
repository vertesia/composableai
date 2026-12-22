// @vitest-environment jsdom
import { cleanup, render, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const captured: { components?: Record<string, (props: { code: string }) => ReactNode> } = {};
const installedApps = vi.hoisted(() => ({ fail: false }));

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
    getInstalledToolAppsShared: async () => {
        if (installedApps.fail) throw new Error('installed apps unavailable');
        return [{ manifest: { name: 'maps', endpoint: 'https://tools.example.test/api' } }];
    },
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
        installedApps.fail = false;
        vi.restoreAllMocks();
    });

    it('keeps the built-in renderers when widget discovery fails', async () => {
        installedApps.fail = true;
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
        render(<SkillWidgetProvider>x</SkillWidgetProvider>);
        await waitFor(() => expect(warn).toHaveBeenCalledWith('Failed to discover skill widgets', expect.any(Error)));
        expect(captured.components).toBeDefined();
        expect(captured.components?.map).toBeUndefined();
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
