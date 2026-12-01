import { quote } from 'shell-quote';

/**
 * Whether a command prints its readable lines on stdout rather than JSON: only in a terminal, and not with `--json`.
 * Piped or redirected, stdout carries the JSON the command always printed, so a script that reads it keeps working.
 */
export function isReadableOutput(options: { json?: boolean } = {}, stdout: { isTTY?: boolean } = process.stdout) {
    return options.json !== true && stdout.isTTY === true;
}

/**
 * Print lines that explain a result or say what to do next: on stdout where the command prints readable lines, and
 * on stderr where stdout carries JSON, so a reader of both streams still gets them and stdout stays parseable.
 */
export function printNotes(options: { json?: boolean }, lines: readonly string[]) {
    if (!lines.length) return;
    if (isReadableOutput(options)) console.log(lines.join('\n'));
    else console.error(lines.join('\n'));
}

/**
 * Print a command's result: its readable lines in a terminal; otherwise exactly `json` on stdout, and the readable
 * lines on stderr.
 */
export function printResult(options: { json?: boolean }, json: unknown, lines: readonly string[]) {
    if (!isReadableOutput(options)) console.log(JSON.stringify(json, null, 2));
    printNotes(options, lines);
}

/** A value as one word of a printed command, quoted so a POSIX shell passes it as it is (`$`, backquotes, `!`). */
export function shellWord(value: string): string {
    return quote([value]);
}
