// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { I18nProvider } from '@vertesia/ui/i18n';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ArtifactContentRenderer } from './ArtifactContentRenderer.js';
import { externalImageHost } from './externalUrlPolicy.js';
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

    it('puts the button after a link around the image, and the text in the link', () => {
        const { container } = renderMarkdown(
            <MarkdownRenderer>{'[![Build](https://linked.example/a.png)](https://target.example)'}</MarkdownRenderer>,
        );
        const link = screen.getByRole('link', { name: 'Build' });
        expect(link.getAttribute('href')).toBe('https://target.example');
        expect(link.querySelector('button')).toBeNull();

        fireEvent.click(screen.getByRole('button', { name: 'Build. Load image from linked.example' }));
        expect(container.querySelector('img')?.getAttribute('src')).toBe('https://linked.example/a.png');
    });

    it('names a link by its address when its image has no text', () => {
        renderMarkdown(
            <MarkdownRenderer>{'[![](https://unnamed.example/a.png)](https://target.example)'}</MarkdownRenderer>,
        );
        expect(screen.getByRole('link', { name: 'https://target.example' })).toBeTruthy();
    });

    it('keeps the label of a link whose image has no text', () => {
        renderMarkdown(
            <MarkdownRenderer>{'[![](https://icon.example/a.png) Results](https://target.example)'}</MarkdownRenderer>,
        );
        expect(screen.getByRole('link', { name: 'Results' })).toBeTruthy();
    });

    it('keeps a same-origin image inside its link', () => {
        const { container } = renderMarkdown(
            <MarkdownRenderer>{'[![Logo](/logo.png)](https://target.example)'}</MarkdownRenderer>,
        );
        expect(container.querySelector('a img')).not.toBeNull();
    });

    it('holds back an image whose URL is the text of an artifact, and loads an image artifact', () => {
        const url = 'https://artifact.example/a.png?d=secret';
        const { container, rerender } = renderMarkdown(
            <ArtifactContentRenderer content={url} renderType="image" path="out/url.txt" contentType="text" />,
        );
        expect(container.querySelector('img')).toBeNull();
        expect(screen.getByRole('button', { name: /artifact\.example/ })).toBeTruthy();

        // For an image file, the content is the signed URL of the platform's own storage.
        rerender(<ArtifactContentRenderer content={url} renderType="image" path="out/a.png" contentType="binary" />);
        expect(container.querySelector('img')?.getAttribute('src')).toBe(url);
    });

    it('loads same-origin images directly', () => {
        const { container } = renderMarkdown(<MarkdownRenderer>{'![Logo](/logo.png)'}</MarkdownRenderer>);
        expect(container.querySelector('img')?.getAttribute('src')).toBe('/logo.png');
    });
});
