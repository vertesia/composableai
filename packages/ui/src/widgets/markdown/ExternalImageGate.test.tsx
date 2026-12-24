// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { I18nProvider } from '@vertesia/ui/i18n';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { externalImageHost } from './ExternalImageGate.js';
import { MarkdownRenderer } from './MarkdownRenderer.js';

afterEach(cleanup);

function renderMarkdown(ui: ReactNode) {
    return render(<I18nProvider lng="en">{ui}</I18nProvider>);
}

describe('externalImageHost', () => {
    it.each([
        ['https://attacker.example/p.png?d=secret', 'attacker.example'],
        ['http://attacker.example:8080/p.png', 'attacker.example:8080'],
        ['//attacker.example/p.png', 'attacker.example'],
        ['/\\attacker.example/p.png', 'attacker.example'],
        ['HTTPS://ATTACKER.example/p.png', 'attacker.example'],
        ['ht\ntps://attacker.example/p.png', 'attacker.example'],
    ])('names the other host of %j', (src, host) => {
        expect(externalImageHost(src)).toBe(host);
    });

    it.each([
        undefined,
        '',
        '/logo.png',
        'images/logo.png',
        `${window.location.origin}/logo.png`,
        'data:image/png;base64,AA==',
        'blob:https://attacker.example/1',
    ])('lets %j load', (src) => {
        expect(externalImageHost(src)).toBeUndefined();
    });
});

describe('external images in markdown', () => {
    it('requests an image of another host only after the user asks for it', () => {
        const { container } = renderMarkdown(
            <MarkdownRenderer>{'![Sales chart](https://ask.example/a.png?d=secret)'}</MarkdownRenderer>,
        );
        expect(container.querySelector('img')).toBeNull();

        const button = screen.getByRole('button', { name: /Sales chart.*ask\.example/ });
        fireEvent.click(button);
        expect(container.querySelector('img')?.getAttribute('src')).toBe('https://ask.example/a.png?d=secret');
    });

    it('keeps an accepted image loaded when the message is rendered again', () => {
        const markdown = '![](https://again.example/a.png)';
        renderMarkdown(<MarkdownRenderer>{markdown}</MarkdownRenderer>);
        fireEvent.click(screen.getByRole('button'));
        cleanup();

        const { container } = renderMarkdown(<MarkdownRenderer>{markdown}</MarkdownRenderer>);
        expect(container.querySelector('img')).not.toBeNull();
    });

    it('asks again for another URL of the same host', () => {
        renderMarkdown(<MarkdownRenderer>{'![](https://other.example/a.png)'}</MarkdownRenderer>);
        fireEvent.click(screen.getByRole('button'));
        cleanup();

        const { container } = renderMarkdown(
            <MarkdownRenderer>{'![](https://other.example/a.png?d=secret)'}</MarkdownRenderer>,
        );
        expect(container.querySelector('img')).toBeNull();
    });

    it('holds back figures and images drawn by a custom component', () => {
        const img = vi.fn(() => <img alt="custom" src="custom.png" />);
        const { container } = renderMarkdown(
            <MarkdownRenderer components={{ img }}>
                {'![a](https://figure.example/a.png "Caption")\n\n![b](https://custom.example/b.png)'}
            </MarkdownRenderer>,
        );
        expect(container.querySelector('img')).toBeNull();
        expect(img).not.toHaveBeenCalled();
        expect(screen.getByText('Caption')).toBeTruthy();
    });

    it('does not follow the link around an image when the user loads it', () => {
        renderMarkdown(
            <MarkdownRenderer>{'[![x](https://linked.example/a.png)](https://target.example)'}</MarkdownRenderer>,
        );
        // fireEvent returns false when the click's default action was prevented.
        expect(fireEvent.click(screen.getByRole('button'))).toBe(false);
    });

    it('loads same-origin images directly', () => {
        const { container } = renderMarkdown(<MarkdownRenderer>{'![Logo](/logo.png)'}</MarkdownRenderer>);
        expect(container.querySelector('img')?.getAttribute('src')).toBe('/logo.png');
    });
});
