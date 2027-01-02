import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { MockActivityEnvironment } from '@temporalio/testing';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { getVideoMetadata as getThumbnailVideoMetadata } from '../renditions/generateVideoRendition.js';
import { execActivityFile } from './exec.js';
import { generateRenditionWithDimensions, generateScreenshot, getVideoMetadata } from './video.js';
import type { VideoInput, VideoStreamDimensions } from './videoSource.js';

vi.mock('@temporalio/activity', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@temporalio/activity')>()),
    log: { debug: vi.fn(), error: vi.fn(), info: vi.fn(), warn: vi.fn() },
}));
// The metadata tests give ffprobe's output; the others run the real ffmpeg and ffprobe.
vi.mock('./exec.js', async (importOriginal) => {
    const actual = await importOriginal<typeof import('./exec.js')>();
    return { ...actual, execActivityFile: vi.fn(actual.execActivityFile) };
});

describe('video metadata dimensions', () => {
    afterEach(() => {
        vi.mocked(execActivityFile).mockReset();
    });

    const rotated = (rotation: number): VideoStreamDimensions => ({
        // The rotation is not always in the first entry.
        side_data_list: [{}, { rotation }],
    });

    it.each<[string, VideoStreamDimensions, { width: number; height: number }]>([
        ['no rotation', {}, { width: 1280, height: 720 }],
        ['a rotation of 90', rotated(90), { width: 720, height: 1280 }],
        ['a rotation of -90', rotated(-90), { width: 720, height: 1280 }],
        ['a rotation of 270', rotated(270), { width: 720, height: 1280 }],
        ['a rotation of 180', rotated(180), { width: 1280, height: 720 }],
        ['square pixels', { sample_aspect_ratio: '1:1' }, { width: 1280, height: 720 }],
        ['an unknown pixel shape', { sample_aspect_ratio: '0:1' }, { width: 1280, height: 720 }],
        ['wide pixels', { sample_aspect_ratio: '4:3' }, { width: 1707, height: 720 }],
        ['wide pixels, rotated', { sample_aspect_ratio: '4:3', ...rotated(90) }, { width: 720, height: 1707 }],
    ])('are the displayed ones for %s', async (_name, stream, expected) => {
        const probe = {
            stdout: JSON.stringify({
                streams: [{ codec_type: 'video', width: 1280, height: 720, ...stream }],
                format: { duration: '10' },
            }),
            stderr: '',
        };
        vi.mocked(execActivityFile).mockResolvedValueOnce(probe).mockResolvedValueOnce(probe);

        await expect(getVideoMetadata({ kind: 'file', path: 'in.mp4' })).resolves.toMatchObject(expected);
        await expect(getThumbnailVideoMetadata('in.mp4')).resolves.toMatchObject(expected);
    });
});

describe('proportions of the renditions, with the real ffmpeg', () => {
    const CIRCLE = "geq=lum='if(lt(hypot(X-W/2,Y-H/2),50),235,16)':cb=128:cr=128";
    let dir: string;

    /** Encode a 320x180 video of a 100-pixel circle, then `filter` it, and mark it as rotated by `rotation`. */
    function makeVideo(name: string, filter: string, rotation: number): VideoInput {
        const upright = path.join(dir, `${name}-upright.mp4`);
        const file = path.join(dir, `${name}.mp4`);
        execFileSync('ffmpeg', [
            ...[
                '-v',
                'error',
                '-y',
                '-f',
                'lavfi',
                '-i',
                `color=s=320x180:r=10:d=1,format=yuv420p,${CIRCLE},${filter}`,
            ],
            ...['-c:v', 'libx264', '-preset', 'ultrafast', upright],
        ]);
        execFileSync('ffmpeg', [
            ...['-v', 'error', '-y', '-display_rotation', `${rotation}`, '-i', upright, '-c', 'copy', file],
        ]);
        return { kind: 'file', path: file };
    }

    /** Size in stored pixels of the first frame of `file`, and of the circle on it. */
    function measure(file: string) {
        const [width, height] = execFileSync('ffprobe', [
            ...['-v', 'error', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', file],
        ])
            .toString()
            .trim()
            .split(',')
            .map(Number);
        const pixels = execFileSync('ffmpeg', [
            ...['-v', 'error', '-i', file, '-frames:v', '1', '-pix_fmt', 'gray', '-f', 'rawvideo', '-'],
        ]);
        const columns = new Set<number>();
        const rows = new Set<number>();
        pixels.forEach((value, index) => {
            if (value > 128) {
                columns.add(index % width);
                rows.add(Math.floor(index / width));
            }
        });
        return { width, height, circleWidth: columns.size, circleHeight: rows.size };
    }

    beforeAll(() => {
        dir = fs.mkdtempSync(path.join(os.tmpdir(), 'video-dimensions-'));
    });

    afterAll(() => {
        fs.rmSync(dir, { recursive: true, force: true });
    });

    it.each([
        ['a portrait video stored as rotated landscape frames', 'null', 90, { width: 180, height: 320 }],
        ['a video with non-square pixels', 'scale=240:180,setsar=4/3', 0, { width: 320, height: 180 }],
    ])(
        'keeps a circle round in the web copy and the poster of %s',
        {
            timeout: 60_000,
        },
        async (_name, filter, rotation, expected) => {
            const input = makeVideo(`source${rotation}`, filter, rotation);

            const [copy, poster] = await new MockActivityEnvironment({ startToCloseTimeoutMs: 60_000 }).run(
                async () => {
                    const metadata = await getVideoMetadata(input);
                    return [
                        await generateRenditionWithDimensions(input, dir, metadata, 1920, 'ultrafast'),
                        await generateScreenshot(input, dir, 0, 1920, 'poster', metadata),
                    ];
                },
            );

            for (const result of [copy, poster]) {
                const { circleWidth, circleHeight, ...size } = measure(result?.file ?? '');
                expect(Math.abs(circleWidth - circleHeight), `${circleWidth}x${circleHeight}`).toBeLessThanOrEqual(2);
                expect(size).toEqual(expected);
                expect(result).toMatchObject(expected);
            }
        },
    );
});
