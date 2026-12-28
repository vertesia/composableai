import { describe, expect, it } from 'vitest';
import { breadcrumbTrail, chainEntryLabel, readHistoryChain } from './breadcrumbTrail.js';

const declared = [{ label: 'Objects', href: '/objects' }, { label: '~6caf468' }];

describe('breadcrumbTrail', () => {
    it('shows the hierarchy the page declares on a direct link (no chain)', () => {
        expect(breadcrumbTrail(undefined, declared)).toEqual(declared);
        expect(breadcrumbTrail([], declared)).toEqual(declared);
    });

    it('shows the pages passed through, then the current page only', () => {
        const trail = breadcrumbTrail(
            [
                { title: 'Collections', href: '/store/collections' },
                { title: 'Collection: Reports', href: '/store/collections/abc/objects' },
            ],
            declared,
        );
        expect(trail).toEqual([
            { label: 'Collections', href: '/store/collections', stepsBack: 2 },
            { label: 'Collection: Reports', href: '/store/collections/abc/objects', stepsBack: 1 },
            { label: '~6caf468' },
        ]);
    });
});

describe('chainEntryLabel', () => {
    it("names a page by its title, else by its path's last segment", () => {
        expect(chainEntryLabel({ title: ' Object: Report ', href: '/store/objects/1' })).toBe('Object: Report');
        expect(chainEntryLabel({ href: '/store/agent-runs?p=1#x' })).toBe('Agent Runs');
        expect(chainEntryLabel({ href: '/' })).toBe('Page');
    });
});

describe('readHistoryChain', () => {
    it('reads the chain the router keeps, and nothing from any other state', () => {
        expect(readHistoryChain(null)).toBeUndefined();
        expect(readHistoryChain({ from: 'x' })).toBeUndefined();
        expect(readHistoryChain({ historyChain: [{ href: '/a', title: 'A' }, { title: 'no href' }, null] })).toEqual([
            { href: '/a', title: 'A' },
        ]);
    });
});
