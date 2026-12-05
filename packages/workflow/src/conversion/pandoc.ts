import fs, { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as activity from '@temporalio/activity';
import pLimit from 'p-limit';
import { compactHtmlBeforePandoc } from './compact-html.js';
import { type ConvertOptions, convertWithTool } from './convert-with-tool.js';

const pandocLimit = pLimit(1);

function currentCancellationSignal(): AbortSignal | undefined {
    try {
        return activity.Context?.current?.()?.cancellationSignal;
    } catch {
        return undefined;
    }
}

function getCompactHtmlFilterPath(): string {
    const colocatedPath = fileURLToPath(new URL('./compact-html.lua', import.meta.url));
    if (existsSync(colocatedPath)) {
        return colocatedPath;
    }

    // Activity bundles inline this module, so resolve the installed package before locating its adjacent asset.
    const packageEntryPath = createRequire(import.meta.url).resolve('@vertesia/workflow');
    const installedPath = join(dirname(packageEntryPath), 'conversion', 'compact-html.lua');
    if (existsSync(installedPath)) {
        return installedPath;
    }

    throw new Error('Pandoc HTML compaction filter is missing from the runtime package');
}

/**
 * Convert a document to markdown with pandoc.
 *
 * @param file the document, or the path of a document file, which keeps a large document out of memory
 * @param fromFormat the pandoc input format of the document (e.g. `html`, `odt`, `rtf`)
 * @param options bound on the text read back
 *
 * `--sandbox` keeps the conversion to the document's own contents: pandoc otherwise fetches what a document references.
 * Concurrency is capped to 1 via `pLimit(1)` to bound memory usage across concurrent activities, and HTML inputs are
 * compacted before pandoc builds its AST.
 */
export function markdownWithPandoc(
    file: Buffer | string,
    fromFormat: string,
    options?: Pick<ConvertOptions, 'maxOutputBytes'>,
): Promise<string> {
    return pandocLimit(async () => {
        currentCancellationSignal()?.throwIfAborted();
        const input =
            fromFormat === 'html'
                ? compactHtmlBeforePandoc(typeof file === 'string' ? await fs.promises.readFile(file) : file)
                : file;
        return convertWithTool(
            'pandoc',
            input,
            fromFormat,
            'md',
            (inputFile, outputFile) => {
                const args = ['--sandbox', '-f', fromFormat, '-t', 'markdown'];
                if (fromFormat === 'html') {
                    args.push(`--lua-filter=${getCompactHtmlFilterPath()}`);
                }
                args.push('-o', outputFile, inputFile);
                return args;
            },
            options,
        );
    });
}
