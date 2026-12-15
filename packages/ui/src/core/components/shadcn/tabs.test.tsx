import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SidePanel } from '../SidePanel';
import { Modal } from './modal/dialog';
import { type Tab, Tabs, TabsBar, TabsList, TabsPanel, TabsTrigger } from './tabs';
import { TabsWithoutLinks } from './tabsLinkScope';

const TABS = [
    { name: 'first', label: 'First', href: '#first', content: <div>First panel</div> },
    { name: 'second', label: 'Second', href: '#second', content: <div>Second panel</div> },
];

/** The same tabs without the legacy `href`, so `Tabs` derives their URL. */
const PLAIN_TABS: Tab[] = TABS.map(({ href: _href, ...tab }) => tab);

function renderTabs(canChangeTab?: (nextTab: string, currentTab?: string) => boolean) {
    return render(
        <Tabs tabs={TABS} defaultValue="first" canChangeTab={canChangeTab}>
            <TabsBar />
            <TabsPanel />
        </Tabs>,
    );
}

describe('Tabs canChangeTab', () => {
    beforeEach(() => {
        window.history.replaceState(null, '', '/');
    });

    it('cancels the switch and leaves the hash alone when the guard returns false', () => {
        const canChangeTab = vi.fn().mockReturnValue(false);
        renderTabs(canChangeTab);

        fireEvent.click(screen.getByRole('tab', { name: 'Second' }));

        expect(canChangeTab).toHaveBeenCalledWith('second', 'first');
        expect(screen.getByText('First panel')).toBeDefined();
        expect(screen.queryByText('Second panel')).toBeNull();
        expect(window.location.hash).toBe('');
    });

    it('allows the switch when the guard returns true', () => {
        const canChangeTab = vi.fn().mockReturnValue(true);
        renderTabs(canChangeTab);

        fireEvent.click(screen.getByRole('tab', { name: 'Second' }));

        expect(screen.getByText('Second panel')).toBeDefined();
        expect(window.location.hash).toBe('#second');
    });

    it('does not consult the guard when the active tab is clicked again', () => {
        const canChangeTab = vi.fn().mockReturnValue(false);
        renderTabs(canChangeTab);

        fireEvent.click(screen.getByRole('tab', { name: 'First' }));

        expect(canChangeTab).not.toHaveBeenCalled();
        expect(screen.getByText('First panel')).toBeDefined();
    });

    it('still switches from a hash change so a cancelled switch can be resumed', () => {
        const canChangeTab = vi.fn().mockReturnValue(false);
        renderTabs(canChangeTab);

        window.location.hash = 'second';
        fireEvent(window, new HashChangeEvent('hashchange'));

        expect(screen.getByText('Second panel')).toBeDefined();
    });
});

describe('vertical Tabs', () => {
    it('exposes vertical orientation and supports arrow-down keyboard navigation', async () => {
        window.history.replaceState(null, '', '/');
        render(
            <Tabs tabs={TABS} defaultValue="first" orientation="vertical" updateHash={false}>
                <TabsBar />
                <TabsPanel />
            </Tabs>,
        );
        expect(screen.getByRole('tablist').getAttribute('aria-orientation')).toBe('vertical');
        expect(screen.getByRole('tablist').className).toContain('flex-col');
        const first = screen.getByRole('tab', { name: 'First' });
        const second = screen.getByRole('tab', { name: 'Second' });
        first.focus();
        fireEvent.keyDown(first, { key: 'ArrowDown' });
        await waitFor(() => expect(document.activeElement).toBe(second));
        expect(screen.getByText('Second panel')).toBeDefined();
    });
});

describe('Tabs links', () => {
    beforeEach(() => {
        window.history.replaceState(null, '', '/page?p=1');
    });

    it('renders hash tabs as links to their URL', () => {
        render(
            <Tabs tabs={PLAIN_TABS} defaultValue="first">
                <TabsBar />
                <TabsPanel />
            </Tabs>,
        );

        const second = screen.getByRole('tab', { name: 'Second' });
        expect(second.tagName).toBe('A');
        expect(second.getAttribute('href')).toBe('/page?p=1#second');
    });

    it('keeps the query string current when the pointer reaches the link', () => {
        render(
            <Tabs tabs={PLAIN_TABS} defaultValue="first">
                <TabsBar />
                <TabsPanel />
            </Tabs>,
        );

        window.history.replaceState(null, '', '/page?p=2');
        const second = screen.getByRole('tab', { name: 'Second' });
        fireEvent.pointerEnter(second);

        expect(second.getAttribute('href')).toBe('/page?p=2#second');
    });

    it('switches in place on a plain click and on Space', () => {
        renderTabs();

        fireEvent.click(screen.getByRole('tab', { name: 'Second' }));
        expect(screen.getByText('Second panel')).toBeDefined();

        const first = screen.getByRole('tab', { name: 'First' });
        const space = fireEvent.keyDown(first, { key: ' ' });
        expect(space).toBe(false); // the page does not scroll
        expect(screen.getByText('First panel')).toBeDefined();
        expect(window.location.hash).toBe('#first');
    });

    it('does not switch this page on a modified click', () => {
        renderTabs();
        const second = screen.getByRole('tab', { name: 'Second' });
        // jsdom logs that it cannot follow the link, which the browser would open in a new tab.
        fireEvent.mouseDown(second, { metaKey: true });
        expect(fireEvent.click(second, { metaKey: true })).toBe(true);

        expect(screen.getByText('First panel')).toBeDefined();
        expect(window.location.hash).toBe('');
    });

    it('keeps tabs the page controls, or keeps out of the URL, as buttons', () => {
        render(
            <>
                <Tabs tabs={PLAIN_TABS} current="first">
                    <TabsBar />
                </Tabs>
                <Tabs
                    tabs={PLAIN_TABS.map((tab) => ({ ...tab, name: `x${tab.name}`, label: `X ${tab.label}` }))}
                    updateHash={false}
                >
                    <TabsBar />
                </Tabs>
            </>,
        );

        expect(screen.getByRole('tab', { name: 'Second' }).tagName).toBe('BUTTON');
        expect(screen.getByRole('tab', { name: 'X Second' }).tagName).toBe('BUTTON');
    });
});

describe('Tabs links: history, modifiers and declared hrefs', () => {
    beforeEach(() => {
        window.history.replaceState(null, '', '/page?p=1');
    });

    it('adds one history entry per click', () => {
        render(
            <Tabs tabs={PLAIN_TABS} defaultValue="first">
                <TabsBar />
                <TabsPanel />
            </Tabs>,
        );
        const length = window.history.length;
        const second = screen.getByRole('tab', { name: 'Second' });

        fireEvent.mouseDown(second);
        fireEvent.click(second);

        expect(window.history.length).toBe(length + 1);
        expect(window.location.hash).toBe('#second');
    });

    it('adds one history entry per click with a legacy href too', () => {
        renderTabs();
        const length = window.history.length;
        const second = screen.getByRole('tab', { name: 'Second' });

        fireEvent.mouseDown(second);
        fireEvent.click(second);

        expect(window.history.length).toBe(length + 1);
    });

    it('switches in place on Alt-click instead of letting the browser download the link', () => {
        renderTabs();
        const second = screen.getByRole('tab', { name: 'Second' });

        fireEvent.mouseDown(second, { altKey: true });
        // `false`: the default action, following or downloading the link, was prevented.
        expect(fireEvent.click(second, { altKey: true })).toBe(false);
        expect(screen.getByText('Second panel')).toBeDefined();
    });

    it('links the declared href of a tab the page controls, without pushing it', () => {
        render(
            <Tabs tabs={TABS} current="first" onTabChange={() => undefined}>
                <TabsBar />
            </Tabs>,
        );
        const length = window.history.length;
        const second = screen.getByRole('tab', { name: 'Second' });

        expect(second.getAttribute('href')).toBe('/page?p=1#second');
        fireEvent.click(second);
        expect(window.history.length).toBe(length);
    });

    describe('under a <base href> mount', () => {
        let base: HTMLBaseElement;
        beforeEach(() => {
            base = document.createElement('base');
            base.href = '/app/';
            document.head.appendChild(base);
        });
        afterEach(() => base.remove());

        it('resolves a bare #tab href against the page, not the mount', () => {
            renderTabs();
            const second = screen.getByRole('tab', { name: 'Second' });

            expect(second.getAttribute('href')).toBe('/page?p=1#second');
            fireEvent.click(second);
            expect(window.location.pathname + window.location.search + window.location.hash).toBe('/page?p=1#second');
        });

        it('pushes the resolved URL from a TabsTrigger with an href and no onClick', () => {
            render(
                <Tabs tabs={PLAIN_TABS} defaultValue="first" updateHash={false}>
                    <TabsList>
                        <TabsTrigger value="first">First</TabsTrigger>
                        <TabsTrigger value="second" href="#second">
                            Second
                        </TabsTrigger>
                    </TabsList>
                </Tabs>,
            );

            fireEvent.click(screen.getByRole('tab', { name: 'Second' }));
            expect(window.location.pathname + window.location.hash).toBe('/page#second');
        });
    });
});

describe('Tabs links: where a URL cannot restore the tab', () => {
    beforeEach(() => {
        window.history.replaceState(null, '', '/page');
    });

    it('keeps tabs nested in a hash-mode Tabs as buttons, and links the outer ones', () => {
        const inner = [
            { name: 'x', label: 'Inner X', content: <div>X</div> },
            { name: 'y', label: 'Inner Y', content: <div>Y</div> },
        ];
        render(
            <Tabs
                tabs={[
                    { name: 'a', label: 'Outer A', content: <div>A</div> },
                    {
                        name: 'b',
                        label: 'Outer B',
                        content: (
                            <Tabs tabs={inner} defaultValue="x">
                                <TabsBar />
                                <TabsPanel />
                            </Tabs>
                        ),
                    },
                ]}
                defaultValue="b"
            >
                <TabsBar />
                <TabsPanel />
            </Tabs>,
        );

        expect(screen.getByRole('tab', { name: 'Outer A' }).tagName).toBe('A');
        expect(screen.getByRole('tab', { name: 'Inner Y' }).tagName).toBe('BUTTON');
    });

    it('keeps tabs in a modal as buttons', () => {
        render(
            <Modal isOpen onClose={() => undefined}>
                <Tabs tabs={PLAIN_TABS} defaultValue="first">
                    <TabsBar />
                </Tabs>
            </Modal>,
        );

        expect(screen.getByRole('tab', { name: 'Second' }).tagName).toBe('BUTTON');
    });

    it('keeps tabs in a side panel as buttons', () => {
        render(
            <SidePanel isOpen onClose={() => undefined}>
                <Tabs tabs={PLAIN_TABS} defaultValue="first">
                    <TabsBar />
                </Tabs>
            </SidePanel>,
        );

        expect(screen.getByRole('tab', { name: 'Second' }).tagName).toBe('BUTTON');
    });
});

describe('TabsBar overflow links', () => {
    beforeEach(() => {
        window.history.replaceState(null, '', '/page');
        // Every item 100px wide in a 150px row: one tab fits, the rest go to "More".
        vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(100);
        vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(150);
    });
    afterEach(() => vi.restoreAllMocks());

    const THREE: Tab[] = [
        { name: 'one', label: 'One', content: <div>One panel</div> },
        { name: 'two', label: 'Two', content: <div>Two panel</div> },
        { name: 'three', label: 'Three', content: <div>Three panel</div> },
    ];

    it('links the visible tabs and the ones in the More menu', () => {
        render(
            <Tabs tabs={THREE} defaultValue="one">
                <TabsBar overflow />
                <TabsPanel />
            </Tabs>,
        );
        expect(screen.getByRole('tab', { name: 'One' }).getAttribute('href')).toBe('/page#one');

        fireEvent.keyDown(screen.getByRole('button', { name: /More/ }), { key: 'Enter' });
        const three = screen.getByRole('menuitem', { name: 'Three' });
        expect(three.getAttribute('href')).toBe('/page#three');

        // A plain click switches in place and closes the menu.
        expect(fireEvent.click(three)).toBe(false);
        expect(screen.getByText('Three panel')).toBeDefined();
        expect(screen.queryByRole('menuitem', { name: 'Two' })).toBeNull();
        expect(window.location.hash).toBe('#three');
    });

    it('leaves a modified click on a More menu link to the browser, and still closes the menu', () => {
        render(
            <Tabs tabs={THREE} defaultValue="one">
                <TabsBar overflow />
                <TabsPanel />
            </Tabs>,
        );
        fireEvent.keyDown(screen.getByRole('button', { name: /More/ }), { key: 'Enter' });
        const three = screen.getByRole('menuitem', { name: 'Three' });

        // `true`: nothing prevented the default, so the browser opens the link (jsdom logs that it cannot).
        expect(fireEvent.click(three, { metaKey: true })).toBe(true);
        expect(screen.getByText('One panel')).toBeDefined();
        expect(window.location.hash).toBe('');
        expect(screen.queryByRole('menuitem', { name: 'Three' })).toBeNull();
    });

    it('selects a visible link on Space without scrolling the page', () => {
        render(
            <Tabs tabs={THREE} defaultValue="one">
                <TabsBar overflow />
                <TabsPanel />
            </Tabs>,
        );

        expect(fireEvent.keyDown(screen.getByRole('tab', { name: 'One' }), { key: ' ' })).toBe(false);
        expect(window.location.hash).toBe('#one');
    });
});

describe('Tabs onTabChange and history', () => {
    beforeEach(() => {
        window.history.replaceState(null, '', '/page');
    });

    it('calls onTabChange once per click on a tab the page controls', () => {
        const calls: string[] = [];
        function Page() {
            const [current, setCurrent] = React.useState('first');
            return (
                <Tabs
                    tabs={TABS}
                    current={current}
                    onTabChange={(tab) => {
                        calls.push(tab);
                        setCurrent(tab);
                        // Like AgentRunnerPage, which keeps its tab in the hash itself.
                        window.history.pushState(window.history.state, '', `#${tab}`);
                    }}
                >
                    <TabsBar />
                    <TabsPanel />
                </Tabs>
            );
        }
        render(<Page />);
        const length = window.history.length;
        const second = screen.getByRole('tab', { name: 'Second' });

        fireEvent.mouseDown(second);
        fireEvent.click(second);

        expect(calls).toEqual(['second']);
        expect(window.history.length).toBe(length + 1);
    });

    it('adds one history entry per click for a tab name the URL encodes', () => {
        render(
            <Tabs
                tabs={[
                    { name: 'général', label: 'Général', content: <div>G</div> },
                    { name: 'mes réglages', label: 'Mes réglages', content: <div>R</div> },
                ]}
                defaultValue="général"
            >
                <TabsBar />
                <TabsPanel />
            </Tabs>,
        );
        const length = window.history.length;
        const tab = screen.getByRole('tab', { name: 'Mes réglages' });

        fireEvent.mouseDown(tab);
        fireEvent.click(tab);

        expect(window.history.length).toBe(length + 1);
        expect(screen.getByText('R')).toBeDefined();
    });

    it('keeps tabs under TabsWithoutLinks as buttons', () => {
        render(
            <TabsWithoutLinks>
                <Tabs tabs={PLAIN_TABS} defaultValue="first">
                    <TabsBar />
                </Tabs>
            </TabsWithoutLinks>,
        );

        expect(screen.getByRole('tab', { name: 'Second' }).tagName).toBe('BUTTON');
    });
});

describe('TabsTrigger placed by hand', () => {
    beforeEach(() => {
        window.history.replaceState(null, '', '/page');
    });

    function renderHandPlaced(props: Partial<React.ComponentProps<typeof Tabs>> = {}) {
        return render(
            <Tabs tabs={PLAIN_TABS} defaultValue="first" {...props}>
                <TabsList>
                    {PLAIN_TABS.map((tab) => (
                        <TabsTrigger key={tab.name} value={tab.name}>
                            {tab.label}
                        </TabsTrigger>
                    ))}
                </TabsList>
                <TabsPanel />
            </Tabs>,
        );
    }

    it('links to the URL its Tabs writes, and switches in place on a plain click', () => {
        renderHandPlaced();
        const second = screen.getByRole('tab', { name: 'Second' });
        expect(second.getAttribute('href')).toBe('/page#second');

        const length = window.history.length;
        fireEvent.mouseDown(second);
        expect(fireEvent.click(second)).toBe(false);

        expect(screen.getByText('Second panel')).toBeDefined();
        expect(window.history.length).toBe(length + 1);
        expect(window.location.hash).toBe('#second');
    });

    it('selects its tab on Space', () => {
        renderHandPlaced();

        expect(fireEvent.keyDown(screen.getByRole('tab', { name: 'Second' }), { key: ' ' })).toBe(false);
        expect(screen.getByText('Second panel')).toBeDefined();
    });

    it('leaves a modified click to the browser', () => {
        renderHandPlaced();
        const second = screen.getByRole('tab', { name: 'Second' });

        fireEvent.mouseDown(second, { metaKey: true });
        expect(fireEvent.click(second, { metaKey: true })).toBe(true);
        expect(screen.getByText('First panel')).toBeDefined();
    });

    it('stays a button when its Tabs keeps the tab out of the URL', () => {
        renderHandPlaced({ updateHash: false });

        expect(screen.getByRole('tab', { name: 'Second' }).tagName).toBe('BUTTON');
    });
});
