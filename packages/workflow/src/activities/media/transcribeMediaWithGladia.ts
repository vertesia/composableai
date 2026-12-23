import { activityInfo, CompleteAsyncError, log } from '@temporalio/activity';
import { FetchClient, RequestError } from '@vertesia/api-fetch-client';
import {
    AUDIO_RENDITION_NAME,
    type AudioMetadata,
    ContentNature,
    type DSLActivityExecutionPayload,
    type DSLActivitySpec,
    type GetFileUrlResponse,
    type GladiaConfigurationWithSecrets,
    SupportedIntegrations,
    type VideoMetadata,
} from '@vertesia/common';
import { setupActivity } from '../../dsl/setup/ActivityContext.js';
import { DocumentNotFoundError } from '../../errors.js';
import { type TextExtractionResult, TextExtractionStatus } from '../../index.js';

export interface TranscriptMediaParams {
    environmentId?: string;
    force?: boolean;
    output_storage_path?: string;
}

export interface TranscriptMedia extends DSLActivitySpec<TranscriptMediaParams> {
    name: 'TranscribeMedia';
}

export interface TranscriptMediaResult extends TextExtractionResult {
    message?: string;
    /**
     * Gladia transcription ID for fetching results in a follow-up activity.
     * Present when async media transcription completes successfully.
     */
    gladiaTranscriptionId?: string;
}

const GLADIA_URL = 'https://api.gladia.io/v2';

export async function transcribeMedia(
    payload: DSLActivityExecutionPayload<TranscriptMediaParams>,
): Promise<TranscriptMediaResult> {
    const context = await setupActivity<TranscriptMediaParams>(payload);
    const { params, client, inputType } = context;

    const gladiaConfig = (await client.projects.integrations.retrieve(
        payload.project_id,
        SupportedIntegrations.gladia,
    )) as GladiaConfigurationWithSecrets | undefined;
    if (!gladiaConfig?.enabled) {
        return {
            hasText: false,
            objectId: inputType === 'objectIds' ? context.objectId : undefined,
            status: TextExtractionStatus.error,
            error: 'Gladia integration not enabled',
        };
    }
    if (!gladiaConfig.api_key) {
        return {
            hasText: false,
            objectId: inputType === 'objectIds' ? context.objectId : undefined,
            status: TextExtractionStatus.error,
            error: 'Gladia API key not configured',
        };
    }

    const gladiaClient = new FetchClient(gladiaConfig.url ?? GLADIA_URL);
    gladiaClient.withHeaders({ 'x-gladia-key': gladiaConfig.api_key });

    let mediaSource: string;
    let storageId: string;
    // Read instead of an original that Gladia cannot open.
    let preparedAudio: string | undefined;

    if (inputType === 'objectIds') {
        // Object mode: fetch from object store
        const objectId = context.objectId;
        const object = await client.objects.retrieve(objectId, '+text');

        if (object.text && !params.force) {
            return {
                hasText: true,
                objectId,
                status: TextExtractionStatus.skipped,
                message: 'text already present and force not enabled',
            };
        }

        if (!object.content?.source) {
            throw new DocumentNotFoundError(`No source found for object ${objectId}`);
        }

        // Check for audio rendition in video metadata (preferred for videos)
        mediaSource = object.content.source;
        if (object.metadata?.type === ContentNature.Video) {
            const videoMetadata = object.metadata as VideoMetadata;
            const audioRendition = videoMetadata.renditions?.find((r) => r.name === AUDIO_RENDITION_NAME);
            if (audioRendition?.content?.source) {
                mediaSource = audioRendition.content.source;
                log.info(`Found audio rendition for video object ${objectId}`, {
                    mediaSource: loggableSource(mediaSource),
                });
            }
        }

        if (object.metadata?.type === ContentNature.Audio) {
            preparedAudio = (object.metadata as AudioMetadata).renditions?.find((r) => r.name === AUDIO_RENDITION_NAME)
                ?.content?.source;
        }

        storageId = objectId;
    } else {
        // File mode: use file input
        const file = context.file;
        if (!params.output_storage_path) {
            throw new DocumentNotFoundError('output_storage_path is required when using file input');
        }

        mediaSource = file.url;
        storageId = params.output_storage_path;
    }

    // Get download URL for the media source
    const needsSession = ({ url, authentication_required }: GetFileUrlResponse) =>
        authentication_required || client.files.isAuthenticatedDownloadUrl?.(url);
    let download = await client.files.getDownloadUrl(mediaSource);
    if (preparedAudio && needsSession(download)) {
        mediaSource = preparedAudio;
        download = await client.files.getDownloadUrl(mediaSource);
    }
    const mediaUrl = download.url;
    if (needsSession(download)) {
        return {
            hasText: false,
            objectId: storageId,
            status: TextExtractionStatus.error,
            error: 'Gladia requires a media URL it can read without a Vertesia session.',
        };
    }

    if (!mediaUrl) {
        throw new DocumentNotFoundError(`Error fetching media URL for ${loggableSource(mediaSource)}`);
    }

    const taskToken = Buffer.from(activityInfo().taskToken).toString('base64url');
    const callbackUrl = generateCallbackUrlForGladia(client.store.baseUrl, taskToken);

    // The signed media URL and the callback URL (which carries the activity task token) grant access: never log them.
    log.info('Transcribing media with Gladia', { storageId, mediaSource: loggableSource(mediaSource) });

    try {
        const res = (await gladiaClient.post('/transcription', {
            payload: {
                audio_url: mediaUrl,
                callback_url: callbackUrl,
                diarization_enhanced: true,
                enable_code_switching: true,
                subtitles: true,
                subtitles_config: {
                    formats: ['vtt'],
                },
            },
        })) as GladiaTranscriptRequestResponse;
        log.info(`Transcription request sent to Gladia`, { storageId, res });
    } catch (error: unknown) {
        if (error instanceof RequestError && error.status === 422) {
            return {
                hasText: false,
                objectId: storageId,
                status: TextExtractionStatus.error,
                error: `Gladia transcription error: ${error.message}`,
            };
        }
        log.error(`Error sending transcription request to Gladia for storage ${storageId}`, { error });
        throw error;
    }

    throw new CompleteAsyncError();
}

/**
 * A media source safe to log. An HTTPS source is used as is, as an already signed URL whose query string grants
 * access, so only its origin and path are kept.
 */
function loggableSource(source: string): string {
    if (!source.startsWith('https:')) {
        return source;
    }
    try {
        const { origin, pathname } = new URL(source);
        return `${origin}${pathname}`;
    } catch {
        return '<HTTPS URL>';
    }
}

function generateCallbackUrlForGladia(baseUrl: string, taskToken: string) {
    return `${baseUrl}/webhooks/gladia?task_token=${taskToken}`;
}

interface GladiaTranscriptRequestResponse {
    id: string;
    result_url: string;
}
