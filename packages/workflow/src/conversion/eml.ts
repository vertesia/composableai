import { readFile, stat } from 'node:fs/promises';
import type { ConvertOptions } from './convert-with-tool.js';

const MAX_MIME_DEPTH = 8;
/** Default upper bound on `.eml` source bytes read into worker memory (64 MiB). */
export const DEFAULT_MAX_EML_SOURCE_BYTES = 64 * 1024 * 1024;
/** Default upper bound on decoded bytes per text/HTML part when no tighter `maxOutputBytes` applies (16 MiB). */
const DEFAULT_MAX_DECODED_PART_BYTES = 16 * 1024 * 1024;
/** Multiplier giving HTML parts enough headroom for tags/markup before stripping to plain text. */
const HTML_DECODE_HEADROOM_MULTIPLIER = 4;
const MIN_HTML_DECODE_BYTES = 64 * 1024;

export interface ExtractEmlOptions extends Pick<ConvertOptions, 'maxOutputBytes'> {
    /** Maximum raw `.eml` input size in bytes to read into memory (default: 64 MiB). */
    maxSourceBytes?: number;
}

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
export async function extractEmlToMarkdown(file: Buffer | string, options?: ExtractEmlOptions): Promise<string> {
    const maxSourceBytes = options?.maxSourceBytes ?? DEFAULT_MAX_EML_SOURCE_BYTES;
    if (maxSourceBytes <= 0) {
        throw new Error(`Invalid maxSourceBytes: ${maxSourceBytes}`);
    }
    let raw: Buffer;
    if (Buffer.isBuffer(file)) {
        if (file.length > maxSourceBytes) {
            throw new Error(`EML source exceeds maximum allowed size (${file.length} bytes > ${maxSourceBytes} bytes)`);
        }
        raw = file;
    } else {
        const info = await stat(file);
        if (info.size > maxSourceBytes) {
            throw new Error(`EML file exceeds maximum allowed size (${info.size} bytes > ${maxSourceBytes} bytes)`);
        }
        raw = await readFile(file);
        if (raw.length > maxSourceBytes) {
            throw new Error(`EML file exceeds maximum allowed size (${raw.length} bytes > ${maxSourceBytes} bytes)`);
        }
    }
    const maxOutputBytes = options?.maxOutputBytes;
    if (maxOutputBytes !== undefined && maxOutputBytes <= 0) {
        return '';
    }
    const budget: DecodeBudget = {
        remainingBytes: maxOutputBytes,
    };
    const parsed = renderMessage(raw, 0, budget);
    if (maxOutputBytes !== undefined && Buffer.byteLength(parsed, 'utf8') > maxOutputBytes) {
        return truncateUtf8Bytes(parsed, maxOutputBytes);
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
                    bytes = decodeQuotedPrintableToBuffer(Buffer.from(qText, 'latin1'));
                }
                return decodeCharset(bytes, charset);
            } catch {
                return match;
            }
        },
    );
}

function hexNibble(code: number): number {
    if (code >= 48 && code <= 57) {
        return code - 48; // '0'-'9'
    }
    if (code >= 65 && code <= 70) {
        return code - 55; // 'A'-'F'
    }
    if (code >= 97 && code <= 102) {
        return code - 87; // 'a'-'f'
    }
    return -1;
}

function decodeQuotedPrintableToBuffer(input: Buffer, maxDecodedBytes?: number): Buffer {
    const limit = maxDecodedBytes !== undefined ? Math.max(0, Math.min(input.length, maxDecodedBytes)) : input.length;
    if (limit === 0) {
        return Buffer.alloc(0);
    }
    const out = Buffer.allocUnsafe(limit);
    let writeOffset = 0;
    for (let i = 0; i < input.length && writeOffset < limit; i++) {
        const b = input[i];
        if (b === 61) {
            // Soft line break: `=\r\n` or `=\n`
            if (i + 1 < input.length && input[i + 1] === 10) {
                i += 1;
                continue;
            }
            if (i + 2 < input.length && input[i + 1] === 13 && input[i + 2] === 10) {
                i += 2;
                continue;
            }
            // Hex escape `=XX`
            if (i + 2 < input.length) {
                const hi = hexNibble(input[i + 1]);
                const lo = hexNibble(input[i + 2]);
                if (hi !== -1 && lo !== -1) {
                    out[writeOffset++] = (hi << 4) | lo;
                    i += 2;
                    continue;
                }
            }
        }
        out[writeOffset++] = b;
    }
    return out.subarray(0, writeOffset);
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

function decodeBase64Bounded(body: Buffer, maxDecodedBytes?: number): Buffer {
    if (maxDecodedBytes === undefined) {
        const compact = body.toString('ascii').replace(/\s+/g, '');
        return Buffer.from(compact, 'base64');
    }
    if (maxDecodedBytes <= 0) {
        return Buffer.alloc(0);
    }
    // Every 4 base64 characters decode to at most 3 bytes; round up to a 4-char quantum.
    const maxBase64Chars = Math.ceil(maxDecodedBytes / 3) * 4;
    const compact = Buffer.allocUnsafe(Math.min(body.length, maxBase64Chars));
    let len = 0;
    for (let i = 0; i < body.length && len < maxBase64Chars; i++) {
        const b = body[i];
        if (b === 10 || b === 13 || b === 32 || b === 9) {
            continue;
        }
        compact[len++] = b;
    }
    const decoded = Buffer.from(compact.subarray(0, len).toString('ascii'), 'base64');
    return decoded.length > maxDecodedBytes ? decoded.subarray(0, maxDecodedBytes) : decoded;
}

function decodeTransferBody(body: Buffer, transferEncoding?: string, maxDecodedBytes?: number): Buffer {
    const enc = (transferEncoding ?? '').trim().toLowerCase();
    if (enc === 'base64') {
        return decodeBase64Bounded(body, maxDecodedBytes);
    }
    if (enc === 'quoted-printable') {
        return decodeQuotedPrintableToBuffer(body, maxDecodedBytes);
    }
    if (maxDecodedBytes !== undefined && body.length > maxDecodedBytes) {
        return body.subarray(0, Math.max(0, maxDecodedBytes));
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

const BLOCK_CLOSING_TAGS = new Set(['p', 'div', 'li', 'tr', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'blockquote']);
const RAW_TEXT_TAGS = new Set(['script', 'style']);

const NAMED_HTML_ENTITIES = new Map<string, string>([
    ['nbsp', ' '],
    ['amp', '&'],
    ['lt', '<'],
    ['gt', '>'],
    ['quot', '"'],
    ['apos', "'"],
]);

function isAsciiLetter(code: number): boolean {
    return (code >= 65 && code <= 90) || (code >= 97 && code <= 122);
}

function isTagNameChar(code: number): boolean {
    return isAsciiLetter(code) || (code >= 48 && code <= 57) || code === 45 || code === 58;
}

function isHtmlWhitespace(code: number): boolean {
    return code === 32 || code === 9 || code === 10 || code === 13 || code === 12;
}

function isTagNameTerminator(code: number): boolean {
    return isHtmlWhitespace(code) || code === 47 || code === 62;
}

function isDecimalDigits(value: string): boolean {
    if (!value) {
        return false;
    }
    for (let i = 0; i < value.length; i++) {
        const code = value.charCodeAt(i);
        if (code < 48 || code > 57) {
            return false;
        }
    }
    return true;
}

function isHexDigits(value: string): boolean {
    if (!value) {
        return false;
    }
    for (let i = 0; i < value.length; i++) {
        const code = value.charCodeAt(i);
        const isDigit = code >= 48 && code <= 57;
        const isUpperHex = code >= 65 && code <= 70;
        const isLowerHex = code >= 97 && code <= 102;
        if (!isDigit && !isUpperHex && !isLowerHex) {
            return false;
        }
    }
    return true;
}

/**
 * Advance past the body and closing tag (`</script ...>` / `</style ...>`) of a raw-text
 * HTML element, returning the index immediately after the closing `>` (or `html.length`
 * when unclosed).
 */
function findRawTextClose(html: string, start: number, tagName: string): number {
    const len = html.length;
    let pos = start;
    while (pos < len) {
        const closeStart = html.indexOf('</', pos);
        if (closeStart === -1) {
            return len;
        }
        const nameEnd = closeStart + 2 + tagName.length;
        if (nameEnd <= len && html.slice(closeStart + 2, nameEnd).toLowerCase() === tagName) {
            if (nameEnd === len) {
                return len;
            }
            if (isTagNameTerminator(html.charCodeAt(nameEnd))) {
                const closeGt = html.indexOf('>', nameEnd);
                return closeGt === -1 ? len : closeGt + 1;
            }
        }
        pos = closeStart + 2;
    }
    return len;
}

/**
 * Single-pass linear-time HTML-to-text scanner. Strips HTML comments, `<script>`/`<style>`
 * raw-text blocks, and tags without regex backtracking or multi-character re-assembly.
 */
function stripHtmlToText(html: string): string {
    const out: string[] = [];
    const len = html.length;
    let i = 0;

    while (i < len) {
        const lt = html.indexOf('<', i);
        if (lt === -1) {
            out.push(html.slice(i));
            break;
        }
        if (lt > i) {
            out.push(html.slice(i, lt));
        }
        if (lt + 1 >= len) {
            out.push('<');
            break;
        }

        // HTML comment: <!-- ... -->
        if (html.startsWith('<!--', lt)) {
            const commentEnd = html.indexOf('-->', lt + 4);
            i = commentEnd === -1 ? len : commentEnd + 3;
            continue;
        }

        const nextCode = html.charCodeAt(lt + 1);

        // Declaration or processing instruction: <!DOCTYPE ...>, <?xml ...?>
        if (nextCode === 33 || nextCode === 63) {
            const declEnd = html.indexOf('>', lt + 2);
            i = declEnd === -1 ? len : declEnd + 1;
            continue;
        }

        const isClosing = nextCode === 47;
        if (!isClosing && !isAsciiLetter(nextCode)) {
            // Literal '<' (e.g. "a < b" or "3 < 5").
            out.push('<');
            i = lt + 1;
            continue;
        }

        const nameStart = isClosing ? lt + 2 : lt + 1;
        let nameEnd = nameStart;
        if (nameStart < len && isAsciiLetter(html.charCodeAt(nameStart))) {
            while (nameEnd < len && isTagNameChar(html.charCodeAt(nameEnd))) {
                nameEnd++;
            }
        }
        const rawTagName = html.slice(nameStart, nameEnd).toLowerCase();
        const hasValidBoundary = nameEnd === len || isTagNameTerminator(html.charCodeAt(nameEnd));
        const tagName = hasValidBoundary ? rawTagName : '';

        // Scan forward to the tag's closing '>', respecting quoted attribute values and
        // restarting if an unquoted '<' indicates a malformed/spliced prefix (e.g. `<scr<script>`).
        let pos = nameEnd;
        let quote = 0;
        let expectAttrValue = false;
        let tagEnd = -1;
        let restartedAt = -1;

        while (pos < len) {
            const ch = html.charCodeAt(pos);
            if (quote !== 0) {
                if (ch === quote) {
                    quote = 0;
                }
            } else if (ch === 62) {
                tagEnd = pos;
                break;
            } else if (ch === 60) {
                restartedAt = pos;
                break;
            } else if (ch === 61) {
                expectAttrValue = true;
            } else if ((ch === 34 || ch === 39) && expectAttrValue) {
                quote = ch;
                expectAttrValue = false;
            } else if (!isHtmlWhitespace(ch)) {
                expectAttrValue = false;
            }
            pos++;
        }

        if (restartedAt !== -1) {
            i = restartedAt;
            continue;
        }
        if (tagEnd === -1) {
            // Unclosed tag at EOF — discard rather than leaking raw markup.
            break;
        }

        if (!isClosing && RAW_TEXT_TAGS.has(tagName)) {
            i = findRawTextClose(html, tagEnd + 1, tagName);
            continue;
        }

        if (isClosing) {
            if (BLOCK_CLOSING_TAGS.has(tagName)) {
                out.push('\n');
            }
        } else if (tagName === 'br') {
            out.push('\n');
        } else if (tagName === 'li') {
            out.push('- ');
        }

        i = tagEnd + 1;
    }

    return out.join('');
}

function decodeSingleEntity(entity: string): string | undefined {
    if (!entity) {
        return undefined;
    }
    if (entity.charCodeAt(0) === 35) {
        let codePoint: number;
        if (entity.length > 2 && (entity.charCodeAt(1) === 120 || entity.charCodeAt(1) === 88)) {
            const hex = entity.slice(2);
            if (!isHexDigits(hex)) {
                return undefined;
            }
            codePoint = Number.parseInt(hex, 16);
        } else {
            const dec = entity.slice(1);
            if (!isDecimalDigits(dec)) {
                return undefined;
            }
            codePoint = Number.parseInt(dec, 10);
        }
        if (codePoint <= 0 || codePoint > 0x10ffff || (codePoint >= 0xd800 && codePoint <= 0xdfff)) {
            return undefined;
        }
        return String.fromCodePoint(codePoint);
    }
    return NAMED_HTML_ENTITIES.get(entity.toLowerCase());
}

/**
 * Single-pass HTML entity decoder. Each `&...;` sequence is decoded at most once, so
 * double-encoded entities such as `&amp;lt;` decode to `&lt;` rather than `<`.
 */
function decodeHtmlEntities(text: string): string {
    if (!text.includes('&')) {
        return text;
    }
    let out = '';
    let pos = 0;
    const len = text.length;
    while (pos < len) {
        const amp = text.indexOf('&', pos);
        if (amp === -1) {
            out += text.slice(pos);
            break;
        }
        out += text.slice(pos, amp);
        const semi = text.indexOf(';', amp + 1);
        if (semi === -1 || semi - amp > 32) {
            out += '&';
            pos = amp + 1;
            continue;
        }
        const decoded = decodeSingleEntity(text.slice(amp + 1, semi));
        if (decoded !== undefined) {
            out += decoded;
            pos = semi + 1;
        } else {
            out += '&';
            pos = amp + 1;
        }
    }
    return out;
}

function trimTrailingHorizontalWhitespace(line: string): string {
    let end = line.length;
    while (end > 0) {
        const ch = line.charCodeAt(end - 1);
        if (ch === 32 || ch === 9 || ch === 13) {
            end--;
        } else {
            break;
        }
    }
    return end === line.length ? line : line.slice(0, end);
}

function normalizePlainTextWhitespace(text: string): string {
    const lines = text.split('\n');
    const normalized: string[] = [];
    let consecutiveEmpty = 0;
    for (const line of lines) {
        const trimmedEnd = trimTrailingHorizontalWhitespace(line);
        if (trimmedEnd === '') {
            consecutiveEmpty++;
            if (consecutiveEmpty <= 1) {
                normalized.push('');
            }
        } else {
            consecutiveEmpty = 0;
            normalized.push(trimmedEnd);
        }
    }
    return normalized.join('\n').trim();
}

function htmlToPlainText(html: string): string {
    return normalizePlainTextWhitespace(decodeHtmlEntities(stripHtmlToText(html)));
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

interface DecodeBudget {
    /** Remaining UTF-8 output byte budget when `maxOutputBytes` is set; undefined means unbounded beyond per-part cap. */
    remainingBytes?: number;
}

interface ExtractedBodyParts {
    plainTexts: string[];
    htmlTexts: string[];
    nestedMessages: string[];
    attachments: AttachmentInfo[];
}

function consumeBudget(budget: DecodeBudget, text: string): void {
    if (budget.remainingBytes === undefined) {
        return;
    }
    budget.remainingBytes = Math.max(0, budget.remainingBytes - Buffer.byteLength(text, 'utf8'));
}

function getPartDecodeCap(budget: DecodeBudget, isHtml: boolean): number {
    if (budget.remainingBytes === undefined) {
        return DEFAULT_MAX_DECODED_PART_BYTES;
    }
    if (budget.remainingBytes <= 0) {
        return 0;
    }
    if (isHtml) {
        const scaled = Math.max(budget.remainingBytes * HTML_DECODE_HEADROOM_MULTIPLIER, MIN_HTML_DECODE_BYTES);
        return Math.min(DEFAULT_MAX_DECODED_PART_BYTES, scaled);
    }
    return Math.min(DEFAULT_MAX_DECODED_PART_BYTES, budget.remainingBytes);
}

function collectParts(raw: Buffer, depth: number, acc: ExtractedBodyParts, budget: DecodeBudget): void {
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
                // Once a non-empty text/plain alternative is extracted, skip trailing text/html duplicates.
                if (altAcc.plainTexts.length > 0) {
                    const childHeaders = parseHeaders(splitHeaderAndBody(child).headerText);
                    const childCt = parseContentType(childHeaders.get('content-type'));
                    if (childCt.mimeType === 'text/html') {
                        continue;
                    }
                }
                collectParts(child, depth + 1, altAcc, budget);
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
            collectParts(child, depth + 1, acc, budget);
        }
        return;
    }

    if (ct.mimeType === 'message/rfc822') {
        if (budget.remainingBytes !== undefined && budget.remainingBytes <= 0) {
            return;
        }
        const nestedCap =
            budget.remainingBytes !== undefined
                ? Math.min(
                      DEFAULT_MAX_EML_SOURCE_BYTES,
                      Math.max(budget.remainingBytes * HTML_DECODE_HEADROOM_MULTIPLIER, MIN_HTML_DECODE_BYTES),
                  )
                : DEFAULT_MAX_EML_SOURCE_BYTES;
        const decoded = decodeTransferBody(body, transferEncoding, nestedCap);
        const rendered = renderMessage(decoded, depth + 1, budget);
        if (rendered) {
            acc.nestedMessages.push(rendered);
        }
        return;
    }

    const isTextPart = (ct.mimeType === 'text/plain' || ct.mimeType === 'text/html') && !disp.isAttachment;
    if (isTextPart) {
        const isHtml = ct.mimeType === 'text/html';
        const decodeCap = getPartDecodeCap(budget, isHtml);
        if (decodeCap <= 0) {
            return;
        }
        const decoded = decodeTransferBody(body, transferEncoding, decodeCap);
        const text = decodeCharset(decoded, ct.params.get('charset')).trim();
        if (!text) {
            return;
        }
        if (!isHtml) {
            acc.plainTexts.push(text);
            consumeBudget(budget, text);
        } else {
            const plain = htmlToPlainText(text);
            if (plain) {
                acc.htmlTexts.push(plain);
                consumeBudget(budget, plain);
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

function renderMessage(raw: Buffer, depth: number, budget: DecodeBudget): string {
    const { headerText } = splitHeaderAndBody(raw);
    const headers = parseHeaders(headerText);
    const acc: ExtractedBodyParts = {
        plainTexts: [],
        htmlTexts: [],
        nestedMessages: [],
        attachments: [],
    };
    collectParts(raw, depth, acc, budget);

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
