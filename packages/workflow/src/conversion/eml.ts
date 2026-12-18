import { readFile } from 'node:fs/promises';
import type { ConvertOptions } from './convert-with-tool.js';

const MAX_MIME_DEPTH = 8;

const HEADER_DISPLAY_ORDER: ReadonlyArray<[string, string]> = [
    ['from', 'From'],
    ['to', 'To'],
    ['cc', 'Cc'],
    ['bcc', 'Bcc'],
    ['date', 'Date'],
    ['subject', 'Subject'],
    ['message-id', 'Message-ID'],
    ['in-reply-to', 'In-Reply-To'],
];

interface AttachmentInfo {
    filename: string;
    contentType: string;
    sizeBytes?: number;
}

interface ParsedContentType {
    mimeType: string;
    params: Map<string, string>;
}

/**
 * Extract readable Markdown (headers, text/HTML body, nested messages, and an attachment
 * manifest) from an RFC 822 / MIME `.eml` file without dumping raw base64 attachment payloads.
 *
 * @param file path to the `.eml` file on disk, or its raw bytes
 * @param options optional `maxOutputBytes` bound matching the rest of the text converters
 */
export async function extractEmlToMarkdown(
    file: Buffer | string,
    options?: Pick<ConvertOptions, 'maxOutputBytes'>,
): Promise<string> {
    const raw = Buffer.isBuffer(file) ? file : await readFile(file);
    const parsed = renderMessage(raw, 0);
    if (options?.maxOutputBytes !== undefined && Buffer.byteLength(parsed, 'utf8') > options.maxOutputBytes) {
        return truncateUtf8Bytes(parsed, options.maxOutputBytes);
    }
    return parsed;
}

function truncateUtf8Bytes(text: string, maxBytes: number): string {
    if (maxBytes <= 0) {
        return '';
    }
    const buf = Buffer.from(text, 'utf8');
    if (buf.length <= maxBytes) {
        return text;
    }
    let end = maxBytes;
    // Back up across UTF-8 continuation bytes (10xxxxxx) so we never split a multi-byte character.
    while (end > 0 && (buf[end] & 0xc0) === 0x80) {
        end--;
    }
    return buf.subarray(0, end).toString('utf8');
}

function splitHeaderAndBody(raw: Buffer): { headerText: string; body: Buffer } {
    // Standard CRLFCRLF or LFLF separator between headers and body.
    const crlfSep = raw.indexOf('\r\n\r\n');
    const lfSep = raw.indexOf('\n\n');
    if (crlfSep !== -1 && (lfSep === -1 || crlfSep < lfSep)) {
        return {
            headerText: raw.subarray(0, crlfSep).toString('latin1'),
            body: raw.subarray(crlfSep + 4),
        };
    }
    if (lfSep !== -1) {
        return {
            headerText: raw.subarray(0, lfSep).toString('latin1'),
            body: raw.subarray(lfSep + 2),
        };
    }
    return {
        headerText: raw.toString('latin1'),
        body: Buffer.alloc(0),
    };
}

function parseHeaders(headerText: string): Map<string, string> {
    const headers = new Map<string, string>();
    // RFC 5322 header unfolding: CRLF/LF followed by whitespace joins onto previous header line.
    const unfolded = headerText.replace(/\r?\n[ \t]+/g, ' ');
    for (const line of unfolded.split(/\r?\n/)) {
        const colon = line.indexOf(':');
        if (colon <= 0) {
            continue;
        }
        const key = line.slice(0, colon).trim().toLowerCase();
        const value = decodeMimeWords(line.slice(colon + 1).trim());
        if (!key) {
            continue;
        }
        const existing = headers.get(key);
        headers.set(key, existing ? `${existing}, ${value}` : value);
    }
    return headers;
}

function decodeMimeWords(input: string): string {
    // Collapse whitespace between adjacent RFC 2047 encoded-words before decoding.
    const joined = input.replace(/(\?=\s+)(?==\?[^?\s]+\?[bBqQ]\?[^?\s]*\?=)/g, '?=');
    return joined.replace(
        /=\?([^?\s]+)\?([bBqQ])\?([^?\s]*)\?=/g,
        (match, charset: string, enc: string, text: string) => {
            try {
                let bytes: Buffer;
                if (enc.toUpperCase() === 'B') {
                    bytes = Buffer.from(text, 'base64');
                } else {
                    const qText = text.replace(/_/g, ' ');
                    bytes = decodeQuotedPrintableToBuffer(qText);
                }
                return decodeCharset(bytes, charset);
            } catch {
                return match;
            }
        },
    );
}

function decodeQuotedPrintableToBuffer(input: string): Buffer {
    const cleaned = input.replace(/=\r?\n/g, '');
    const bytes: number[] = [];
    for (let i = 0; i < cleaned.length; i++) {
        if (cleaned[i] === '=' && i + 2 < cleaned.length) {
            const hex = cleaned.slice(i + 1, i + 3);
            if (/^[0-9a-fA-F]{2}$/.test(hex)) {
                bytes.push(Number.parseInt(hex, 16));
                i += 2;
                continue;
            }
        }
        bytes.push(cleaned.charCodeAt(i) & 0xff);
    }
    return Buffer.from(bytes);
}

function decodeCharset(bytes: Buffer, charset?: string): string {
    const normalized = (charset ?? 'utf-8')
        .trim()
        .toLowerCase()
        .replace(/^['"]|['"]$/g, '');
    if (normalized === 'iso-8859-1' || normalized === 'latin1' || normalized === 'latin-1') {
        return bytes.toString('latin1');
    }
    try {
        return new TextDecoder(normalized, { fatal: false }).decode(bytes);
    } catch {
        return bytes.toString('utf8');
    }
}

function parseContentType(headerValue?: string): ParsedContentType {
    if (!headerValue) {
        return { mimeType: 'text/plain', params: new Map() };
    }
    const parts = headerValue.split(';');
    const mimeType = (parts[0] ?? 'text/plain').trim().toLowerCase();
    const params = new Map<string, string>();
    for (let i = 1; i < parts.length; i++) {
        const segment = parts[i]?.trim();
        if (!segment) {
            continue;
        }
        const eq = segment.indexOf('=');
        if (eq <= 0) {
            continue;
        }
        const key = segment.slice(0, eq).trim().toLowerCase();
        let val = segment.slice(eq + 1).trim();
        if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
            val = val.slice(1, -1);
        }
        params.set(key, decodeMimeWords(val));
    }
    return { mimeType, params };
}

function parseDispositionFilename(disposition?: string): { isAttachment: boolean; filename?: string } {
    if (!disposition) {
        return { isAttachment: false };
    }
    const parsed = parseContentType(disposition);
    const isAttachment = parsed.mimeType === 'attachment';
    const rawFilename = parsed.params.get('filename') ?? parsed.params.get('filename*');
    if (!rawFilename) {
        return { isAttachment };
    }
    // Strip optional RFC 5987 charset'' prefix (e.g., UTF-8''report.pdf).
    const rfc5987 = rawFilename.match(/^[^']*'[^']*'(.*)$/);
    const filename = rfc5987 ? safeDecodeUri(rfc5987[1]) : rawFilename;
    return { isAttachment, filename };
}

function safeDecodeUri(value: string): string {
    try {
        return decodeURIComponent(value);
    } catch {
        return value;
    }
}

function decodeTransferBody(body: Buffer, transferEncoding?: string): Buffer {
    const enc = (transferEncoding ?? '').trim().toLowerCase();
    if (enc === 'base64') {
        const compact = body.toString('ascii').replace(/\s+/g, '');
        return Buffer.from(compact, 'base64');
    }
    if (enc === 'quoted-printable') {
        return decodeQuotedPrintableToBuffer(body.toString('latin1'));
    }
    return body;
}

function estimateBase64DecodedBytes(body: Buffer): number {
    // Count non-whitespace bytes without allocating a decoded copy for large binary attachments.
    let chars = 0;
    let pad = 0;
    for (let i = 0; i < body.length; i++) {
        const b = body[i];
        if (b === 10 || b === 13 || b === 32 || b === 9) {
            continue;
        }
        chars++;
        if (b === 61) {
            pad++;
        }
    }
    return Math.max(0, Math.floor((chars * 3) / 4) - pad);
}

function formatByteSize(bytes: number): string {
    if (bytes >= 1024 * 1024) {
        return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
    }
    if (bytes >= 1024) {
        return `${(bytes / 1024).toFixed(1)} KB`;
    }
    return `${bytes} B`;
}

function htmlToPlainText(html: string): string {
    return html
        .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '')
        .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/<\/(?:p|div|li|tr|h[1-6]|blockquote)>/gi, '\n')
        .replace(/<li\b[^>]*>/gi, '- ')
        .replace(/<[^>]+>/g, '')
        .replace(/&nbsp;/gi, ' ')
        .replace(/&amp;/gi, '&')
        .replace(/&lt;/gi, '<')
        .replace(/&gt;/gi, '>')
        .replace(/&quot;/gi, '"')
        .replace(/&#39;/gi, "'")
        .replace(/&#(\d+);/g, (_m, dec: string) => String.fromCodePoint(Number.parseInt(dec, 10)))
        .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex: string) => String.fromCodePoint(Number.parseInt(hex, 16)))
        .replace(/[ \t]+\n/g, '\n')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
}

function splitMultipart(body: Buffer, boundary: string): Buffer[] {
    const marker = Buffer.from(`--${boundary}`, 'latin1');
    const parts: Buffer[] = [];
    let pos = body.indexOf(marker);
    while (pos !== -1) {
        let start = pos + marker.length;
        // Closing boundary (`--boundary--`) ends this multipart container.
        if (body[start] === 45 && body[start + 1] === 45) {
            break;
        }
        // Skip optional transport padding and line break after boundary.
        while (start < body.length && (body[start] === 32 || body[start] === 9)) {
            start++;
        }
        if (body[start] === 13 && body[start + 1] === 10) {
            start += 2;
        } else if (body[start] === 10) {
            start += 1;
        }
        const next = body.indexOf(marker, start);
        if (next === -1) {
            break;
        }
        let end = next;
        if (end >= 2 && body[end - 2] === 13 && body[end - 1] === 10) {
            end -= 2;
        } else if (end >= 1 && body[end - 1] === 10) {
            end -= 1;
        }
        parts.push(body.subarray(start, end));
        pos = next;
    }
    return parts;
}

interface ExtractedBodyParts {
    plainTexts: string[];
    htmlTexts: string[];
    nestedMessages: string[];
    attachments: AttachmentInfo[];
}

function collectParts(raw: Buffer, depth: number, acc: ExtractedBodyParts): void {
    if (depth > MAX_MIME_DEPTH) {
        return;
    }
    const { headerText, body } = splitHeaderAndBody(raw);
    const headers = parseHeaders(headerText);
    const ct = parseContentType(headers.get('content-type'));
    const disp = parseDispositionFilename(headers.get('content-disposition'));
    const transferEncoding = headers.get('content-transfer-encoding');
    const filename = disp.filename ?? ct.params.get('name');

    if (ct.mimeType.startsWith('multipart/')) {
        const boundary = ct.params.get('boundary');
        if (!boundary) {
            return;
        }
        const children = splitMultipart(body, boundary);
        if (ct.mimeType === 'multipart/alternative') {
            const altAcc: ExtractedBodyParts = {
                plainTexts: [],
                htmlTexts: [],
                nestedMessages: [],
                attachments: [],
            };
            for (const child of children) {
                collectParts(child, depth + 1, altAcc);
            }
            if (altAcc.plainTexts.length > 0) {
                acc.plainTexts.push(...altAcc.plainTexts);
            } else if (altAcc.htmlTexts.length > 0) {
                acc.htmlTexts.push(...altAcc.htmlTexts);
            }
            acc.nestedMessages.push(...altAcc.nestedMessages);
            acc.attachments.push(...altAcc.attachments);
            return;
        }
        for (const child of children) {
            collectParts(child, depth + 1, acc);
        }
        return;
    }

    if (ct.mimeType === 'message/rfc822') {
        const decoded = decodeTransferBody(body, transferEncoding);
        const rendered = renderMessage(decoded, depth + 1);
        if (rendered) {
            acc.nestedMessages.push(rendered);
        }
        return;
    }

    const isTextPart = (ct.mimeType === 'text/plain' || ct.mimeType === 'text/html') && !disp.isAttachment;
    if (isTextPart) {
        const decoded = decodeTransferBody(body, transferEncoding);
        const text = decodeCharset(decoded, ct.params.get('charset')).trim();
        if (!text) {
            return;
        }
        if (ct.mimeType === 'text/plain') {
            acc.plainTexts.push(text);
        } else {
            const plain = htmlToPlainText(text);
            if (plain) {
                acc.htmlTexts.push(plain);
            }
        }
        return;
    }

    // Binary or explicit attachment: record metadata only — never inline raw base64 payloads.
    const sizeBytes =
        (transferEncoding ?? '').trim().toLowerCase() === 'base64' ? estimateBase64DecodedBytes(body) : body.length;
    acc.attachments.push({
        filename: filename || `unnamed-attachment`,
        contentType: ct.mimeType,
        sizeBytes,
    });
}

function renderMessage(raw: Buffer, depth: number): string {
    const { headerText } = splitHeaderAndBody(raw);
    const headers = parseHeaders(headerText);
    const acc: ExtractedBodyParts = {
        plainTexts: [],
        htmlTexts: [],
        nestedMessages: [],
        attachments: [],
    };
    collectParts(raw, depth, acc);

    const sections: string[] = [];

    const headerLines: string[] = [];
    for (const [key, label] of HEADER_DISPLAY_ORDER) {
        const value = headers.get(key);
        if (value) {
            headerLines.push(`**${label}:** ${value}`);
        }
    }
    if (headerLines.length > 0) {
        sections.push(headerLines.join('\n'));
    }

    const bodyChunks = acc.plainTexts.length > 0 ? acc.plainTexts : acc.htmlTexts;
    if (bodyChunks.length > 0) {
        sections.push(bodyChunks.join('\n\n'));
    }

    for (const nested of acc.nestedMessages) {
        sections.push(`---\n### Forwarded Message\n\n${nested}`);
    }

    if (acc.attachments.length > 0) {
        const attLines = acc.attachments.map((att) => {
            const sizePart = att.sizeBytes !== undefined ? `, ${formatByteSize(att.sizeBytes)}` : '';
            return `- ${att.filename} (${att.contentType}${sizePart})`;
        });
        sections.push(`## Attachments\n${attLines.join('\n')}`);
    }

    return sections.join('\n\n').trim();
}
