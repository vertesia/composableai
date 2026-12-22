import { describe, expect, it } from 'vitest';
import { isSandboxedWidget, parseSkillWidgets, skillWidgetSources } from './skillWidgetSources';

const gateway = 'https://app-gateway-dev-main.api.dev2.vertesia.io';
const appMount = `${gateway}/tenants/429844_42991f/apps/charts`;
const packageSource = { type: 'package', url: `${appMount}/api/package?scope=widgets`, authenticated: true };

describe('skillWidgetSources', () => {
    it('reads gateway app widgets from the package descriptor under the app mount, authenticated', () => {
        const sources = skillWidgetSources(
            [{ endpoint: '{{gateway}}/tenants/429844_42991f/apps/charts', capabilities: ['tools'] }],
            { gateway },
        );
        expect(sources).toEqual([packageSource]);
    });

    it('reads no widgets from the host of an A2A agent card', () => {
        const sources = skillWidgetSources([
            {
                tool_collections: [
                    {
                        type: 'a2a',
                        id: 'reviewer',
                        namespace: 'reviewer',
                        url: 'https://agent.example.test/api/a2a/.well-known/agent-card.json',
                    },
                ],
            },
        ]);
        expect(sources).toEqual([]);
    });

    it('never authenticates a gateway-shaped endpoint on another origin', () => {
        const sources = skillWidgetSources(
            [{ endpoint: 'https://elsewhere.example.test/tenants/t/apps/a', capabilities: ['tools'] }],
            { gateway },
        );
        expect(sources).toEqual([
            {
                type: 'package',
                url: 'https://elsewhere.example.test/tenants/t/apps/a/api/package?scope=widgets',
                authenticated: false,
            },
        ]);
    });

    it('keeps /api/widgets next to the package endpoint of other tool servers', () => {
        expect(
            skillWidgetSources([
                { endpoint: 'https://tools.example.test/api/package', capabilities: ['tools'] },
                { endpoint: 'https://host.example.test/team/api/package', capabilities: ['tools'] },
            ]),
        ).toEqual([
            { type: 'widgets', url: 'https://tools.example.test/api/widgets' },
            { type: 'widgets', url: 'https://host.example.test/team/api/widgets' },
        ]);
    });

    it('derives sources from tool collection URLs and de-duplicates them', () => {
        expect(
            skillWidgetSources(
                [
                    {
                        endpoint: 'https://tools.example.test/api/package',
                        capabilities: ['tools'],
                        tool_collections: [{ type: 'vertesia_sdk', url: 'https://tools.example.test/api/tools/main' }],
                    },
                    {
                        endpoint: '{{gateway}}/tenants/429844_42991f/apps/charts',
                        capabilities: ['tools'],
                        tool_collections: [
                            {
                                type: 'vertesia_sdk',
                                url: '{{gateway}}/tenants/429844_42991f/apps/charts/api/tools/main',
                            },
                        ],
                    },
                ],
                { gateway },
            ),
        ).toEqual([{ type: 'widgets', url: 'https://tools.example.test/api/widgets' }, packageSource]);
    });

    it('skips apps without the tools capability and endpoints it cannot resolve', () => {
        expect(
            skillWidgetSources([
                { endpoint: 'https://ui-only.example.test/api/package', capabilities: ['ui'] },
                { endpoint: '{{gateway}}/tenants/t/apps/a', capabilities: ['tools'] },
            ]),
        ).toEqual([]);
    });
});

describe('parseSkillWidgets', () => {
    it('resolves root-relative package widget URLs against the gateway origin', () => {
        const widgets = parseSkillWidgets(
            { widgets: { 'bar-chart': { url: '/tenants/429844_42991f/apps/charts/widgets/bar-chart.js' } } },
            `${appMount}/api/package?scope=widgets`,
        );
        expect(widgets).toEqual({ 'bar-chart': { url: `${appMount}/widgets/bar-chart.js` } });
    });

    it('keeps absolute widget URLs and ignores malformed entries', () => {
        const widgets = parseSkillWidgets(
            {
                widgets: {
                    map: { url: 'https://tools.example.test/widgets/map.js' },
                    broken: {},
                },
            },
            'https://tools.example.test/api/widgets',
        );
        expect(widgets).toEqual({ map: { url: 'https://tools.example.test/widgets/map.js' } });
        expect(parseSkillWidgets({}, 'https://tools.example.test/api/widgets')).toEqual({});
    });

    it('reads the isolation a widget asks for and ignores unknown values', () => {
        const widgets = parseSkillWidgets(
            {
                widgets: {
                    boxed: { url: '/widgets/boxed.js', isolation: 'sandbox' },
                    inline: { url: '/widgets/inline.js', isolation: 'module' },
                    odd: { url: '/widgets/odd.js', isolation: 'iframe' },
                },
            },
            'https://tools.example.test/api/widgets',
        );
        expect(widgets).toEqual({
            boxed: { url: 'https://tools.example.test/widgets/boxed.js', isolation: 'sandbox' },
            inline: { url: 'https://tools.example.test/widgets/inline.js', isolation: 'module' },
            odd: { url: 'https://tools.example.test/widgets/odd.js' },
        });
    });
});

describe('isSandboxedWidget', () => {
    const url = 'https://tools.example.test/widgets/w.js';

    it('keeps a widget that names no isolation in the page under the default policy', () => {
        expect(isSandboxedWidget({ url })).toBe(false);
        expect(isSandboxedWidget({ url, isolation: 'module' }, 'descriptor')).toBe(false);
    });

    it('sandboxes a widget that opts in', () => {
        expect(isSandboxedWidget({ url, isolation: 'sandbox' })).toBe(true);
    });

    it('sandboxes every widget when the host forces it, whatever the descriptor says', () => {
        expect(isSandboxedWidget({ url }, 'sandbox')).toBe(true);
        expect(isSandboxedWidget({ url, isolation: 'module' }, 'sandbox')).toBe(true);
    });
});
