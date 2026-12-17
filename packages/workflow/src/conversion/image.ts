import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { log } from '@temporalio/activity';
import mime from 'mime';
import { tmpName } from 'tmp-promise';
import { activityCommandWindow, execActivityFile } from '../activities/media/exec.js';
import { ImageConversionError } from '../errors.js';
import { currentActivitySignal } from '../utils/activity-info.js';
import { cpuSlotEnv, withCpuSlot } from '../utils/cpu-slots.js';
import { findPrlimit } from './prlimit.js';
import { prepareSvgFonts } from './svg-fonts.js';

/**
 * The longest rsvg-convert may draw one SVG before it is killed and the rendition fails for good: an SVG that takes
 * longer takes as long at every attempt. ImageMagick's raster commands have no such limit; the activity's own deadline
 * bounds them, as it bounds every command.
 */
export const SVG_RENDER_TIMEOUT_MS = 60_000;

/** The address space rsvg-convert may use where `prlimit` can enforce it (Linux); over it, the SVG fails for good. */
export const SVG_RENDER_MAX_MEMORY_BYTES = 1024 * 1024 * 1024;

/** Bound on the output of a command kept in memory; the commands write their image to a file, not to stdout. */
const IMAGE_COMMAND_MAX_BUFFER = 1024 * 1024;

/** Output formats without an alpha channel: transparent pixels are laid on white before encoding them. */
const OPAQUE_FORMATS = new Set(['jpg', 'jpeg']);

/**
 * An ImageMagick security policy for the resize commands, added to the installed one. ImageMagick picks a decoder from
 * the content, not the declared type, and its SVG decoder (the `rsvg-convert` delegate, or the MSVG and RSVG coders
 * when built in) and its MVG and MSL coders read other files that the input names: an SVG renders files beside its
 * temporary copy in the temporary directory. Vector input is rendered by {@link renderSvg} instead, from a directory
 * that holds nothing else, so ImageMagick only ever decodes raster formats here. Policy patterns are case-sensitive.
 */
const IMAGEMAGICK_POLICY = `<policymap>
  <policy domain="delegate" rights="none" pattern="SVG" />
  <policy domain="coder" rights="none" pattern="{MSL,MVG,SVG,SVGZ,MSVG,RSVG}" />
</policymap>
`;

let policyDirectory: Promise<string> | undefined;

/**
 * A private directory holding {@link IMAGEMAGICK_POLICY} as `policy.xml`, created once per process and created again
 * if something removed it: without it ImageMagick would run with the installed policy alone.
 */
async function imageMagickPolicyDirectory(): Promise<string> {
    const current = policyDirectory;
    if (current !== undefined) {
        const existing = await current.catch(() => undefined);
        if (existing && (await fileExists(path.join(existing, 'policy.xml')))) {
            return existing;
        }
        if (policyDirectory !== current) {
            // Another resize is already creating it again.
            return policyDirectory as Promise<string>;
        }
    }
    // Assigned before any await, so resizes that start together share one directory.
    policyDirectory = (async () => {
        const directory = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'imagemagick-policy-'));
        await fs.promises.writeFile(path.join(directory, 'policy.xml'), IMAGEMAGICK_POLICY, {
            flag: 'wx',
            mode: 0o600,
        });
        return directory;
    })();
    return policyDirectory;
}

async function fileExists(file: string): Promise<boolean> {
    try {
        await fs.promises.access(file);
        return true;
    } catch {
        return false;
    }
}

/** The environment of the ImageMagick commands: one thread, and {@link IMAGEMAGICK_POLICY} over the installed policy. */
async function imageMagickEnv(): Promise<NodeJS.ProcessEnv> {
    const env = cpuSlotEnv();
    const policy = await imageMagickPolicyDirectory();
    env.MAGICK_CONFIGURE_PATH = env.MAGICK_CONFIGURE_PATH
        ? `${policy}${path.delimiter}${env.MAGICK_CONFIGURE_PATH}`
        : policy;
    return env;
}

/**
 * Run one command of a resize, in the current activity: stopped when the activity is cancelled or reaches its command
 * deadline, and after `timeoutMs` when given. A command stopped by `timeoutMs` fails the resize for good; one stopped
 * by the activity may finish at a retry. Settles only once the command has exited, so its caller can remove the files
 * it was writing.
 */
async function runImageCommand(
    command: string,
    args: string[],
    env: NodeJS.ProcessEnv,
    timeoutMs?: number,
): Promise<{ stdout: string; stderr: string }> {
    // Whichever comes first stops the command: `timeoutMs`, or the activity's deadline.
    const ownTimeoutFirst = timeoutMs !== undefined && timeoutMs <= activityTimeLeftMs();
    try {
        return await execActivityFile(command, args, {
            env,
            maxBuffer: IMAGE_COMMAND_MAX_BUFFER,
            killSignal: 'SIGKILL',
            timeout: timeoutMs,
        });
    } catch (error: unknown) {
        const killed = error instanceof Error && 'killed' in error && error.killed === true;
        if (ownTimeoutFirst && killed && !currentActivitySignal()?.aborted) {
            throw new ImageConversionError(
                `${command} did not finish within ${timeoutMs / 1000}s and was stopped`,
                error,
            );
        }
        throw error;
    }
}

/** The time commands have left before the current activity's deadline, or Infinity outside an activity. */
function activityTimeLeftMs(): number {
    return currentActivitySignal() ? activityCommandWindow().timeoutMs : Number.POSITIVE_INFINITY;
}

function isCommandExitError(error: unknown): error is Error & { code: number } {
    return error instanceof Error && 'code' in error && typeof error.code === 'number';
}

/** Whether a declared MIME type is SVG. Parameters (`; charset=utf-8`) and case are ignored. */
export function isSvgType(type: string | undefined): boolean {
    return mime.getExtension(type ?? '') === 'svg';
}

let warnedNoMemoryLimit = false;
function warnNoMemoryLimit() {
    if (!warnedNoMemoryLimit) {
        warnedNoMemoryLimit = true;
        log.warn('rsvg-convert runs without a memory limit: prlimit is not available', { platform: process.platform });
    }
}

/** An SVG copied for rsvg-convert to draw, with the fontconfig file that gives it the fonts it imports, if any. */
interface StagedSvg {
    svgPath: string;
    fontconfig?: string;
}

/**
 * Copy an SVG for rsvg-convert to draw, and fetch the Google Fonts it imports.
 *
 * rsvg-convert loads the files an SVG references (images, XInclude text, CSS) when they lie in the SVG's own directory
 * or below it, and never fetches a URL. So it reads a copy of the SVG, alone in a new private directory: an SVG can
 * then reference only itself, and still embed `data:` images. The fonts are fetched into a sibling directory, out of
 * the SVG's reach, and given to rsvg-convert through fontconfig (see {@link prepareSvgFonts}). This waits on the
 * network, so it runs before the render takes a CPU slot.
 *
 * @param directory a new, empty directory that the caller removes
 */
async function stageSvg(inputPath: string, directory: string): Promise<StagedSvg> {
    const svgDirectory = path.join(directory, 'svg');
    const svgPath = path.join(svgDirectory, 'input.svg');
    await fs.promises.mkdir(svgDirectory);
    await fs.promises.copyFile(inputPath, svgPath, fs.constants.COPYFILE_FICLONE);
    const fontconfig = await prepareSvgFonts(svgPath, path.join(directory, 'fonts'), currentActivitySignal());
    return { svgPath, fontconfig };
}

/**
 * Render a staged SVG to a PNG whose longest side is `max_hw`, whatever size the SVG declares: a vector is drawn at
 * the size asked for, never drawn small and enlarged, nor drawn huge and reduced. The PNG keeps the SVG's transparency.
 *
 * @param directory the directory the SVG was staged in, which the caller removes
 * @returns the path of the PNG, in `directory`
 */
async function renderSvg({ svgPath, fontconfig }: StagedSvg, max_hw: number, directory: string): Promise<string> {
    const pngPath = path.join(directory, 'render.png');
    const size = String(max_hw);
    const render = [
        'rsvg-convert',
        '--width',
        size,
        '--height',
        size,
        '--keep-aspect-ratio',
        '--output',
        pngPath,
        svgPath,
    ];
    const prlimit = findPrlimit();
    if (prlimit === undefined) {
        warnNoMemoryLimit();
    }
    const [command, ...args] =
        prlimit === undefined ? render : [prlimit, `--as=${SVG_RENDER_MAX_MEMORY_BYTES}`, ...render];
    log.debug(`SVG render command: ${command} ${args.join(' ')}`);
    try {
        const env = fontconfig ? { ...cpuSlotEnv(), FONTCONFIG_FILE: fontconfig } : cpuSlotEnv();
        await runImageCommand(command, args, env, SVG_RENDER_TIMEOUT_MS);
    } catch (error: unknown) {
        // Over its address-space limit rsvg-convert cannot allocate and aborts: the SVG needs more at every attempt.
        if (prlimit !== undefined && error instanceof Error && 'signal' in error && error.signal === 'SIGABRT') {
            throw new ImageConversionError(
                `rsvg-convert needs more than ${SVG_RENDER_MAX_MEMORY_BYTES / 1024 ** 3} GiB to draw this SVG`,
                error,
            );
        }
        throw error;
    }
    return pngPath;
}

export interface ImageResizerOptions {
    /**
     * The input's MIME type, as its source declares it. `image/svg+xml` is drawn at `max_hw` by rsvg-convert; any
     * other type, or none, is decoded by ImageMagick, which then refuses vector content.
     */
    inputType?: string;
}

interface FirstFrameGeometry {
    /** Stored width and height, before any EXIF orientation is applied. */
    width: number;
    height: number;
    /** Whether the frame is smaller than, or offset on, its page canvas (an optimized GIF or WebP subframe). */
    needsCanvas: boolean;
}

/**
 * Reads the geometry of the first frame. `identify -ping` reads it from the header without decoding pixels.
 */
async function readFirstFrameGeometry(inputPath: string, env: NodeJS.ProcessEnv): Promise<FirstFrameGeometry> {
    const { stdout } = await runImageCommand(
        'identify',
        ['-ping', '-format', '%W %H %w %h %X %Y', `${inputPath}[0]`],
        env,
    );
    const [pageWidth, pageHeight, width, height, offsetX, offsetY] = stdout.trim().split(/\s+/);
    return {
        width: Number.parseInt(width, 10),
        height: Number.parseInt(height, 10),
        needsCanvas:
            pageWidth !== width ||
            pageHeight !== height ||
            Number.parseInt(offsetX, 10) !== 0 ||
            Number.parseInt(offsetY, 10) !== 0,
    };
}

/**
 * The `jpeg:size` shrink-on-load hint, or undefined when the image is already small enough. Only the JPEG decoder
 * reads it; other formats ignore it.
 *
 * ImageMagick derives the decode scale from the smaller of the two ratios between the stored size and the hint, so
 * a hint with another aspect ratio than the image is limited by its short side: a square hint on a wide image
 * enlarges the decode instead of shrinking it. ImageMagick has no aspect-preserving form of this define, so scale
 * the stored size until its long side is 3 * max_hw. Rounding the short side down keeps the long side's ratio the
 * smaller one.
 */
function jpegSizeHint({ width, height }: FirstFrameGeometry, max_hw: number): string | undefined {
    const target = max_hw * 3;
    const longSide = Math.max(width, height);
    if (!(longSide > target)) {
        return undefined;
    }
    const scaled = (side: number) => Math.max(1, Math.floor((side * target) / longSide));
    return `${scaled(width)}x${scaled(height)}`;
}

/**
 * Resizes an image to a maximum height or width using ImageMagick
 * with progressive loading when supported and colorspace correction.
 *
 * A raster image is only ever reduced. An SVG (declared by `options.inputType`) is drawn by rsvg-convert with its
 * longest side at `max_hw`, enlarged or reduced. Transparent pixels are laid on white for a format without alpha
 * (JPEG); PNG and WebP keep them. ImageMagick decodes no vector format here, so an SVG that is not declared as one
 * fails rather than being drawn with access to other files.
 *
 * Every command runs in a CPU slot of the worker ({@link withCpuSlot}), one thread each, and stops with the activity.
 * Drawing an SVG is also bounded by {@link SVG_RENDER_TIMEOUT_MS} and {@link SVG_RENDER_MAX_MEMORY_BYTES}.
 *
 * @param inputPath Input file path
 * @param max_hw Maximum height or width
 * @param format Output format
 * @param progressive Enable progressive loading for supported formats (defaults to true)
 * @param colorspaceCorrection Enable colorspace correction (defaults to true), not recommended for Q8 image magick.
 * @param colorspace Colorspace to use for processing ('RGB', 'LAB', 'LUV', 'sigmoidal') (defaults to 'RGB')
 * @param options.inputType The input's MIME type, as its source declares it
 * @returns Path to the resized image
 */
export async function imageResizer(
    inputPath: string,
    max_hw: number,
    format: string,
    progressive: boolean = true,
    colorspaceCorrection: boolean = true,
    colorspace: 'RGB' | 'LAB' | 'LUV' | 'sigmoidal' = 'RGB',
    options: ImageResizerOptions = {},
): Promise<string> {
    log.debug(
        `[image-resizer] Resizing image: ${inputPath} to max_hw: ${max_hw}, format: ${format}, progressive: ${progressive}, colorspaceCorrection: ${colorspaceCorrection ? colorspace : 'disabled'}`,
    );

    const allowedFormats = ['jpg', 'jpeg', 'png', 'webp'];

    if (!format || format.trim() === '') {
        throw new Error(`Invalid format: ${format}.Supported : ${allowedFormats.join(', ')}`);
    }

    //check that max_hw is valid
    if (!Number.isInteger(max_hw) || max_hw <= 0) {
        throw new Error(`Invalid max_hw value: ${max_hw}`);
    }

    //check that inputPath exists
    // Create a temporary file
    // The caller owns the returned path and removes it, so reserve a name rather than keep a descriptor or a tmp cleanup
    // registration for it. Create the file exclusively and private (0600) before ImageMagick writes into it; this stays
    // outside the cleanup below so a failed create never removes another process's file.
    const outputPath = await tmpName({ postfix: `.${format}` });
    await (await fs.promises.open(outputPath, 'wx', 0o600)).close();
    let renderDirectory: string | undefined;
    try {
        // Check if input file exists
        if (!fs.existsSync(inputPath)) {
            throw new ImageConversionError(`Input file does not exist: ${inputPath}`);
        }
        // Validate max_hw
        if (!Number.isInteger(max_hw) || max_hw <= 0) {
            throw new Error(`Invalid max_hw value: ${max_hw}`);
        }

        // Progressive loading options
        let conversionOption = '';

        // Only add progressive option for formats that support it
        if (progressive) {
            // JPEG and some other formats support progressive loading
            const lowerFormat = format.toLowerCase();
            if (lowerFormat === 'jpg' || lowerFormat === 'jpeg') {
                conversionOption = '-interlace JPEG';
                log.debug(`Enabling interlaced ${lowerFormat.toUpperCase()} format`);
            } else if (lowerFormat === 'png') {
                conversionOption = '-interlace PNG';
                log.debug(`Enabling interlaced ${lowerFormat.toUpperCase()} format`);
            } else if (lowerFormat === 'gif') {
                conversionOption = '-interlace GIF';
                log.debug(`Enabling interlaced ${lowerFormat.toUpperCase()} format`);
            }
        }

        log.debug(`Resizing image using ImageMagick: ${inputPath} -> ${outputPath}`);

        let staged: StagedSvg | undefined;
        if (isSvgType(options.inputType)) {
            renderDirectory = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'svg-render-'));
            staged = await stageSvg(inputPath, renderDirectory);
        }

        // One CPU slot for all the commands of a resize, so a resize waits for a slot once.
        const { stderr } = await withCpuSlot(async () => {
            const command = 'convert';
            const env = await imageMagickEnv();
            const args: string[] = [];
            if (staged && renderDirectory) {
                // The render is a PNG of one frame on its own canvas, already at max_hw: no hint and no -coalesce.
                args.push(await renderSvg(staged, max_hw, renderDirectory));
            } else {
                const geometry = await readFirstFrameGeometry(inputPath, env);
                const sizeHint = jpegSizeHint(geometry, max_hw);
                if (sizeHint) {
                    args.push('-define', `jpeg:size=${sizeHint}`);
                }
                // Renditions are single images. Explicitly select the first frame so animated GIF/WebP inputs do not
                // expand into numbered sibling files while leaving the requested output path empty.
                // Keep the selector after the JPEG shrink-on-load optimization so ImageMagick can apply it while
                // decoding.
                args.push(`${inputPath}[0]`);
                // Place an optimized animation subframe on its logical canvas before resizing. Only when needed:
                // -coalesce copies the decoded frame, which can exhaust the pixel cache on a large image that already
                // fills its canvas.
                if (geometry.needsCanvas) {
                    args.push('-coalesce');
                }
            }

            // Apply EXIF orientation to pixels before stripping metadata or resizing.
            args.push('-auto-orient');

            // Remove metadata
            args.push('-strip');

            // A format without alpha would otherwise keep the color stored under transparent pixels, which is
            // usually black.
            if (OPAQUE_FORMATS.has(format.toLowerCase())) {
                args.push('-background', 'white', '-alpha', 'remove', '-alpha', 'off');
            }

            // https://usage.imagemagick.org/filter/nicolas/#downsample
            // Add colorspace correction if enabled
            if (colorspaceCorrection) {
                switch (colorspace) {
                    case 'RGB':
                        // Linear light, recommended default
                        // Convert from sRGB to linear RGB for processing
                        args.push('-colorspace', 'RGB');
                        log.debug('Using linear RGB colorspace for resize processing');
                        break;
                    case 'LAB':
                        // Perceptual linear light
                        // Use LAB colorspace which separates intensity from color
                        // Better for avoiding color clipping and distortion
                        args.push('-colorspace', 'LAB');
                        log.debug('Using LAB colorspace for resize processing');
                        break;
                    case 'LUV':
                        // Perceptual linear light
                        // Alternative to LAB with perceptually uniform color deltas
                        args.push('-colorspace', 'LUV');
                        log.debug('Using LUV colorspace for resize processing');
                        break;
                    case 'sigmoidal':
                        // Sigmoidal colorspace modification to reduce ringing artifacts
                        args.push('-colorspace', 'RGB');
                        args.push('+sigmoidal-contrast', '6.5,50%');
                        log.debug('Using sigmoidal contrast modification for resize processing');
                        break;
                }
            }

            // Resize operation
            args.push('-resize', `${max_hw}x${max_hw}>`);

            // Restore colorspace after processing
            if (colorspaceCorrection) {
                switch (colorspace) {
                    case 'RGB':
                    case 'LAB':
                    case 'LUV':
                        // Convert back to sRGB for output
                        args.push('-colorspace', 'sRGB');
                        break;
                    case 'sigmoidal':
                        // Restore from sigmoidal modification and convert to sRGB
                        args.push('-sigmoidal-contrast', '6.5,50%');
                        args.push('-colorspace', 'sRGB');
                        break;
                }
            }

            // Add progressive/interlace options
            if (conversionOption) {
                args.push(...conversionOption.split(' '));
            }

            // Output path
            args.push(outputPath);

            log.debug(`ImageMagick command: ${command} ${args.join(' ')}`);

            return runImageCommand(command, args, env);
        }, currentActivitySignal());

        if (stderr) {
            log.warn(`ImageMagick warning: ${stderr}`);
        }

        // Verify output exists and has content
        if (!fs.existsSync(outputPath) || fs.statSync(outputPath).size === 0) {
            throw new ImageConversionError(`ImageMagick conversion failed: output file not created or empty`);
        }

        return outputPath;
    } catch (error: unknown) {
        await fs.promises.rm(outputPath, { force: true }).catch((cleanupError: unknown) => {
            log.warn('Failed to clean temporary image output after conversion failure', { cleanupError });
        });

        // No log here: the thrown error carries the message and the caller logs it with its context.
        const errorMessage = error instanceof Error ? error.message : String(error);

        if (error instanceof ImageConversionError) {
            throw error;
        }

        if (!isCommandExitError(error)) {
            throw error;
        }

        throw new ImageConversionError(`Image conversion failed: ${errorMessage}`, error);
    } finally {
        if (renderDirectory) {
            await fs.promises.rm(renderDirectory, { recursive: true, force: true }).catch((cleanupError: unknown) => {
                log.warn('Failed to remove the temporary SVG render', { cleanupError });
            });
        }
    }
}
