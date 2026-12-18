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
});
