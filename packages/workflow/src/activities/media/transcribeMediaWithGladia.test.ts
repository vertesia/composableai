import { CompleteAsyncError, log } from '@temporalio/activity';
import { MockActivityEnvironment } from '@temporalio/testing';
import type { VertesiaClient } from '@vertesia/client';
import {
    AUDIO_RENDITION_NAME,
    ContentEventName,
    ContentNature,
    type DSLActivityExecutionPayload,
} from '@vertesia/common';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ActivityContext } from '../../dsl/setup/ActivityContext.js';
import { TextExtractionStatus } from '../../result-types.js';
import {
    type TranscriptMediaParams,
    type TranscriptMediaResult,
    transcribeMedia,
} from './transcribeMediaWithGladia.js';

// Mock setupActivity from the relative path used by the activity
vi.mock('../../dsl/setup/ActivityContext.js', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../../dsl/setup/ActivityContext.js')>();
    return {
        ...actual,
        setupActivity: vi.fn(),
    };
});

// Mock FetchClient as a constructor
vi.mock('@vertesia/api-fetch-client', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@vertesia/api-fetch-client')>();
    return {
        ...actual,
        FetchClient: vi.fn(),
    };
});

let testEnv: MockActivityEnvironment;

beforeAll(async () => {
    testEnv = new MockActivityEnvironment();
});

beforeEach(() => {
    vi.clearAllMocks();
});

// Helper function to create test payload
const createTestPayload = (
    params: TranscriptMediaParams,
    objectId?: string,
    fileInput?: { url: string; mimetype: string },
): DSLActivityExecutionPayload<TranscriptMediaParams> => {
    return {
        auth_token:
            process.env.VERTESIA_KEY ||
            'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJodHRwOi8vbW9jay10b2tlbi1zZXJ2ZXIiLCJzdWIiOiJ0ZXN0In0.signature',
        account_id: 'test-account',
        project_id: 'test-project',
        params,
        config: {
            studio_url: 'http://mock-studio',
            store_url: 'http://mock-store',
        },
        workflow_name: 'test-workflow',
        event: ContentEventName.create,
        objectIds: objectId ? [objectId] : [],
        input: fileInput
            ? { inputType: 'files' as const, files: [fileInput] }
            : objectId
              ? { inputType: 'objectIds' as const, objectIds: [objectId] }
              : undefined,
        vars: {},
        activity: { name: 'TranscribeMedia', params: params as unknown as Record<string, unknown> },
    };
};

describe('TranscribeMedia', () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('does not log a source that is itself a signed HTTPS URL', async () => {
        const { setupActivity } = await import('../../dsl/setup/ActivityContext.js');
        const { FetchClient } = await import('@vertesia/api-fetch-client');
        const signedSource = 'https://media.example.com/clips/audio.mp3?X-Signature=secret';

        vi.mocked(FetchClient).mockImplementation(function (this: unknown) {
            return {
                withHeaders: vi.fn().mockReturnThis(),
                post: vi.fn().mockResolvedValue({ id: 'test-transcription-id', result_url: 'https://api.gladia.io' }),
            } as unknown;
        });
        const params = {} satisfies TranscriptMediaParams;
        vi.mocked(setupActivity).mockResolvedValue({
            client: {
                projects: {
                    integrations: {
                        retrieve: vi.fn().mockResolvedValue({ enabled: true, api_key: 'test-api-key' }),
                    },
                },
                objects: {
                    retrieve: vi.fn().mockResolvedValue({
                        content: { source: signedSource, type: 'audio/mpeg' },
                        text: null,
                    }),
                },
                files: { getDownloadUrl: vi.fn().mockResolvedValue({ url: signedSource }) },
                store: { baseUrl: 'http://mock-store' },
            } as unknown as VertesiaClient,
            objectId: 'test-object-id',
            inputType: 'objectIds',
            params,
        } as unknown as ActivityContext<TranscriptMediaParams>);
        const info = vi.spyOn(log, 'info');

        await expect(testEnv.run(transcribeMedia, createTestPayload(params, 'test-object-id'))).rejects.toThrow(
            CompleteAsyncError,
        );

        expect(info).toHaveBeenCalledWith('Transcribing media with Gladia', {
            storageId: 'test-object-id',
            mediaSource: 'https://media.example.com/clips/audio.mp3',
        });
        expect(JSON.stringify(info.mock.calls)).not.toContain('secret');
    });

    it('does not send a principal-bound download ticket to Gladia', async () => {
        const { setupActivity } = await import('../../dsl/setup/ActivityContext.js');
        const { FetchClient } = await import('@vertesia/api-fetch-client');
        const post = vi.fn();
        vi.mocked(FetchClient).mockImplementation(function (this: unknown) {
            return { withHeaders: vi.fn().mockReturnThis(), post } as unknown;
        });
        const params = {} satisfies TranscriptMediaParams;
        vi.mocked(setupActivity).mockResolvedValue({
            client: {
                projects: { integrations: { retrieve: vi.fn().mockResolvedValue({ enabled: true, api_key: 'key' }) } },
                objects: {
                    retrieve: vi.fn().mockResolvedValue({ content: { source: 'google-drive://source/audio' } }),
                },
                files: {
                    getDownloadUrl: vi
                        .fn()
                        .mockResolvedValue({ url: 'https://store.example/ticket', authentication_required: true }),
                },
            } as unknown as VertesiaClient,
            objectId: 'object',
            inputType: 'objectIds',
            params,
        } as unknown as ActivityContext<TranscriptMediaParams>);
        const result = await testEnv.run(transcribeMedia, createTestPayload(params, 'object'));
        expect(result).toMatchObject({ objectId: 'object', status: TextExtractionStatus.error });
        expect(post).not.toHaveBeenCalled();
    });

    it('sends the prepared audio when the original needs a session to download', async () => {
        const { setupActivity } = await import('../../dsl/setup/ActivityContext.js');
        const { FetchClient } = await import('@vertesia/api-fetch-client');
        const post = vi.fn().mockResolvedValue({ id: 'transcription' });
        vi.mocked(FetchClient).mockImplementation(function (this: unknown) {
            return { withHeaders: vi.fn().mockReturnThis(), post } as unknown;
        });
        const params = {} satisfies TranscriptMediaParams;
        vi.mocked(setupActivity).mockResolvedValue({
            client: {
                projects: { integrations: { retrieve: vi.fn().mockResolvedValue({ enabled: true, api_key: 'key' }) } },
                objects: {
                    retrieve: vi.fn().mockResolvedValue({
                        content: { source: 'google-drive://source/audio' },
                        metadata: {
                            type: ContentNature.Audio,
                            renditions: [{ name: AUDIO_RENDITION_NAME, content: { source: 'renditions/audio.m4a' } }],
                        },
                    }),
                },
                files: {
                    getDownloadUrl: vi.fn(async (source: string) =>
                        source === 'renditions/audio.m4a'
                            ? { url: 'https://storage.example/audio.m4a?signature' }
                            : { url: 'https://store.example/ticket', authentication_required: true },
                    ),
                },
                store: { baseUrl: 'http://mock-store' },
            } as unknown as VertesiaClient,
            objectId: 'object',
            inputType: 'objectIds',
            params,
        } as unknown as ActivityContext<TranscriptMediaParams>);

        await expect(testEnv.run(transcribeMedia, createTestPayload(params, 'object'))).rejects.toThrow(
            CompleteAsyncError,
        );
        expect(post).toHaveBeenCalledWith(
            '/transcription',
            expect.objectContaining({
                payload: expect.objectContaining({ audio_url: 'https://storage.example/audio.m4a?signature' }),
            }),
        );
    });

    it('should send transcription request in object mode', async () => {
        const { setupActivity } = await import('../../dsl/setup/ActivityContext.js');
        const { FetchClient } = await import('@vertesia/api-fetch-client');

        const mockFetchClient = {
            withHeaders: vi.fn().mockReturnThis(),
            post: vi.fn().mockResolvedValue({
                id: 'test-transcription-id',
                result_url: 'https://api.gladia.io/v2/transcription/test-transcription-id',
            }),
        };
        vi.mocked(FetchClient).mockImplementation(function (this: unknown) {
            return mockFetchClient as unknown;
        });

        const mockClient = {
            projects: {
                integrations: {
                    retrieve: vi.fn().mockResolvedValue({
                        enabled: true,
                        api_key: 'test-api-key',
                        url: 'https://api.gladia.io/v2',
                    }),
                },
            },
            objects: {
                retrieve: vi.fn().mockResolvedValue({
                    content: {
                        source: 'gs://test-bucket/audio.mp3',
                        type: 'audio/mpeg',
                    },
                    text: null,
                }),
            },
            files: {
                getDownloadUrl: vi.fn().mockResolvedValue({
                    url: 'https://download.example.com/audio.mp3',
                }),
            },
            store: {
                baseUrl: 'http://mock-store',
            },
        } as unknown as VertesiaClient;

        const params = {} satisfies TranscriptMediaParams;

        vi.mocked(setupActivity).mockResolvedValue({
            client: mockClient,
            objectId: 'test-object-id',
            inputType: 'objectIds',
            params,
        } as unknown as ActivityContext<TranscriptMediaParams>);

        const payload = createTestPayload(params, 'test-object-id');
        const info = vi.spyOn(log, 'info');

        await expect(testEnv.run(transcribeMedia, payload)).rejects.toThrow(CompleteAsyncError);

        // The signed media URL and the task token in the callback URL are credentials: they must not be logged.
        expect(info).toHaveBeenCalledWith('Transcribing media with Gladia', expect.anything());
        const logged = JSON.stringify(info.mock.calls);
        expect(logged).not.toContain('download.example.com');
        expect(logged).not.toContain('task_token');

        expect(mockFetchClient.post).toHaveBeenCalledWith('/transcription', {
            payload: {
                audio_url: 'https://download.example.com/audio.mp3',
                callback_url: expect.stringContaining('http://mock-store/webhooks/gladia?task_token='),
                diarization_enhanced: true,
                enable_code_switching: true,
                subtitles: true,
                subtitles_config: {
                    formats: ['vtt'],
                },
            },
        });
    });

    it('should use audio rendition for video objects', async () => {
        const { setupActivity } = await import('../../dsl/setup/ActivityContext.js');
        const { FetchClient } = await import('@vertesia/api-fetch-client');

        const mockFetchClient = {
            withHeaders: vi.fn().mockReturnThis(),
            post: vi.fn().mockResolvedValue({
                id: 'test-transcription-id',
                result_url: 'https://api.gladia.io/v2/transcription/test-transcription-id',
            }),
        };
        vi.mocked(FetchClient).mockImplementation(function (this: unknown) {
            return mockFetchClient as unknown;
        });

        const mockClient = {
            projects: {
                integrations: {
                    retrieve: vi.fn().mockResolvedValue({
                        enabled: true,
                        api_key: 'test-api-key',
                        url: 'https://api.gladia.io/v2',
                    }),
                },
            },
            objects: {
                retrieve: vi.fn().mockResolvedValue({
                    content: {
                        source: 'gs://test-bucket/video.mp4',
                        type: 'video/mp4',
                    },
                    metadata: {
                        type: ContentNature.Video,
                        renditions: [
                            {
                                name: AUDIO_RENDITION_NAME,
                                content: {
                                    source: 'gs://test-bucket/audio-rendition.mp3',
                                },
                            },
                        ],
                    },
                    text: null,
                }),
            },
            files: {
                getDownloadUrl: vi.fn().mockResolvedValue({
                    url: 'https://download.example.com/audio-rendition.mp3',
                }),
            },
            store: {
                baseUrl: 'http://mock-store',
            },
        } as unknown as VertesiaClient;

        const params = {} satisfies TranscriptMediaParams;

        vi.mocked(setupActivity).mockResolvedValue({
            client: mockClient,
            objectId: 'test-video-id',
            inputType: 'objectIds',
            params,
        } as unknown as ActivityContext<TranscriptMediaParams>);

        const payload = createTestPayload(params, 'test-video-id');

        await expect(testEnv.run(transcribeMedia, payload)).rejects.toThrow(CompleteAsyncError);

        // Should use audio rendition source
        expect(mockClient.files.getDownloadUrl).toHaveBeenCalledWith('gs://test-bucket/audio-rendition.mp3');
    });

    it('should skip transcription when text already exists', async () => {
        const { setupActivity } = await import('../../dsl/setup/ActivityContext.js');

        const mockClient = {
            projects: {
                integrations: {
                    retrieve: vi.fn().mockResolvedValue({
                        enabled: true,
                        api_key: 'test-api-key',
                    }),
                },
            },
            objects: {
                retrieve: vi.fn().mockResolvedValue({
                    content: {
                        source: 'gs://test-bucket/audio.mp3',
                    },
                    text: 'Existing transcription text',
                }),
            },
        } as unknown as VertesiaClient;

        const params = {} satisfies TranscriptMediaParams;

        vi.mocked(setupActivity).mockResolvedValue({
            client: mockClient,
            objectId: 'test-object-id',
            inputType: 'objectIds',
            params,
        } as unknown as ActivityContext<TranscriptMediaParams>);

        const payload = createTestPayload(params, 'test-object-id');
        const result: TranscriptMediaResult = await testEnv.run(transcribeMedia, payload);

        expect(result).toMatchObject({
            hasText: true,
            objectId: 'test-object-id',
            status: TextExtractionStatus.skipped,
            message: 'text already present and force not enabled',
        });
    });

    it('should force transcription when force=true', async () => {
        const { setupActivity } = await import('../../dsl/setup/ActivityContext.js');
        const { FetchClient } = await import('@vertesia/api-fetch-client');

        const mockFetchClient = {
            withHeaders: vi.fn().mockReturnThis(),
            post: vi.fn().mockResolvedValue({
                id: 'test-transcription-id',
                result_url: 'https://api.gladia.io/v2/transcription/test-transcription-id',
            }),
        };
        vi.mocked(FetchClient).mockImplementation(function (this: unknown) {
            return mockFetchClient as unknown;
        });

        const mockClient = {
            projects: {
                integrations: {
                    retrieve: vi.fn().mockResolvedValue({
                        enabled: true,
                        api_key: 'test-api-key',
                        url: 'https://api.gladia.io/v2',
                    }),
                },
            },
            objects: {
                retrieve: vi.fn().mockResolvedValue({
                    content: {
                        source: 'gs://test-bucket/audio.mp3',
                    },
                    text: 'Existing transcription text',
                }),
            },
            files: {
                getDownloadUrl: vi.fn().mockResolvedValue({
                    url: 'https://download.example.com/audio.mp3',
                }),
            },
            store: {
                baseUrl: 'http://mock-store',
            },
        } as unknown as VertesiaClient;

        const params = {
            force: true,
        } satisfies TranscriptMediaParams;

        vi.mocked(setupActivity).mockResolvedValue({
            client: mockClient,
            objectId: 'test-object-id',
            inputType: 'objectIds',
            params,
        } as unknown as ActivityContext<TranscriptMediaParams>);

        const payload = createTestPayload(params, 'test-object-id');

        await expect(testEnv.run(transcribeMedia, payload)).rejects.toThrow(CompleteAsyncError);

        expect(mockFetchClient.post).toHaveBeenCalled();
    });

    it('should send transcription request in file mode', async () => {
        const { setupActivity } = await import('../../dsl/setup/ActivityContext.js');
        const { FetchClient } = await import('@vertesia/api-fetch-client');

        const mockFetchClient = {
            withHeaders: vi.fn().mockReturnThis(),
            post: vi.fn().mockResolvedValue({
                id: 'test-transcription-id',
                result_url: 'https://api.gladia.io/v2/transcription/test-transcription-id',
            }),
        };
        vi.mocked(FetchClient).mockImplementation(function (this: unknown) {
            return mockFetchClient as unknown;
        });

        const mockClient = {
            projects: {
                integrations: {
                    retrieve: vi.fn().mockResolvedValue({
                        enabled: true,
                        api_key: 'test-api-key',
                        url: 'https://api.gladia.io/v2',
                    }),
                },
            },
            files: {
                getDownloadUrl: vi.fn().mockResolvedValue({
                    url: 'https://download.example.com/audio.mp3',
                }),
            },
            store: {
                baseUrl: 'http://mock-store',
            },
        } as unknown as VertesiaClient;

        const params = {
            output_storage_path: 'test-storage-path',
        } satisfies TranscriptMediaParams;

        vi.mocked(setupActivity).mockResolvedValue({
            client: mockClient,
            file: { url: 'gs://test-bucket/audio.mp3', mimetype: 'audio/mpeg' },
            inputType: 'files',
            params,
        } as unknown as ActivityContext<TranscriptMediaParams>);

        const payload = createTestPayload(params, undefined, {
            url: 'gs://test-bucket/audio.mp3',
            mimetype: 'audio/mpeg',
        });

        await expect(testEnv.run(transcribeMedia, payload)).rejects.toThrow(CompleteAsyncError);

        expect(mockClient.files.getDownloadUrl).toHaveBeenCalledWith('gs://test-bucket/audio.mp3');
        expect(mockFetchClient.post).toHaveBeenCalled();
    });

    it('should throw error when output_storage_path is missing in file mode', async () => {
        const { setupActivity } = await import('../../dsl/setup/ActivityContext.js');

        const mockClient = {
            projects: {
                integrations: {
                    retrieve: vi.fn().mockResolvedValue({
                        enabled: true,
                        api_key: 'test-api-key',
                    }),
                },
            },
        } as unknown as VertesiaClient;

        const params = {} satisfies TranscriptMediaParams;

        vi.mocked(setupActivity).mockResolvedValue({
            client: mockClient,
            file: { url: 'gs://test-bucket/audio.mp3', mimetype: 'audio/mpeg' },
            inputType: 'files',
            params,
        } as unknown as ActivityContext<TranscriptMediaParams>);

        const payload = createTestPayload(params, undefined, {
            url: 'gs://test-bucket/audio.mp3',
            mimetype: 'audio/mpeg',
        });

        await expect(testEnv.run(transcribeMedia, payload)).rejects.toThrow(
            'output_storage_path is required when using file input',
        );
    });

    it('should handle Gladia integration not enabled', async () => {
        const { setupActivity } = await import('../../dsl/setup/ActivityContext.js');

        const mockClient = {
            projects: {
                integrations: {
                    retrieve: vi.fn().mockResolvedValue({
                        enabled: false,
                    }),
                },
            },
        } as unknown as VertesiaClient;

        const params = {} satisfies TranscriptMediaParams;

        vi.mocked(setupActivity).mockResolvedValue({
            client: mockClient,
            objectId: 'test-object-id',
            inputType: 'objectIds',
            params,
        } as unknown as ActivityContext<TranscriptMediaParams>);

        const payload = createTestPayload(params, 'test-object-id');
        const result: TranscriptMediaResult = await testEnv.run(transcribeMedia, payload);

        expect(result).toMatchObject({
            hasText: false,
            objectId: 'test-object-id',
            status: TextExtractionStatus.error,
            error: 'Gladia integration not enabled',
        });
    });

    it('should handle missing source in object mode', async () => {
        const { setupActivity } = await import('../../dsl/setup/ActivityContext.js');

        const mockClient = {
            projects: {
                integrations: {
                    retrieve: vi.fn().mockResolvedValue({
                        enabled: true,
                        api_key: 'test-api-key',
                    }),
                },
            },
            objects: {
                retrieve: vi.fn().mockResolvedValue({
                    content: null,
                }),
            },
        } as unknown as VertesiaClient;

        const params = {} satisfies TranscriptMediaParams;

        vi.mocked(setupActivity).mockResolvedValue({
            client: mockClient,
            objectId: 'test-object-id',
            inputType: 'objectIds',
            params,
        } as unknown as ActivityContext<TranscriptMediaParams>);

        const payload = createTestPayload(params, 'test-object-id');

        await expect(testEnv.run(transcribeMedia, payload)).rejects.toThrow(
            'No source found for object test-object-id',
        );
    });

    it('should handle Gladia 422 error', async () => {
        const { setupActivity } = await import('../../dsl/setup/ActivityContext.js');
        const { FetchClient, RequestError } = await import('@vertesia/api-fetch-client');

        // Create a mock Request object
        const mockRequest = new Request('https://api.gladia.io/v2/transcription', {
            method: 'POST',
        });

        const mockFetchClient = {
            withHeaders: vi.fn().mockReturnThis(),
            post: vi
                .fn()
                .mockRejectedValue(
                    new RequestError('Invalid audio format', mockRequest, 422, { error: 'Invalid audio format' }),
                ),
        };
        vi.mocked(FetchClient).mockImplementation(function (this: unknown) {
            return mockFetchClient as unknown;
        });

        const mockClient = {
            projects: {
                integrations: {
                    retrieve: vi.fn().mockResolvedValue({
                        enabled: true,
                        api_key: 'test-api-key',
                        url: 'https://api.gladia.io/v2',
                    }),
                },
            },
            objects: {
                retrieve: vi.fn().mockResolvedValue({
                    content: {
                        source: 'gs://test-bucket/audio.mp3',
                    },
                    text: null,
                }),
            },
            files: {
                getDownloadUrl: vi.fn().mockResolvedValue({
                    url: 'https://download.example.com/audio.mp3',
                }),
            },
            store: {
                baseUrl: 'http://mock-store',
            },
        } as unknown as VertesiaClient;

        const params = {} satisfies TranscriptMediaParams;

        vi.mocked(setupActivity).mockResolvedValue({
            client: mockClient,
            objectId: 'test-object-id',
            inputType: 'objectIds',
            params,
        } as unknown as ActivityContext<TranscriptMediaParams>);

        const payload = createTestPayload(params, 'test-object-id');
        const result: TranscriptMediaResult = await testEnv.run(transcribeMedia, payload);

        expect(result).toMatchObject({
            hasText: false,
            objectId: 'test-object-id',
            status: TextExtractionStatus.error,
            error: expect.stringContaining('Gladia transcription error'),
        });
    });

    it('should handle missing download URL', async () => {
        const { setupActivity } = await import('../../dsl/setup/ActivityContext.js');

        const mockClient = {
            projects: {
                integrations: {
                    retrieve: vi.fn().mockResolvedValue({
                        enabled: true,
                        api_key: 'test-api-key',
                    }),
                },
            },
            objects: {
                retrieve: vi.fn().mockResolvedValue({
                    content: {
                        source: 'gs://test-bucket/audio.mp3',
                    },
                    text: null,
                }),
            },
            files: {
                getDownloadUrl: vi.fn().mockResolvedValue({
                    url: null,
                }),
            },
        } as unknown as VertesiaClient;

        const params = {} satisfies TranscriptMediaParams;

        vi.mocked(setupActivity).mockResolvedValue({
            client: mockClient,
            objectId: 'test-object-id',
            inputType: 'objectIds',
            params,
        } as unknown as ActivityContext<TranscriptMediaParams>);

        const payload = createTestPayload(params, 'test-object-id');

        await expect(testEnv.run(transcribeMedia, payload)).rejects.toThrow('Error fetching media URL');
    });
});
