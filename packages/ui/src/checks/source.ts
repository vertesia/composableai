import { readdirSync } from 'node:fs';
import { join } from 'node:path';

export interface Finding {
    /** Relative to the root of the app. */
    file: string;
    line?: number;
    message: string;
}

const SKIPPED_FOLDERS = new Set(['node_modules', '__tests__']);

/** The source files of a folder, tests left out. */
export function listSourceFiles(folder: string, extension: RegExp): string[] {
    return readdirSync(folder, { withFileTypes: true })
        .flatMap((entry) => {
            const path = join(folder, entry.name);
            if (entry.isDirectory()) return SKIPPED_FOLDERS.has(entry.name) ? [] : listSourceFiles(path, extension);
            return extension.test(entry.name) && !/\.(test|spec)\./.test(entry.name) ? [path] : [];
        })
        .sort();
}

/** Whether the line, or the one above it, has the marker of a deliberate exception, such as `// i18n-ok: a name`. */
export function isExempt(lines: string[], line: number, marker: string): boolean {
    return [lines[line - 1], lines[line - 2]].some((text) => text?.includes(`${marker}:`));
}
