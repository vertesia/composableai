import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { extractEmlToMarkdown } from './eml.js';

describe('extractEmlToMarkdown', () => {
    it('extracts headers and body from a plain-text .eml message', async () => {
        const eml = [
            'From: Alice <alice@example.com>',
            'To: Bob <bob@example.com>',
            'Date: Thu, 03 Sep 2026 14:22:00 -0400',
            'Subject: Quarterly Review',
            'Content-Type: text/plain; charset="utf-8"',
            '',
            'Hi Bob,',
            '',
            'Please review the attached notes before Friday.',
        ].join('\r\n');

        const result = await extractEmlToMarkdown(Buffer.from(eml, 'utf8'));
        expect(result).toContain('**From:** Alice <alice@example.com>');
        expect(result).toContain('**To:** Bob <bob@example.com>');
        expect(result).toContain('**Subject:** Quarterly Review');
        expect(result).toContain('Please review the attached notes before Friday.');
    });

    it('extracts headers, body, and attachment manifest from large multipart/mixed .eml without inlining base64', async () => {
        // Simulate a >1 MiB base64 PDF attachment (previously rejected by the 500 KiB text sniff cap).
        const largeBinary = Buffer.alloc(900 * 1024, 0x25);
        const largeBase64 = largeBinary.toString('base64');
        const boundary = '----=_Part_12345';
        const eml = [
            'From: Counsel <counsel@firm.example>',
            'To: Client <client@corp.example>',
            'Cc: Partner <partner@firm.example>',
            'Subject: Reservation of Rights Letter',
            `Content-Type: multipart/mixed; boundary="${boundary}"`,
            '',
            `--${boundary}`,
            'Content-Type: text/plain; charset="utf-8"',
            '',
            'Please see the reservation of rights letter and tender attached.',
            `--${boundary}`,
            'Content-Type: application/pdf; name="reservation-of-rights.pdf"',
            'Content-Transfer-Encoding: base64',
            'Content-Disposition: attachment; filename="reservation-of-rights.pdf"',
            '',
            largeBase64,
            `--${boundary}--`,
        ].join('\r\n');

        const dir = await mkdtemp(join(tmpdir(), 'eml-test-'));
        try {
            const filePath = join(dir, 'large.eml');
            await writeFile(filePath, eml, 'utf8');
            const result = await extractEmlToMarkdown(filePath);

            expect(result).toContain('**Subject:** Reservation of Rights Letter');
            expect(result).toContain('Please see the reservation of rights letter and tender attached.');
            expect(result).toContain('## Attachments');
            expect(result).toContain('reservation-of-rights.pdf (application/pdf, 900.0 KB)');
            // Base64 payload must never be dumped into extracted text.
            expect(result.length).toBeLessThan(2000);
            expect(result).not.toContain(largeBase64.slice(0, 64));
        } finally {
            await rm(dir, { recursive: true, force: true });
        }
    });

    it('prefers text/plain over text/html in multipart/alternative and decodes quoted-printable', async () => {
        const boundary = 'alt-boundary-99';
        const eml = [
            'From: Sender <sender@example.com>',
            'Subject: =?UTF-8?Q?Caf=C3=A9_Update?= =?UTF-8?B?IOKAlCBOb3Rlcw==?=',
            `Content-Type: multipart/alternative; boundary=${boundary}`,
            '',
            `--${boundary}`,
            'Content-Type: text/plain; charset=utf-8',
            'Content-Transfer-Encoding: quoted-printable',
            '',
            'Line one =E2=80=94 soft=\r\n wrapped text.',
            `--${boundary}`,
            'Content-Type: text/html; charset=utf-8',
            '',
            '<html><body><p>HTML duplicate that should not appear</p></body></html>',
            `--${boundary}--`,
        ].join('\r\n');

        const result = await extractEmlToMarkdown(Buffer.from(eml, 'utf8'));
        expect(result).toContain('**Subject:** Café Update — Notes');
        expect(result).toContain('Line one — soft wrapped text.');
        expect(result).not.toContain('HTML duplicate');
    });

    it('falls back to stripped HTML when no text/plain part is present', async () => {
        const eml = [
            'From: Alerts <alerts@example.com>',
            'Subject: HTML Only',
            'Content-Type: text/html; charset=utf-8',
            '',
            '<html><head><style>body{color:red}</style></head><body><p>Hello &amp; welcome!</p><ul><li>Item 1</li><li>Item 2</li></ul></body></html>',
        ].join('\r\n');

        const result = await extractEmlToMarkdown(Buffer.from(eml, 'utf8'));
        expect(result).toContain('Hello & welcome!');
        expect(result).toContain('- Item 1');
        expect(result).not.toContain('color:red');
        expect(result).not.toContain('<p>');
    });

    it('strips malformed, nested, and attribute-bearing script/style blocks safely', async () => {
        const eml = [
            'From: Security <sec@example.com>',
            'Subject: Malformed HTML',
            'Content-Type: text/html; charset=utf-8',
            '',
            '<!DOCTYPE html><!-- hidden comment --><html><head>',
            "<STYLE media='screen' data-expr='a > b'>body { color: red; }</STYLE   >",
            '<SCRIPT type="text/javascript" data-gt="1 > 0">const s = "</scripture>"; alert("first");</SCRIPT\t\n foo="bar">',
            '</head><body>',
            '<scr<script>alert("nested")</script>ipt>',
            '<sty<style>p{display:none}</style>le>',
            '<script><script>alert("double")</script></script>',
            '<p title="a > b">Visible paragraph</p>',
            '<p>Condition: x < 10 and y > 2</p>',
            '<br/>Line after break',
            '<script>unclosedScript("should not leak")',
        ].join('\r\n');

        const result = await extractEmlToMarkdown(Buffer.from(eml, 'utf8'));
        expect(result).toContain('Visible paragraph');
        expect(result).toContain('Condition: x < 10 and y > 2');
        expect(result).toContain('Line after break');
        expect(result).not.toContain('hidden comment');
        expect(result).not.toContain('color: red');
        expect(result).not.toContain('display:none');
        expect(result).not.toContain('alert(');
        expect(result).not.toContain('should not leak');
        expect(result).not.toContain('<script');
        expect(result).not.toContain('<style');
    });

    it('decodes HTML entities in a single pass without double-unescaping', async () => {
        const eml = [
            'From: Parser <parser@example.com>',
            'Subject: Entities',
            'Content-Type: text/html; charset=utf-8',
            '',
            '<p>Double: &amp;lt;b&amp;gt; &amp;quot;hi&amp;quot; &amp;amp; &amp;#39; &#38;lt;</p>',
            '<p>Single: &lt;tag&gt; &quot;q&quot; &apos;a&apos; &#39;b&#x27; &#X41; &#66; &#128512; &nbsp;end</p>',
            '<p>Preserved: &unknown; &constructor; &#99999999; &#x110000; &foo&amp;bar</p>',
        ].join('\r\n');

        const result = await extractEmlToMarkdown(Buffer.from(eml, 'utf8'));
        expect(result).toContain('Double: &lt;b&gt; &quot;hi&quot; &amp; &#39; &lt;');
        expect(result).toContain("Single: <tag> \"q\" 'a' 'b' A B 😀  end");
        expect(result).toContain('Preserved: &unknown; &constructor; &#99999999; &#x110000; &foo&bar');
    });

    it('renders nested forwarded message/rfc822 parts and respects maxOutputBytes', async () => {
        const boundary = 'outer-bound';
        const eml = [
            'From: Outer <outer@example.com>',
            'Subject: Fwd: Inner Notice',
            `Content-Type: multipart/mixed; boundary="${boundary}"`,
            '',
            `--${boundary}`,
            'Content-Type: text/plain; charset=utf-8',
            '',
            'See forwarded message below.',
            `--${boundary}`,
            'Content-Type: message/rfc822',
            '',
            'From: Inner <inner@example.com>',
            'Subject: Inner Notice',
            'Content-Type: text/plain; charset=utf-8',
            '',
            'Original notice body text.',
            `--${boundary}--`,
        ].join('\r\n');

        const full = await extractEmlToMarkdown(Buffer.from(eml, 'utf8'));
        expect(full).toContain('### Forwarded Message');
        expect(full).toContain('**From:** Inner <inner@example.com>');
        expect(full).toContain('Original notice body text.');

        const capped = await extractEmlToMarkdown(Buffer.from(eml, 'utf8'), { maxOutputBytes: 40 });
        expect(Buffer.byteLength(capped, 'utf8')).toBeLessThanOrEqual(40);
    });

    it('rejects oversized .eml buffers and files before reading into worker memory', async () => {
        const payload = Buffer.from(
            `From: a@example.com\r\nSubject: Big\r\nContent-Type: text/plain\r\n\r\n${'x'.repeat(2048)}`,
            'utf8',
        );
        await expect(extractEmlToMarkdown(payload, { maxSourceBytes: 512 })).rejects.toThrow(
            /exceeds maximum allowed size/,
        );

        const dir = await mkdtemp(join(tmpdir(), 'eml-cap-test-'));
        try {
            const filePath = join(dir, 'oversized.eml');
            await writeFile(filePath, payload);
            await expect(extractEmlToMarkdown(filePath, { maxSourceBytes: 512 })).rejects.toThrow(
                /exceeds maximum allowed size/,
            );
        } finally {
            await rm(dir, { recursive: true, force: true });
        }
    });

    it('bounds quoted-printable and base64 text decoding cleanly against maxOutputBytes', async () => {
        const repeatedQp = '=41'.repeat(2000); // 2000 'A' bytes encoded as 6000 QP bytes
        const qpEml = [
            'From: qp@example.com',
            'Subject: Bounded QP',
            'Content-Type: text/plain; charset=utf-8',
            'Content-Transfer-Encoding: quoted-printable',
            '',
            `start=\r\n_${repeatedQp}=ZZ`,
        ].join('\r\n');

        const qpCapped = await extractEmlToMarkdown(Buffer.from(qpEml, 'utf8'), { maxOutputBytes: 120 });
        expect(Buffer.byteLength(qpCapped, 'utf8')).toBeLessThanOrEqual(120);
        expect(qpCapped).toContain('start_AAAA');

        const largeBase64Text = Buffer.from('B'.repeat(4000), 'utf8').toString('base64');
        const b64Eml = [
            'From: b64@example.com',
            'Subject: Bounded Base64',
            'Content-Type: text/plain; charset=utf-8',
            'Content-Transfer-Encoding: base64',
            '',
            largeBase64Text,
        ].join('\r\n');

        const b64Capped = await extractEmlToMarkdown(Buffer.from(b64Eml, 'utf8'), { maxOutputBytes: 120 });
        expect(Buffer.byteLength(b64Capped, 'utf8')).toBeLessThanOrEqual(120);
        expect(b64Capped).toContain('BBBB');
    });
});
