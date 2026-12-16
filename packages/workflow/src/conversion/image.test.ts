import { type ExecFileOptions, exec, execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { dir } from 'tmp-promise';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';

// Mock Temporal activity context
vi.mock('@temporalio/activity', () => ({
    log: {
        debug: vi.fn(),
        info: vi.fn(),
        warn: vi.fn(),
        error: vi.fn(),
    },
}));

// Record the arguments of every promisified `convert` call, then run the real command.
const { convertCalls, imageMagick, rsvg, prlimitPath } = vi.hoisted(() => ({
    convertCalls: [] as string[][],
    // rsvg-convert calls, with their options; `stall` replaces the next call with a command that outlives `timeout`.
    rsvg: {
        calls: [] as Array<{
            args: string[];
            options: ExecFileOptions;
            prefix: string[];
            // The fontconfig file given and the fonts it adds, as they were while rsvg-convert ran.
            fonts?: { config: string; files: string[] };
        }>,
        stall: undefined as { timeout: number } | undefined,
        // Replaces the next call with a command that aborts, as rsvg-convert does over its address-space limit.
        abort: false,
    },
    // The prlimit the SVG render is wrapped in, or undefined for none (the default off Linux).
    prlimitPath: { value: undefined as string | undefined },
    // ImageMagick commands running now, the most that ever ran at once, and the thread limit each one was given.
    imageMagick: { running: 0, highWater: 0, threadLimits: [] as Array<string | undefined> },
}));
vi.mock('node:child_process', async (importOriginal) => {
    const actual = await importOriginal<typeof import('node:child_process')>();
    const { promisify } = await import('node:util');
    const { readFileSync, readdirSync } = await import('node:fs');
    const { dirname, join } = await import('node:path');
    const execFileAsync = promisify(actual.execFile);
    function execFile(this: unknown, ...args: unknown[]) {
        return Reflect.apply(actual.execFile, this, args);
    }
    execFile[promisify.custom] = (file: string, args: readonly string[] = [], options: ExecFileOptions = {}) => {
        if (file === 'convert') {
            convertCalls.push([...args]);
        }
        // rsvg-convert, run alone or under `prlimit --as=<bytes> rsvg-convert ...`.
        const rsvgAt = file === 'rsvg-convert' ? -1 : file === prlimitPath.value ? args.indexOf('rsvg-convert') : -2;
        if (rsvgAt >= -1) {
            const config = options.env?.FONTCONFIG_FILE;
            const fonts = config
                ? {
                      config: readFileSync(config, 'utf8'),
                      files: readdirSync(join(dirname(config), 'fonts')).sort(),
                  }
                : undefined;
            rsvg.calls.push({
                args: args.slice(rsvgAt + 1),
                options,
                prefix: args.slice(0, Math.max(0, rsvgAt)),
                fonts,
            });
            if (rsvg.stall) {
                const { timeout } = rsvg.stall;
                rsvg.stall = undefined;
                return execFileAsync('sleep', ['30'], { ...options, timeout });
            }
            if (rsvg.abort) {
                rsvg.abort = false;
                return execFileAsync('sh', ['-c', 'kill -ABRT $$'], options);
            }
        }
        if (file !== 'convert' && file !== 'identify') {
            return execFileAsync(file, args, options);
        }
        imageMagick.running++;
        imageMagick.highWater = Math.max(imageMagick.highWater, imageMagick.running);
        imageMagick.threadLimits.push(options.env?.MAGICK_THREAD_LIMIT);
        // Keep the child on the promise, as promisify(execFile) does.
        const execution = execFileAsync(file, args, options);
        return Object.assign(
            execution.finally(() => imageMagick.running--),
            { child: execution.child },
        );
    };
    return { ...actual, execFile };
});

vi.mock('./prlimit.js', () => ({ findPrlimit: () => prlimitPath.value }));

// Import after mocking
import { imageResizer, isSvgType, SVG_RENDER_MAX_MEMORY_BYTES, SVG_RENDER_TIMEOUT_MS } from '../conversion/image.js';
import { CPU_SLOTS_ENV } from '../utils/cpu-slots.js';

const execAsync = promisify(exec);
const execFileAsync = promisify(execFile);

const animatedRenditionCases = [
    { sourceFormat: 'GIF', sourceFile: 'animated.gif' },
    { sourceFormat: 'WebP', sourceFile: 'animated.webp' },
] as const;
const outputFormats = ['jpeg', 'png', 'webp'] as const;
// The `jpeg:size` hint must fit the stored aspect ratio: a square hint on a wide image enlarges the decode instead of
// shrinking it. No hint when the long side is already within 3 * max_hw. Resized with max_hw = 100.
const shrinkOnLoadCases = [
    { name: 'a wide JPEG', source: '3000x100.jpg', hint: 'jpeg:size=300x10', output: '100 3' },
    { name: 'a tall JPEG', source: '100x3000.jpg', hint: 'jpeg:size=10x300', output: '3 100' },
    { name: 'a JPEG with an uneven short side', source: '2400x100.jpg', hint: 'jpeg:size=300x12', output: '100 4' },
    { name: 'a square JPEG', source: '1000x1000.jpg', hint: 'jpeg:size=300x300', output: '100 100' },
    { name: 'a JPEG just over 3 * max_hw', source: '301x200.jpg', hint: 'jpeg:size=300x199', output: '100 66' },
    { name: 'a JPEG at 3 * max_hw', source: '300x200.jpg', hint: undefined, output: '100 67' },
    { name: 'a JPEG smaller than max_hw', source: '50x40.jpg', hint: undefined, output: '50 40' },
    // The hint applies to the stored pixels, before -auto-orient turns them upright.
    {
        name: 'a wide JPEG rotated by EXIF',
        source: '3000x100.jpg',
        rotated: true,
        hint: 'jpeg:size=300x10',
        output: '3 100',
    },
] as const;

function shrinkOnLoadFile(testCase: (typeof shrinkOnLoadCases)[number]): string {
    return 'rotated' in testCase ? `rotated-${testCase.source}` : testCase.source;
}

function restoreEnv(name: string, value: string | undefined): void {
    if (value === undefined) {
        delete process.env[name];
    } else {
        process.env[name] = value;
    }
}

let animatedFixturesDir: string;
let cleanupAnimatedFixtures: (() => Promise<void>) | undefined;

beforeAll(async () => {
    const fixtureDir = await dir({ unsafeCleanup: true });
    animatedFixturesDir = fixtureDir.path;
    cleanupAnimatedFixtures = fixtureDir.cleanup;

    // Animated WebP requires a consistent canvas size in ImageMagick 6, which is used by CI.
    const sourceArgs = ['-delay', '10', '-size', '24x12', 'xc:red', 'xc:blue', '-loop', '0'];

    await Promise.all(
        animatedRenditionCases.map(({ sourceFile }) =>
            execFileAsync('convert', [...sourceArgs, path.join(animatedFixturesDir, sourceFile)]),
        ),
    );
    await execFileAsync('convert', [
        '-size',
        '10x10',
        'xc:red',
        '-set',
        'page',
        '40x20+5+5',
        '-delay',
        '10',
        '-size',
        '40x20',
        'xc:blue',
        '-loop',
        '0',
        path.join(animatedFixturesDir, 'optimized.gif'),
    ]);
    await fs.promises.writeFile(path.join(animatedFixturesDir, 'not-an-image.xml'), '<document />');
    await Promise.all(
        shrinkOnLoadCases.map((testCase) => {
            const size = path.parse(testCase.source).name;
            const outputPath = path.join(animatedFixturesDir, shrinkOnLoadFile(testCase));
            // Stretching the EXIF fixture keeps its Orientation=6 tag.
            const source =
                'rotated' in testCase
                    ? [path.join(__dirname, '../../fixtures', 'synthetic-exif-righttop.jpg'), '-resize', `${size}!`]
                    : ['-size', size, 'gradient:red-blue'];
            return execFileAsync('convert', [...source, outputPath]);
        }),
    );
});

afterAll(async () => {
    await cleanupAnimatedFixtures?.();
});

describe('ImageMagick image resizing', () => {
    test('should resize an image to a maximum height or width using ImageMagick', async () => {
        const max_hw = 1596;
        const format = 'jpeg';
        const inputImagePath = path.join(__dirname, '../../fixtures', 'cat-picture.jpg');

        // Make sure the input file exists
        expect(fs.existsSync(inputImagePath)).toBe(true);

        // Call the imageResizer function with a file path
        const resizedImagePath = await imageResizer(inputImagePath, max_hw, format);

        // Make sure the output file exists
        expect(fs.existsSync(resizedImagePath)).toBe(true);

        // Use ImageMagick identify to get metadata about the resized image
        const { stdout } = await execAsync(`identify -format "%w %h %m" "${resizedImagePath}"`);
        const [width, height, imageFormat] = stdout.trim().split(' ');

        console.log({ width, height, imageFormat });

        // Check dimensions
        expect(parseInt(width, 10)).to.be.lessThanOrEqual(max_hw);
        expect(parseInt(height, 10)).to.be.lessThanOrEqual(max_hw);

        // Check format (JPEG)
        expect(imageFormat.toLowerCase()).to.equal('jpeg');
        fs.rmSync(resizedImagePath);
    });

    test('should create the output file readable by its owner only', async () => {
        const inputImagePath = path.join(__dirname, '../../fixtures', 'cat-picture.jpg');

        const output = await imageResizer(inputImagePath, 64, 'png');

        expect(fs.statSync(output).mode & 0o777).toBe(0o600);
        fs.rmSync(output);
    });

    test('should leave no descriptor open on the returned output file', async () => {
        const inputImagePath = path.join(__dirname, '../../fixtures', 'cat-picture.jpg');
        // /dev/fd lists this process's open descriptors on both Linux and macOS.
        const before = fs.readdirSync('/dev/fd').length;

        const outputs: string[] = [];
        for (let i = 0; i < 5; i++) {
            outputs.push(await imageResizer(inputImagePath, 64, 'png'));
        }

        expect(fs.readdirSync('/dev/fd').length).toBe(before);
        for (const output of outputs) {
            fs.rmSync(output);
        }
    });

    test('should throw an error for non-existent input file', async () => {
        const max_hw = 1596;
        const format = 'jpeg';
        const nonExistentPath = path.join(__dirname, 'non-existent-image.jpg');

        // Verify file doesn't exist
        expect(fs.existsSync(nonExistentPath)).toBe(false);

        // Expect the function to throw an error
        await expect(imageResizer(nonExistentPath, max_hw, format)).rejects.toThrow('Input file does not exist');
    });

    test('should throw error with empty format', async () => {
        const max_hw = 1596;
        const format = '';
        const inputImagePath = path.join(__dirname, '../../fixtures', 'cat-picture.jpg');

        // Test for empty format validation
        await expect(imageResizer(inputImagePath, max_hw, format)).rejects.toThrow('Invalid format');
    });

    test('should create progressive/interlaced image when enabled', async () => {
        const max_hw = 800;
        const format = 'jpeg';
        const inputImagePath = path.join(__dirname, '../../fixtures', 'cat-picture.jpg');

        // Make sure the input file exists
        expect(fs.existsSync(inputImagePath)).toBe(true);

        // Call the imageResizer function with progressive=true
        const resizedImagePath = await imageResizer(inputImagePath, max_hw, format, true);

        // Make sure the output file exists
        expect(fs.existsSync(resizedImagePath)).toBe(true);

        // Use ImageMagick identify to check if the image is interlaced
        const { stdout } = await execAsync(`identify -format "%[interlace]" "${resizedImagePath}"`);
        const interlaceMode = stdout.trim();

        console.log({ interlaceMode });

        // Check that interlace is enabled (should be 'JPEG' or 'Line' for progressive JPEG)
        expect(['JPEG', 'Line', 'Plane']).to.include(interlaceMode);
    });

    test('should create non-interlaced image when progressive is disabled', async () => {
        const max_hw = 800;
        const format = 'jpeg';
        const inputImagePath = path.join(__dirname, '../../fixtures', 'cat-picture.jpg');

        // Make sure the input file exists
        expect(fs.existsSync(inputImagePath)).toBe(true);

        // Call the imageResizer function with progressive=false
        const resizedImagePath = await imageResizer(inputImagePath, max_hw, format, false);

        // Make sure the output file exists
        expect(fs.existsSync(resizedImagePath)).toBe(true);

        // Use ImageMagick identify to check if the image is interlaced
        const { stdout } = await execAsync(`identify -format "%[interlace]" "${resizedImagePath}"`);
        const interlaceMode = stdout.trim().toLowerCase();

        console.log({ interlaceMode });

        // Check that interlace is disabled (should be 'none' or empty string)
        expect(['none', '']).to.include(interlaceMode);
    });

    test('should apply EXIF orientation before resizing and stripping metadata', async () => {
        const max_hw = 100;
        const format = 'jpeg';
        const inputImagePath = path.join(__dirname, '../../fixtures', 'synthetic-exif-righttop.jpg');

        // Generated from synthetic pixels with only EXIF Orientation=6 added.
        const { stdout: sourceStdout } = await execAsync(`identify -format "%w %h %[orientation]" "${inputImagePath}"`);
        const [sourceWidth, sourceHeight, sourceOrientation] = sourceStdout.trim().split(' ');
        expect(parseInt(sourceWidth, 10)).to.equal(120);
        expect(parseInt(sourceHeight, 10)).to.equal(180);
        expect(sourceOrientation).to.equal('RightTop');

        const resizedImagePath = await imageResizer(inputImagePath, max_hw, format);

        expect(fs.existsSync(resizedImagePath)).toBe(true);

        const { stdout } = await execAsync(`identify -format "%w %h %[orientation]" "${resizedImagePath}"`);
        const [width, height, orientation] = stdout.trim().split(' ');

        expect(parseInt(width, 10)).to.equal(100);
        expect(parseInt(height, 10)).to.equal(67);
        expect(['Undefined', 'TopLeft']).to.include(orientation);
    });

    test.each(
        animatedRenditionCases.flatMap(({ sourceFormat, sourceFile }) =>
            outputFormats.map((outputFormat) => ({ outputFormat, sourceFile, sourceFormat })),
        ),
    )('should render the first frame of animated $sourceFormat as one $outputFormat image', async (testCase) => {
        const maxHw = 16;
        const inputImagePath = path.join(animatedFixturesDir, testCase.sourceFile);
        const resizedImagePath = await imageResizer(inputImagePath, maxHw, testCase.outputFormat);

        try {
            expect(fs.statSync(resizedImagePath).size).toBeGreaterThan(0);

            const { stdout } = await execFileAsync('identify', ['-format', '%m %w %h %n', resizedImagePath]);
            const [imageFormat, width, height, frameCount] = stdout.trim().split(' ');

            expect(imageFormat.toLowerCase()).toBe(testCase.outputFormat);
            expect(parseInt(width, 10)).toBeLessThanOrEqual(maxHw);
            expect(parseInt(height, 10)).toBeLessThanOrEqual(maxHw);
            expect(parseInt(frameCount, 10)).toBe(1);
        } finally {
            await fs.promises.unlink(resizedImagePath);
        }
    });

    test('should render an optimized GIF first frame on its logical canvas', async () => {
        const resizedImagePath = await imageResizer(path.join(animatedFixturesDir, 'optimized.gif'), 20, 'png');

        try {
            const { stdout } = await execFileAsync('identify', ['-format', '%w %h %n', resizedImagePath]);
            expect(stdout.trim()).toBe('20 10 1');

            const { stdout: isRedDominant } = await execFileAsync('convert', [
                resizedImagePath,
                '-format',
                '%[fx:mean.r>mean.b]',
                'info:',
            ]);
            expect(isRedDominant.trim()).toBe('1');
        } finally {
            await fs.promises.unlink(resizedImagePath);
        }
    });

    test.each([
        {
            name: 'an optimized GIF subframe',
            file: () => path.join(animatedFixturesDir, 'optimized.gif'),
            coalesce: true,
        },
        {
            name: 'a full-canvas animated GIF',
            file: () => path.join(animatedFixturesDir, 'animated.gif'),
            coalesce: false,
        },
        { name: 'a JPEG', file: () => path.join(__dirname, '../../fixtures', 'cat-picture.jpg'), coalesce: false },
    ])('should coalesce $name only when the first frame does not fill its canvas', async ({ file, coalesce }) => {
        const inputImagePath = file();
        convertCalls.length = 0;
        const resizedImagePath = await imageResizer(inputImagePath, 20, 'png');

        try {
            const resizeArgs = convertCalls.find((args) => args.includes(resizedImagePath));
            expect(resizeArgs).toBeDefined();
            expect(resizeArgs?.includes('-coalesce')).toBe(coalesce);
        } finally {
            await fs.promises.unlink(resizedImagePath);
        }
    });

    test.each(shrinkOnLoadCases)(
        'should size the shrink-on-load hint of $name to its aspect ratio',
        async (testCase) => {
            // Below the 6000x200 decode that a square 300x300 hint causes on a 3000x100 image, either way round.
            const originalLimits = { width: process.env.MAGICK_WIDTH_LIMIT, height: process.env.MAGICK_HEIGHT_LIMIT };
            process.env.MAGICK_WIDTH_LIMIT = '4000';
            process.env.MAGICK_HEIGHT_LIMIT = '4000';
            convertCalls.length = 0;

            try {
                const inputImagePath = path.join(animatedFixturesDir, shrinkOnLoadFile(testCase));
                const resizedImagePath = await imageResizer(inputImagePath, 100, 'jpeg');
                try {
                    const resizeArgs = convertCalls.find((args) => args.includes(resizedImagePath));
                    expect(resizeArgs?.filter((arg) => arg.startsWith('jpeg:size='))).toEqual(
                        testCase.hint ? [testCase.hint] : [],
                    );

                    const { stdout } = await execFileAsync('identify', ['-format', '%w %h', resizedImagePath]);
                    expect(stdout.trim()).toBe(testCase.output);
                } finally {
                    await fs.promises.unlink(resizedImagePath);
                }
            } finally {
                restoreEnv('MAGICK_WIDTH_LIMIT', originalLimits.width);
                restoreEnv('MAGICK_HEIGHT_LIMIT', originalLimits.height);
            }
        },
    );

    test('should preserve a retryable process failure when ImageMagick cannot start', async () => {
        const originalPath = process.env.PATH;
        process.env.PATH = animatedFixturesDir;

        try {
            await expect(imageResizer(path.join(animatedFixturesDir, 'animated.gif'), 16, 'png')).rejects.toMatchObject(
                { code: 'ENOENT' },
            );
        } finally {
            process.env.PATH = originalPath;
        }
    });

    test('should classify invalid image data as a permanent conversion failure', async () => {
        const inputImagePath = path.join(animatedFixturesDir, 'not-an-image.xml');

        await expect(imageResizer(inputImagePath, 16, 'jpeg')).rejects.toMatchObject({
            type: 'ImageConversionError',
            nonRetryable: true,
        });
    });

    test('should run its ImageMagick commands in the shared CPU slots, one thread each', async () => {
        const previous = process.env[CPU_SLOTS_ENV];
        process.env[CPU_SLOTS_ENV] = '2';
        imageMagick.highWater = 0;
        imageMagick.threadLimits.length = 0;
        try {
            const inputImagePath = path.join(__dirname, '../../fixtures', 'cat-picture.jpg');
            // Two uploads of 4 pages at once, as two activities would.
            const outputs = await Promise.all(
                Array.from({ length: 8 }, () => imageResizer(inputImagePath, 64, 'jpeg')),
            );
            for (const output of outputs) {
                fs.rmSync(output);
            }
            expect(imageMagick.highWater).toBe(2);
            expect(imageMagick.threadLimits.length).toBe(16); // identify and convert for each image
            expect(new Set(imageMagick.threadLimits)).toEqual(new Set(['1']));
        } finally {
            if (previous === undefined) {
                delete process.env[CPU_SLOTS_ENV];
            } else {
                process.env[CPU_SLOTS_ENV] = previous;
            }
        }
    });
});

/** Width, height, format, and the sRGB color of each listed pixel of an image, as ImageMagick reports them. */
async function describeImage(file: string, pixels: Array<[number, number]> = []) {
    const format = ['%w %h %m', ...pixels.map(([x, y]) => `%[pixel:p{${x},${y}}]`)].join('|');
    const { stdout } = await execFileAsync('identify', ['-format', format, `${file}[0]`]);
    const [size, ...colors] = stdout.trim().split('|');
    const [width, height, imageFormat] = size.split(' ');
    return { width: Number(width), height: Number(height), format: imageFormat, colors };
}

const WHITE = /^(srgb\(255,255,255\)|gray\(255\)|white)$/;

describe('Vector and transparent renditions', () => {
    let fixtures: string;
    let cleanupFixtures: (() => Promise<void>) | undefined;
    let tempDirectory: string;
    let originalTmpdir: string | undefined;

    const svg = (name: string, body: string) => {
        const file = path.join(fixtures, name);
        fs.writeFileSync(file, body);
        return file;
    };

    beforeAll(async () => {
        const fixtureDir = await dir({ unsafeCleanup: true });
        fixtures = fixtureDir.path;
        cleanupFixtures = fixtureDir.cleanup;
        // A transparent PNG: a red disc on nothing.
        await execFileAsync('convert', [
            '-size',
            '40x40',
            'xc:none',
            '-fill',
            'red',
            '-draw',
            'circle 20,20 20,8',
            path.join(fixtures, 'transparent.png'),
        ]);
        // A file an SVG could name: a solid red square next to the SVG.
        await execFileAsync('convert', ['-size', '40x40', 'xc:red', path.join(fixtures, 'sibling.png')]);
    });

    afterAll(async () => {
        await cleanupFixtures?.();
    });

    // Each test gets its own temporary directory, so leftovers can be counted.
    beforeEach(async () => {
        originalTmpdir = process.env.TMPDIR;
        tempDirectory = await fs.promises.mkdtemp(path.join(fixtures, 'tmp-'));
        process.env.TMPDIR = tempDirectory;
        rsvg.calls.length = 0;
    });

    afterEach(() => {
        restoreEnv('TMPDIR', originalTmpdir);
    });

    /** What the resizes left in the temporary directory, but the ImageMagick policy and the outputs named. */
    const leftovers = (...outputs: string[]) =>
        fs
            .readdirSync(tempDirectory)
            .filter((name) => !name.startsWith('imagemagick-policy-'))
            .filter((name) => !outputs.some((output) => path.basename(output) === name));

    test('recognizes the SVG MIME type whatever its case and parameters', () => {
        expect(isSvgType('image/svg+xml')).toBe(true);
        expect(isSvgType('IMAGE/SVG+XML; charset=utf-8')).toBe(true);
        expect(isSvgType('image/png')).toBe(false);
        expect(isSvgType(undefined)).toBe(false);
    });

    test('draws a small SVG at max_hw, on white for JPEG, in one rsvg-convert run', async () => {
        const input = svg(
            'icon.svg',
            '<svg xmlns="http://www.w3.org/2000/svg" width="48" height="24"><circle cx="12" cy="12" r="10"/></svg>',
        );

        const output = await imageResizer(input, 200, 'jpeg', true, true, 'RGB', { inputType: 'image/svg+xml' });

        const image = await describeImage(output, [
            [199, 0],
            [50, 50],
        ]);
        expect(image).toMatchObject({ width: 200, height: 100, format: 'JPEG' });
        // A corner outside the disc is white, not the black of unflattened transparency; the disc is black.
        expect(image.colors[0]).toMatch(WHITE);
        expect(image.colors[1]).not.toMatch(WHITE);
        expect(rsvg.calls).toHaveLength(1);
        expect(rsvg.calls[0].args.slice(0, 5)).toEqual(['--width', '200', '--height', '200', '--keep-aspect-ratio']);
        expect(rsvg.calls[0].options).toMatchObject({ timeout: SVG_RENDER_TIMEOUT_MS, killSignal: 'SIGKILL' });
        expect(leftovers(output)).toEqual([]);
        fs.rmSync(output);
    });

    test('draws an SVG that declares a size over 32767 pixels at max_hw', async () => {
        const input = svg(
            'huge.svg',
            '<svg xmlns="http://www.w3.org/2000/svg" width="100000" height="50000" viewBox="0 0 2 1">' +
                '<rect width="2" height="1" fill="green"/></svg>',
        );

        const output = await imageResizer(input, 300, 'jpeg', true, true, 'RGB', { inputType: 'image/svg+xml' });

        expect(await describeImage(output)).toMatchObject({ width: 300, height: 150 });
        fs.rmSync(output);
    });

    test('keeps the transparency of an SVG in a PNG', async () => {
        const input = svg(
            'dot.svg',
            '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><circle cx="5" cy="5" r="2"/></svg>',
        );

        const output = await imageResizer(input, 50, 'png', false, false, 'RGB', { inputType: 'image/svg+xml' });

        const { stdout } = await execFileAsync('identify', ['-format', '%[fx:p{0,0}.a]', output]);
        expect(Number(stdout)).toBe(0);
        fs.rmSync(output);
    });

    test('lays a transparent raster on white for JPEG, and keeps it transparent in PNG', async () => {
        const input = path.join(fixtures, 'transparent.png');

        const jpeg = await imageResizer(input, 40, 'jpeg');
        expect((await describeImage(jpeg, [[0, 0]])).colors[0]).toMatch(WHITE);

        const png = await imageResizer(input, 40, 'png', false, false);
        const { stdout } = await execFileAsync('identify', ['-format', '%[fx:p{0,0}.a]', png]);
        expect(Number(stdout)).toBe(0);
        fs.rmSync(jpeg);
        fs.rmSync(png);
    });

    test("gives rsvg-convert the Google Fonts an SVG imports, out of the SVG's reach, and removes them", async () => {
        const css = 'https://fonts.googleapis.com/css2?family=Lobster';
        const ttf = 'https://fonts.gstatic.com/s/lobster/v32/lobster.ttf';
        const fetchMock = vi.fn<typeof fetch>(async (input) =>
            String(input) === css
                ? new Response(`@font-face { font-family: 'Lobster'; src: url(${ttf}) format('truetype'); }`)
                : new Response(new Uint8Array([0, 1, 0, 0])),
        );
        vi.stubGlobal('fetch', fetchMock);
        try {
            const input = svg(
                'fonts.svg',
                `<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20"><style>@import url("${css}");` +
                    ' text { font-family: Lobster; }</style><text y="15">Hi</text></svg>',
            );
            // A system configuration for the render's to extend, wherever the tests run.
            const systemConfig = path.join(path.dirname(input), 'system-fonts.conf');
            fs.writeFileSync(systemConfig, '<fontconfig/>');
            vi.stubEnv('FONTCONFIG_FILE', systemConfig);

            const output = await imageResizer(input, 40, 'png', false, false, 'RGB', { inputType: 'image/svg+xml' });

            expect(fetchMock.mock.calls.map(([url]) => String(url))).toEqual([css, ttf]);
            const [call] = rsvg.calls;
            expect(call.fonts?.files).toEqual(['font-0.ttf']);
            const svgPath = call.args.at(-1) as string;
            expect(call.fonts?.config).toContain(
                `<dir>${path.join(path.dirname(path.dirname(svgPath)), 'fonts')}</dir>`,
            );
            expect(path.basename(path.dirname(svgPath))).toBe('svg');
            expect(leftovers(output)).toEqual([]);
            fs.rmSync(output);
        } finally {
            vi.unstubAllGlobals();
            vi.unstubAllEnvs();
        }
    });

    test('gives no fontconfig file for an SVG that imports no Google font', async () => {
        const input = svg('plain.svg', '<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"><rect/></svg>');
        const output = await imageResizer(input, 4, 'png', false, false, 'RGB', { inputType: 'image/svg+xml' });
        expect(rsvg.calls[0].options.env?.FONTCONFIG_FILE).toBeUndefined();
        fs.rmSync(output);
    });

    test('never draws a file the SVG names', async () => {
        // Relative to the SVG, and by absolute path: rsvg-convert would load both from the SVG's own directory.
        const input = svg(
            'refs.svg',
            '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xi="http://www.w3.org/2001/XInclude"' +
                ' width="80" height="40">' +
                '<rect width="80" height="40" fill="white"/>' +
                '<image href="sibling.png" width="40" height="40"/>' +
                `<image href="file://${path.join(fixtures, 'sibling.png')}" x="40" width="40" height="40"/>` +
                '<text y="30"><xi:include href="sibling.png" parse="text"/></text></svg>',
        );

        const output = await imageResizer(input, 80, 'png', false, false, 'RGB', { inputType: 'image/svg+xml' });

        const image = await describeImage(output, [
            [20, 20],
            [60, 20],
        ]);
        expect(image.colors).toEqual([expect.stringMatching(WHITE), expect.stringMatching(WHITE)]);
        fs.rmSync(output);
    });

    test('refuses an SVG that is not declared as one, rather than letting ImageMagick draw it', async () => {
        const input = svg(
            'undeclared.svg',
            '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40">' +
                '<rect width="40" height="40" fill="red"/></svg>',
        );

        await expect(
            imageResizer(input, 40, 'png', false, false, 'RGB', { inputType: 'image/png' }),
        ).rejects.toMatchObject({
            type: 'ImageConversionError',
            nonRetryable: true,
        });
        expect(rsvg.calls).toEqual([]);
        expect(leftovers()).toEqual([]);
    });

    test('fails for good when a command outlives its timeout, and removes its files', async () => {
        const input = svg('slow.svg', '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>');
        rsvg.stall = { timeout: 200 };

        await expect(
            imageResizer(input, 40, 'jpeg', true, true, 'RGB', { inputType: 'image/svg+xml' }),
        ).rejects.toMatchObject({
            type: 'ImageConversionError',
            nonRetryable: true,
            message: expect.stringContaining('did not finish'),
        });
        expect(leftovers()).toEqual([]);
    });

    test('fails for good on an SVG rsvg-convert cannot read, and removes its files', async () => {
        const input = svg('broken.svg', '<svg');

        await expect(
            imageResizer(input, 40, 'jpeg', true, true, 'RGB', { inputType: 'image/svg+xml' }),
        ).rejects.toMatchObject({ type: 'ImageConversionError', nonRetryable: true });
        expect(leftovers()).toEqual([]);
    });

    test('draws an SVG under its memory limit where prlimit can enforce one, and fails for good over it', async () => {
        const input = svg('big.svg', '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>');
        // A stand-in that runs what it is given, so the render itself still happens.
        const fakePrlimit = path.join(fixtures, 'prlimit');
        fs.writeFileSync(fakePrlimit, '#!/bin/sh\nshift\nexec "$@"\n', { mode: 0o755 });
        prlimitPath.value = fakePrlimit;
        try {
            const output = await imageResizer(input, 20, 'jpeg', true, true, 'RGB', { inputType: 'image/svg+xml' });
            expect(rsvg.calls[0].prefix).toEqual([`--as=${SVG_RENDER_MAX_MEMORY_BYTES}`]);
            fs.rmSync(output);

            rsvg.abort = true;
            await expect(
                imageResizer(input, 20, 'jpeg', true, true, 'RGB', { inputType: 'image/svg+xml' }),
            ).rejects.toMatchObject({
                type: 'ImageConversionError',
                nonRetryable: true,
                message: expect.stringContaining('GiB'),
            });
            expect(leftovers()).toEqual([]);
        } finally {
            prlimitPath.value = undefined;
        }
    });
});
