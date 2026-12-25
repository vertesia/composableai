// @vitest-environment jsdom
import { act, cleanup, render, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const captured: { components?: Record<string, (props: { code: string }) => ReactNode> } = {};
const installedApps = vi.hoisted(() => ({ fail: false }));

// One client for every render, as in a session: a new one would restart the discovery on each render.
const session = vi.hoisted(() => ({ client: {} }));

vi.mock('@vertesia/ui/session', () => ({ useUserSession: () => session }));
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
import { SkillWidgetIsolationProvider } from './skillWidgetIsolation';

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

    describe('under an application policy', () => {
        function stubMapWidget() {
            const fetchWidgets = vi.fn(async () =>
                Response.json({ widgets: { map: { url: 'https://tools.example.test/w/map.js' } } }),
            );
            vi.stubGlobal('fetch', fetchWidgets);
            return fetchWidgets;
        }

        it('sandboxes the widgets of a chat that sets no policy, or asks for descriptor', async () => {
            stubMapWidget();
            for (const chatPolicy of [undefined, 'descriptor'] as const) {
                captured.components = undefined;
                render(
                    <SkillWidgetIsolationProvider value="sandbox">
                        <SkillWidgetProvider widgetIsolation={chatPolicy}>x</SkillWidgetProvider>
                    </SkillWidgetIsolationProvider>,
                );
                await waitFor(() => expect(captured.components?.map).toBeDefined());
                expect(renderWidget('map').queryByTestId('sandboxed')).not.toBeNull();
                cleanup();
            }
        });

        it('lets a chat ask for the sandbox when the application does not require it', async () => {
            stubMapWidget();
            render(
                <SkillWidgetIsolationProvider value="descriptor">
                    <SkillWidgetProvider widgetIsolation="sandbox">x</SkillWidgetProvider>
                </SkillWidgetIsolationProvider>,
            );
            await waitFor(() => expect(captured.components?.map).toBeDefined());
            expect(renderWidget('map').queryByTestId('sandboxed')).not.toBeNull();
        });

        it('renders no remote widget until the policy is known, and keeps the built-in renderers', async () => {
            const fetchWidgets = stubMapWidget();
            const chat = (value: 'pending' | 'descriptor') => (
                <SkillWidgetIsolationProvider value={value}>
                    <SkillWidgetProvider>x</SkillWidgetProvider>
                </SkillWidgetIsolationProvider>
            );
            const { rerender } = render(chat('pending'));
            await waitFor(() => expect(fetchWidgets).toHaveBeenCalled());
            // Let the discovery finish: its widgets must still not be registered.
            await act(async () => {
                await new Promise((resolve) => setTimeout(resolve, 0));
            });
            expect(captured.components?.map).toBeUndefined();
            expect(captured.components?.chart).toBeDefined();

            // Registered at once when the policy arrives, so the discovery had finished above.
            rerender(chat('descriptor'));
            expect(captured.components?.map).toBeDefined();
        });
    });
});
