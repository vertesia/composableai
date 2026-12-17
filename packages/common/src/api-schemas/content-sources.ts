import { z } from 'zod';
import {
    CONTENT_SOURCE_FILE_READ_MAX_BYTES,
    CONTENT_SOURCE_MAX_SAMPLE_ITEM_IDS,
    CONTENT_SOURCE_MAX_SAMPLE_PERCENT,
    CONTENT_SOURCE_MAX_SYNC_INTERVAL_MINUTES,
    CONTENT_SOURCE_MAX_SYNC_PATHS,
    CONTENT_SOURCE_MIN_SAMPLE_PERCENT,
    CONTENT_SOURCE_MIN_SYNC_INTERVAL_MINUTES,
    CONTENT_SOURCE_REPORT_MAX_LIMIT,
    CONTENT_SOURCE_REPORT_ROUNDS,
    CONTENT_SOURCE_SAMPLE_ITEM_IDS_GUARD_PERCENT,
    CONTENT_SOURCE_SAMPLE_MAX_LIMIT,
} from '../content-sources.js';
import { OBJECT_ID_PATTERN } from './schema-primitives.js';

const CONTENT_SOURCE_NAME_MAX_LENGTH = 128;

export const ContentSourceSyncSettingsSchema = z
    .strictObject({
        enabled: z.boolean().meta({ description: 'Whether the source syncs on its own every `interval_minutes`.' }),
        interval_minutes: z
            .number()
            .int()
            .min(CONTENT_SOURCE_MIN_SYNC_INTERVAL_MINUTES)
            .max(CONTENT_SOURCE_MAX_SYNC_INTERVAL_MINUTES)
            .meta({ description: 'Minutes between two scheduled syncs, from one scheduled time to the next.' }),
        notifications: z
            .boolean()
            .meta({
                description:
                    'Also sync as soon as the system notifies a change, instead of waiting for the next scheduled ' +
                    'sync. Off unless set to `true`. Needs `enabled`, a system that sends change notifications ' +
                    '(SharePoint) and a region where they are available: the status says whether they are active. ' +
                    'When absent in an update, the stored value is kept.',
            })
            .optional(),
    })
    .meta({
        id: 'ContentSourceSyncSettings',
        description:
            'When the source syncs. A source with scheduled sync disabled still syncs on `POST /content-sources/{id}/sync`.',
    });

export const ProjectContentSourcePermissionsSchema = z.strictObject({ mode: z.literal('project') }).meta({
    id: 'ProjectContentSourcePermissions',
});
export const SharePointContentSourcePermissionsSchema = z
    .strictObject({
        mode: z.literal('source'),
        entra_tenant_id: z.uuid(),
        scim_connection_id: z.string().regex(OBJECT_ID_PATTERN).optional().meta({
            description: 'Optional verified Entra SCIM connection. Required for tenant_group_id.',
        }),
        tenant_group_id: z.string().regex(OBJECT_ID_PATTERN).optional(),
        refresh_minutes: z.number().int().min(15).max(1440).optional(),
        max_stale_hours: z.number().int().min(1).max(168).optional(),
    })
    .meta({ id: 'SharePointContentSourcePermissions' });
export const GoogleDriveContentSourcePermissionsSchema = z
    .strictObject({
        mode: z.literal('source'),
        provider: z.literal('google-drive'),
        scim_connection_id: z.string().regex(OBJECT_ID_PATTERN),
        refresh_minutes: z.number().int().min(15).max(1440).optional(),
        max_stale_hours: z.number().int().min(1).max(168).optional(),
    })
    .meta({ id: 'GoogleDriveContentSourcePermissions' });

export const SharePointPermissionOptionsSchema = z
    .union([ProjectContentSourcePermissionsSchema, SharePointContentSourcePermissionsSchema])
    .meta({ id: 'SharePointPermissionOptions' });

export const GoogleDrivePermissionOptionsSchema = z
    .union([ProjectContentSourcePermissionsSchema, GoogleDriveContentSourcePermissionsSchema])
    .meta({ id: 'GoogleDrivePermissionOptions' });

export const ContentSourcePermissionSettingsSchema = z
    .union([
        ProjectContentSourcePermissionsSchema,
        SharePointContentSourcePermissionsSchema,
        GoogleDriveContentSourcePermissionsSchema,
    ])
    .meta({ id: 'ContentSourcePermissionSettings' });

export const ContentSourcePermissionStatusSchema = z
    .strictObject({
        state: z
            .string()
            .meta({ description: 'Permission state, currently activating, current, stale, or failed_closed.' }),
        version: z.number().int().nonnegative(),
        refreshed_at: z.iso.datetime().optional(),
        unresolved: z.number().int().nonnegative(),
        reason: z
            .string()
            .meta({
                description:
                    'Status reason, currently reconciling, source_refused, refresh_failed, or verification_expired.',
            })
            .optional(),
    })
    .meta({ id: 'ContentSourcePermissionStatus' });

const SAMPLE_PERCENT_DESCRIPTION =
    'Sample mode: syncs only about this percentage of the files, to look at real documents before importing them ' +
    'all. A file is in the sample by a hash of its ID, so the same files stay in it from one sync to the next, ' +
    'spread over every folder. A file outside the sample is not imported, and its document is deleted if it has one.';

const samplePercent = z.number().int().min(CONTENT_SOURCE_MIN_SAMPLE_PERCENT).max(CONTENT_SOURCE_MAX_SAMPLE_PERCENT);

const SAMPLE_ITEM_IDS_DESCRIPTION =
    'Sample mode with chosen files: syncs only the files with these IDs, as a sample or a file listing returned ' +
    `them, at most ${CONTENT_SOURCE_MAX_SAMPLE_ITEM_IDS}. A file outside the list is not imported, and its document ` +
    'is deleted if it has one.';

const sampleItemIds = z.array(z.string().min(1)).min(1).max(CONTENT_SOURCE_MAX_SAMPLE_ITEM_IDS);

const commonSourceFields = {
    id: z.string(),
    name: z.string(),
    description: z.string().optional(),
    oauth_provider_id: z.string().meta({
        description: "The project's OAuth provider (grant type `client_credentials`) that issues the system's tokens.",
    }),
    location_root: z.string().meta({
        description: "The `location` under which the source folder's tree is reproduced, e.g. `/sharepoint/legal`.",
    }),
    collection_id: z
        .string()
        .meta({ description: 'Collection that synced documents are added to, if any.' })
        .optional(),
    sync: ContentSourceSyncSettingsSchema,
    sample_percent: samplePercent
        .meta({
            description:
                `${SAMPLE_PERCENT_DESCRIPTION} Absent when the source syncs every file. ` +
                `${CONTENT_SOURCE_SAMPLE_ITEM_IDS_GUARD_PERCENT} beside \`sample_item_ids\`, for clients that ` +
                'predate the list: the list decides.',
        })
        .optional(),
    sample_item_ids: sampleItemIds
        .meta({ description: `${SAMPLE_ITEM_IDS_DESCRIPTION} Absent unless the sample is of chosen files.` })
        .optional(),
    created_by: z.string().optional(),
    updated_by: z.string().optional(),
    created_at: z.string().meta({ format: 'date-time' }).optional(),
    updated_at: z.string().meta({ format: 'date-time' }).optional(),
};

export const SharePointContentSourceSchema = z
    .strictObject({
        ...commonSourceFields,
        type: z.literal('sharepoint'),
        oauth_provider_id: commonSourceFields.oauth_provider_id.optional(),
        reader_mode: z.enum(['organization', 'delegated']).optional().meta({
            description:
                'The managed library uses its organization reader or a delegated trial reader, without a project OAuth provider.',
        }),
        permissions: SharePointPermissionOptionsSchema.optional(),
        site_url: z.string().meta({ description: 'The SharePoint site URL the source was created from.' }),
        site_id: z.string().meta({ description: 'The Microsoft Graph site ID.' }),
        drive_id: z.string().meta({ description: 'The Microsoft Graph drive ID of the document library.' }),
        library_name: z.string().meta({ description: 'The document library name.' }),
        folder_path: z.string().meta({
            description: 'The folder synced, relative to the library root. Empty for the whole library.',
        }),
        folder_item_id: z.string().meta({ description: 'The Microsoft Graph item ID of the synced folder.' }),
    })
    .meta({
        id: 'SharePointContentSource',
        description:
            'A SharePoint Online document library, or a folder in one. Synced documents reference their file in ' +
            'SharePoint (`sharepoint://<source_id>/<item_id>`) instead of a copy.',
    });

export const BoxContentSourceSchema = z
    .strictObject({
        ...commonSourceFields,
        type: z.literal('box'),
        folder_id: z.string().meta({ description: 'The Box folder ID.' }),
        folder_name: z.string().meta({ description: 'The Box folder name when the source was created.' }),
        folder_path: z.string().meta({ description: 'The Box folder path when the source was created.' }),
    })
    .meta({
        id: 'BoxContentSource',
        description:
            'A Box folder. Synced documents reference their file in Box (`box://<source_id>/<file_id>`) instead of a ' +
            'copy.',
    });

export const SingleGoogleDriveSelectionSchema = z
    .strictObject({
        mode: z.literal('single'),
        drive_id: z.string().regex(/^[A-Za-z0-9_-]{1,256}$/),
    })
    .meta({ id: 'SingleGoogleDriveSelection' });

export const AllGoogleDrivesSelectionSchema = z
    .strictObject({ mode: z.literal('all') })
    .meta({ id: 'AllGoogleDrivesSelection' });

export const GoogleDriveSelectionSchema = z
    .discriminatedUnion('mode', [SingleGoogleDriveSelectionSchema, AllGoogleDrivesSelectionSchema])
    .meta({ id: 'GoogleDriveSelection' });

export const GoogleDriveReaderConfigSchema = z
    .strictObject({
        audience: z
            .string()
            .regex(
                /^\/\/iam\.googleapis\.com\/projects\/[0-9]+\/locations\/global\/workloadIdentityPools\/[a-z0-9-]+\/providers\/[a-z0-9-]+$/,
            ),
        service_account: z.string().regex(/^[a-z0-9-]+@[a-z0-9-]+\.iam\.gserviceaccount\.com$/),
    })
    .meta({ id: 'GoogleDriveReaderConfig' });

export const GoogleDriveReaderSchema = GoogleDriveReaderConfigSchema.extend({
    id: z.string(),
    issuer: z.string(),
    subject: z.string(),
}).meta({ id: 'GoogleDriveReader' });

export const GoogleDriveContentSourceSchema = z
    .strictObject({
        ...commonSourceFields,
        type: z.literal('google-drive'),
        reader_binding_id: z.string().regex(OBJECT_ID_PATTERN),
        selection: GoogleDriveSelectionSchema,
        permissions: GoogleDrivePermissionOptionsSchema.optional(),
        parent_source_id: z.string().optional(),
    })
    .omit({ oauth_provider_id: true })
    .meta({ id: 'GoogleDriveContentSource' });

// Customer buckets. Synced and attached files point at their object with `<scheme>://<source_id>/<key>`: the
// scheme names the provider (`s3-source`, `gcp-source`, `az-source`), the key is the object's full key, each
// `/`-separated segment percent-encoded.

const S3_BUCKET_NAME = /^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/;
const AWS_REGION = /^[a-z]{2}(-[a-z]+)+-\d$/;
const AWS_ROLE_ARN = /^arn:aws(-[a-z]+)*:iam::\d{12}:role\/[\w+=,.@/-]{1,512}$/;
const GCS_BUCKET_NAME = /^[a-z0-9][a-z0-9._-]{1,220}[a-z0-9]$/;
const AZURE_STORAGE_ACCOUNT = /^[a-z0-9]{3,24}$/;
const AZURE_CONTAINER_NAME = /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/;
const GUID = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;

const bucketPrefix = z
    .string()
    .max(1024)
    .meta({
        description:
            'The key prefix the source covers, without a leading `/`; empty for the whole bucket. A prefix that does not ' +
            'end with `/` is a folder, and gets one.',
    });

const s3BindingFields = {
    bucket: z.string().regex(S3_BUCKET_NAME).meta({ description: 'The S3 bucket name.' }),
    region: z.string().regex(AWS_REGION).meta({ description: 'The bucket’s AWS region, e.g. `eu-west-1`.' }),
    prefix: bucketPrefix,
};
const s3IdentityFields = {
    role_arn: z
        .string()
        .regex(AWS_ROLE_ARN)
        .meta({
            description:
                'The IAM role Vertesia assumes with web identity. Its trust policy names the region’s Vertesia issuer, ' +
                'the audience and the subject `GET /content-sources/federation?type=s3` returns.',
        }),
    expected_bucket_owner: z
        .string()
        .regex(/^\d{12}$/)
        .meta({ description: 'The AWS account that must own the bucket, checked on every request.' })
        .optional(),
};
const gcsBindingFields = {
    bucket: z.string().regex(GCS_BUCKET_NAME).meta({ description: 'The Cloud Storage bucket name.' }),
    prefix: bucketPrefix,
};
const gcsIdentityFields = {
    audience: GoogleDriveReaderConfigSchema.shape.audience.meta({
        description:
            'The full resource name of the workload identity provider that trusts the region’s Vertesia issuer, e.g. ' +
            '`//iam.googleapis.com/projects/123/locations/global/workloadIdentityPools/vertesia/providers/vertesia`.',
    }),
    service_account: GoogleDriveReaderConfigSchema.shape.service_account.meta({
        description: 'The service account Vertesia impersonates. It needs read access to the bucket.',
    }),
};
const azureBindingFields = {
    storage_account: z.string().regex(AZURE_STORAGE_ACCOUNT).meta({ description: 'The storage account name.' }),
    container: z.string().regex(AZURE_CONTAINER_NAME).meta({ description: 'The blob container name.' }),
    prefix: bucketPrefix,
};
const azureIdentityFields = {
    tenant_id: z.string().regex(GUID).meta({ description: 'The Microsoft Entra tenant of the identity.' }),
    client_id: z
        .string()
        .regex(GUID)
        .meta({
            description:
                'The client ID of the app registration or user-assigned managed identity Vertesia signs in as. Its ' +
                'federated credential trusts the subject `GET /content-sources/federation?type=azure-blob` returns.',
        }),
};

const bucketSourceFields = (({ oauth_provider_id: _omitted, ...fields }) => fields)(commonSourceFields);

export const S3ContentSourceSchema = z
    .strictObject({ ...bucketSourceFields, type: z.literal('s3'), ...s3BindingFields, ...s3IdentityFields })
    .meta({
        id: 'S3ContentSource',
        description:
            'An Amazon S3 bucket, or a prefix of one. Its documents reference their object ' +
            '(`s3-source://<source_id>/<key>`) instead of a copy.',
    });

export const GcsContentSourceSchema = z
    .strictObject({ ...bucketSourceFields, type: z.literal('gcs'), ...gcsBindingFields, ...gcsIdentityFields })
    .meta({
        id: 'GcsContentSource',
        description:
            'A Google Cloud Storage bucket, or a prefix of one. Its documents reference their object ' +
            '(`gcp-source://<source_id>/<key>`) instead of a copy.',
    });

export const AzureBlobContentSourceSchema = z
    .strictObject({
        ...bucketSourceFields,
        type: z.literal('azure-blob'),
        ...azureBindingFields,
        ...azureIdentityFields,
    })
    .meta({
        id: 'AzureBlobContentSource',
        description:
            'An Azure Blob Storage container, or a prefix of one. Its documents reference their blob ' +
            '(`az-source://<source_id>/<key>`) instead of a copy.',
    });

export const ExternalContentSourceSchema = z
    .discriminatedUnion('type', [
        SharePointContentSourceSchema,
        BoxContentSourceSchema,
        GoogleDriveContentSourceSchema,
        S3ContentSourceSchema,
        GcsContentSourceSchema,
        AzureBlobContentSourceSchema,
    ])
    .meta({
        id: 'ExternalContentSource',
        description:
            'A folder of an external content system, or a prefix of a bucket, whose files are indexed in the project ' +
            'without copies.',
    });

export const ExternalContentSourceArraySchema = z
    .array(ExternalContentSourceSchema)
    .meta({ id: 'ExternalContentSourceArray' });

const commonCreateFields = {
    name: z.string().min(1).max(CONTENT_SOURCE_NAME_MAX_LENGTH).meta({ description: 'Unique within the project.' }),
    description: z.string().optional(),
    // The server reads the provider by its ID, which the OAuth provider routes accept only as an ObjectId.
    oauth_provider_id: z
        .string()
        .regex(OBJECT_ID_PATTERN)
        .meta({
            description:
                'An OAuth provider of this project with grant type `client_credentials` for the system, as 24 ' +
                'hexadecimal characters.',
        }),
    location_root: z
        .string()
        .meta({ description: 'The `location` root for synced documents. Defaults to `/<type>/<name>`.' })
        .optional(),
    collection_id: z.string().meta({ description: 'A collection to add synced documents to.' }).optional(),
    sync: ContentSourceSyncSettingsSchema.optional().meta({
        description: 'Defaults to scheduled sync disabled, every 60 minutes once enabled.',
    }),
    sample_percent: samplePercent
        .meta({
            description: `${SAMPLE_PERCENT_DESCRIPTION} Leave out to sync every file. Not with \`sample_item_ids\`.`,
        })
        .optional(),
    sample_item_ids: sampleItemIds
        .meta({
            description: `${SAMPLE_ITEM_IDS_DESCRIPTION} Leave out to sync every file. Not with \`sample_percent\`.`,
        })
        .optional(),
};

export const CreateSharePointContentSourcePayloadSchema = z
    .strictObject({
        ...commonCreateFields,
        type: z.literal('sharepoint'),
        oauth_provider_id: commonCreateFields.oauth_provider_id.optional().meta({
            description:
                'Required for a project OAuth source. Omitted for trusted registration of an organization-managed library.',
        }),
        sharepoint_library_binding_id: z.string().regex(OBJECT_ID_PATTERN).optional().meta({
            description: 'The approved SharePoint library binding this source is registered for.',
        }),
        permissions: SharePointPermissionOptionsSchema.optional(),
        site_url: z.string().min(1).meta({
            description: 'The SharePoint site URL, e.g. `https://contoso.sharepoint.com/sites/legal`.',
        }),
        library_name: z
            .string()
            .min(1)
            .meta({ description: 'The document library name. Defaults to the site’s default library.' })
            .optional(),
        folder_path: z
            .string()
            .meta({ description: 'A folder inside the library, e.g. `Contracts/2026`. Defaults to the whole library.' })
            .optional(),
    })
    .meta({
        id: 'CreateSharePointContentSourcePayload',
        description:
            'Registers a SharePoint source. The OAuth provider authenticates against Microsoft Entra ID with the scope ' +
            '`https://graph.microsoft.com/.default`.',
    });

export const CreateBoxContentSourcePayloadSchema = z
    .strictObject({
        ...commonCreateFields,
        type: z.literal('box'),
        folder_id: z
            .string()
            .min(1)
            .meta({
                description:
                    "The Box folder ID, shared with the Box app's service account. Defaults to `0`, every folder " +
                    'shared with the app, to narrow before the first sync with an update.',
            })
            .optional(),
    })
    .meta({
        id: 'CreateBoxContentSourcePayload',
        description:
            "Registers a Box source. The OAuth provider uses Box's client credentials grant, with the token parameters " +
            '`box_subject_type` and `box_subject_id`.',
    });

export const CreateGoogleDriveContentSourcePayloadSchema = z
    .strictObject({
        ...commonCreateFields,
        type: z.literal('google-drive'),
        reader_binding_id: z.string().regex(OBJECT_ID_PATTERN),
        selection: GoogleDriveSelectionSchema,
        permissions: GoogleDrivePermissionOptionsSchema.optional(),
    })
    .omit({ oauth_provider_id: true })
    .meta({ id: 'CreateGoogleDriveContentSourcePayload' });

const bucketCreateFields = (({ oauth_provider_id: _omitted, ...fields }) => fields)(commonCreateFields);

export const CreateS3ContentSourcePayloadSchema = z
    .strictObject({
        ...bucketCreateFields,
        type: z.literal('s3'),
        ...s3BindingFields,
        prefix: bucketPrefix.optional(),
        ...s3IdentityFields,
    })
    .meta({
        id: 'CreateS3ContentSourcePayload',
        description:
            'Registers an S3 bucket or prefix. The server assumes the role and lists one key of the prefix before ' +
            'saving: it answers 400 naming the step that was refused.',
    });

export const CreateGcsContentSourcePayloadSchema = z
    .strictObject({
        ...bucketCreateFields,
        type: z.literal('gcs'),
        ...gcsBindingFields,
        prefix: bucketPrefix.optional(),
        ...gcsIdentityFields,
    })
    .meta({
        id: 'CreateGcsContentSourcePayload',
        description:
            'Registers a Cloud Storage bucket or prefix. The server impersonates the service account and lists one ' +
            'object of the prefix before saving: it answers 400 naming the step that was refused.',
    });

export const CreateAzureBlobContentSourcePayloadSchema = z
    .strictObject({
        ...bucketCreateFields,
        type: z.literal('azure-blob'),
        ...azureBindingFields,
        prefix: bucketPrefix.optional(),
        ...azureIdentityFields,
    })
    .meta({
        id: 'CreateAzureBlobContentSourcePayload',
        description:
            'Registers an Azure Blob Storage container or prefix. The server signs in as the identity and lists one ' +
            'blob of the prefix before saving: it answers 400 naming the step that was refused.',
    });

export const CreateContentSourcePayloadSchema = z
    .discriminatedUnion('type', [
        CreateSharePointContentSourcePayloadSchema,
        CreateBoxContentSourcePayloadSchema,
        CreateGoogleDriveContentSourcePayloadSchema,
        CreateS3ContentSourcePayloadSchema,
        CreateGcsContentSourcePayloadSchema,
        CreateAzureBlobContentSourcePayloadSchema,
    ])
    .meta({
        id: 'CreateContentSourcePayload',
        description:
            'Registers a content source. The server checks the folder with the system before saving, answers 409 ' +
            'when the name is already used in the project. Nothing is imported until a sync is requested.',
    });

export const ContentSourceCredentialsSchema = z
    .strictObject({
        role_arn: s3IdentityFields.role_arn.optional(),
        expected_bucket_owner: s3IdentityFields.expected_bucket_owner.unwrap().nullable().optional().meta({
            description: 'S3: the AWS account that must own the bucket; `null` removes the check.',
        }),
        audience: gcsIdentityFields.audience.optional(),
        service_account: gcsIdentityFields.service_account.optional(),
        tenant_id: azureIdentityFields.tenant_id.optional(),
        client_id: azureIdentityFields.client_id.optional(),
    })
    .meta({
        id: 'ContentSourceCredentials',
        description:
            'The identity a bucket source reads with: `role_arn` and `expected_bucket_owner` for S3, `audience` and ' +
            '`service_account` for Cloud Storage, `tenant_id` and `client_id` for Azure. Fields of another provider ' +
            'answer 400. The server checks the new identity like a creation before saving it.',
    });

export const UpdateContentSourcePayloadSchema = z
    .strictObject({
        selection: GoogleDriveSelectionSchema.optional(),
        credentials: ContentSourceCredentialsSchema.optional(),
        prefix: bucketPrefix
            .meta({
                description:
                    'Bucket sources only, and only before the first import: the key prefix to cover. Answers 409 once ' +
                    'the source has imported.',
            })
            .optional(),
        name: z.string().min(1).max(CONTENT_SOURCE_NAME_MAX_LENGTH).optional(),
        description: z.string().optional(),
        sync: ContentSourceSyncSettingsSchema.optional(),
        sample_percent: samplePercent
            .nullable()
            .meta({
                description:
                    `${SAMPLE_PERCENT_DESCRIPTION} \`null\` removes the sample, of either kind, so that every file is synced. A ` +
                    'change, before or after the first sync, makes the next sync an import that lists the whole ' +
                    'folder: it imports the files that entered the sample and deletes the documents of those that ' +
                    'left it. A percentage replaces a sample of chosen files.',
            })
            .optional(),
        sample_item_ids: sampleItemIds
            .meta({
                description:
                    `${SAMPLE_ITEM_IDS_DESCRIPTION} The list replaces a percentage, and \`sample_percent: null\` ` +
                    'removes either kind of sample; giving both fields in one request is refused. A change makes ' +
                    'the next sync an import, as for `sample_percent`.',
            })
            .optional(),
        permissions: ContentSourcePermissionSettingsSchema.optional(),
        root_id: z
            .string()
            .min(1)
            .meta({
                description:
                    'Only before the first sync: the root to sync, as `discover/roots` returned it (a SharePoint ' +
                    'document library; for Box, a folder shared with the app). Answers 409 once the source has synced.',
            })
            .optional(),
        folder_id: z
            .string()
            .min(1)
            .meta({
                description:
                    'Only before the first sync: the folder to sync, as a folder listing returned its `id`. Answers ' +
                    '409 once the source has synced.',
            })
            .optional(),
        folder_path: z
            .string()
            .meta({
                description:
                    'SharePoint only, and only before the first sync: the folder to sync inside the library, e.g. ' +
                    '`Contracts/2026`; empty for the whole library. Answers 409 once the source has synced.',
            })
            .optional(),
    })
    .meta({
        id: 'UpdateContentSourcePayload',
        description:
            'Changes the name, description, sync settings or sample, and, before the first sync, the root and ' +
            'folder to sync. Saving sync settings also hands the sync your credentials, which restarts a sync stopped ' +
            'because its previous credentials were refused.',
    });

export const SyncContentSourcePayloadSchema = z
    .strictObject({
        full: z
            .boolean()
            .meta({
                description:
                    'List the whole folder again and delete the documents of files that no longer exist, instead of ' +
                    'reading only the changes. Bucket sources list everything on every round, so it changes nothing ' +
                    'for them.',
            })
            .optional(),
        paths: z
            .array(z.string().min(1).max(1024))
            .min(1)
            .max(CONTENT_SOURCE_MAX_SYNC_PATHS)
            .meta({
                description:
                    'Bucket sources only: import only these keys and folders, relative to the source prefix. A path ' +
                    'that ends with `/` is a folder and everything under it; any other path is one file. Only the ' +
                    'documents of files under these paths are deleted when their file is gone. Answers 400 for other ' +
                    'sources.',
            })
            .optional(),
    })
    .meta({ id: 'SyncContentSourcePayload' });

export const ContentSourceSyncCountsSchema = z
    .strictObject({
        listed: z.number().int().meta({ description: 'Files listed or reported as changed.' }),
        created: z.number().int(),
        updated: z.number().int(),
        unchanged: z.number().int(),
        deleted: z.number().int(),
        skipped: z.number().int().meta({
            description: 'Files that are not synced (unsupported types, packages, files outside the sample).',
        }),
        failed: z.number().int(),
    })
    .meta({ id: 'ContentSourceSyncCounts' });

export const ContentSourceSyncRoundSchema = z
    .strictObject({
        id: z
            .string()
            .meta({
                description:
                    "Identifies the round's report, read with `GET /content-sources/{id}/rounds/{roundId}/report`. " +
                    'Absent on rounds that started before reports existed.',
            })
            .optional(),
        kind: z.enum(['import', 'update']).meta({
            description: '`import` lists the whole folder; `update` reads the changes since the previous sync.',
        }),
        started_at: z.string().meta({ format: 'date-time' }),
        finished_at: z.string().meta({ format: 'date-time' }).optional(),
        counts: ContentSourceSyncCountsSchema,
        skipped_by_reason: z
            .record(z.string(), z.number().int())
            .meta({
                description:
                    'The skipped files by reason: `package`, `not_a_file`, `too_large`, `unsupported_type`, ' +
                    "`not_sampled` (outside the source's `sample_percent`; counted only, not listed in the report), " +
                    'or another reason a system reports.',
            })
            .optional(),
        swept: z
            .boolean()
            .meta({ description: 'Whether an import ended by deleting the documents of files no longer listed.' })
            .optional(),
        error: z.string().optional(),
    })
    .meta({ id: 'ContentSourceSyncRound' });

export const ContentSourceNotificationStatusSchema = z
    .strictObject({
        state: z.enum(['active', 'unavailable']).meta({
            description:
                '`active` when the system notifies Vertesia of changes, so a change is synced within about a minute; ' +
                '`unavailable` when the subscription could not be created or renewed, in which case the source ' +
                'syncs on its schedule only and `error` says why.',
        }),
        expires_at: z
            .string()
            .meta({
                format: 'date-time',
                description: 'When the subscription ends unless it is renewed. It is renewed well before.',
            })
            .optional(),
        last_notification_at: z
            .string()
            .meta({ format: 'date-time', description: 'When the system last notified a change.' })
            .optional(),
        error: z
            .string()
            .meta({ description: 'Why change notifications are unavailable, as the system reported it.' })
            .optional(),
    })
    .meta({
        id: 'ContentSourceNotificationStatus',
        description:
            "The state of a source's change notifications. The scheduled sync keeps running either way, as a fallback.",
    });

export const ContentSourceStatusSchema = z
    .strictObject({
        state: z.enum(['not_started', 'running', 'waiting', 'stopped']).meta({
            description:
                '`waiting` between syncs, `running` during one, `stopped` when its credentials were refused or the ' +
                'source is being deleted.',
        }),
        permissions: ContentSourcePermissionStatusSchema.optional(),
        notifications: ContentSourceNotificationStatusSchema.meta({
            description:
                "The state of the source's change notifications. Absent unless the source asks for them with " +
                '`sync.notifications`, and before the first attempt to subscribe.',
        }).optional(),
        current_round: ContentSourceSyncRoundSchema.optional(),
        last_round: ContentSourceSyncRoundSchema.optional(),
        recent_rounds: z
            .array(ContentSourceSyncRoundSchema)
            .meta({
                description: `The last ${CONTENT_SOURCE_REPORT_ROUNDS} finished rounds, newest first. Their reports are kept; older ones are deleted.`,
            })
            .optional(),
        cursor_taken_at: z
            .string()
            .meta({ format: 'date-time', description: 'When the change cursor in use was taken.' })
            .optional(),
        next_sync_at: z.string().meta({ format: 'date-time' }).optional(),
        error: z.string().meta({ description: 'Why the sync is stopped.' }).optional(),
    })
    .meta({ id: 'ContentSourceStatus', description: "A content source's sync state." });

export const ContentSourceRoundSummarySchema = z
    .strictObject({
        kind: z.enum(['import', 'update']).meta({
            description: '`import` lists the whole folder; `update` reads the changes since the previous sync.',
        }),
        started_at: z.string().meta({ format: 'date-time' }),
        finished_at: z.string().meta({ format: 'date-time' }).optional(),
        outcome: z.enum(['succeeded', 'failed']).meta({ description: 'Whether the round finished without an error.' }),
    })
    .meta({ id: 'ContentSourceRoundSummary', description: 'When a finished sync round ran, and how it ended.' });

export const ContentSourceSummarySchema = z
    .strictObject({
        id: z.string(),
        name: z.string(),
        description: z.string().optional(),
        type: z.enum(['sharepoint', 'box', 'google-drive', 's3', 'gcs', 'azure-blob']),
        location_root: commonSourceFields.location_root,
        site_url: z.string().meta({ description: 'SharePoint only: the site URL.' }).optional(),
        library_name: z.string().meta({ description: 'SharePoint only: the document library name.' }).optional(),
        folder_path: z.string().meta({
            description:
                'The folder synced: relative to the library root for SharePoint (empty for the whole library), the ' +
                'folder path below All Files for Box, the key prefix for a bucket (empty for the whole bucket).',
        }),
        sync: ContentSourceSyncSettingsSchema,
        state: ContentSourceStatusSchema.shape.state,
        next_sync_at: z.string().meta({ format: 'date-time' }).optional(),
        last_success_at: z
            .string()
            .meta({
                format: 'date-time',
                description: 'When the last round that finished without an error ended. Absent when none has.',
            })
            .optional(),
        last_round: ContentSourceRoundSummarySchema.optional(),
    })
    .meta({
        id: 'ContentSourceSummary',
        description:
            'What a content source syncs into the project and how its sync stands, readable by every member who can ' +
            'read content. Holds no connection, credential or permission settings.',
    });

export const ContentSourceSummaryArraySchema = z
    .array(ContentSourceSummarySchema)
    .meta({ id: 'ContentSourceSummaryArray' });

export const ContentSourceReportActionSchema = z
    .enum(['created', 'updated', 'deleted', 'skipped', 'failed'])
    .meta({ id: 'ContentSourceReportAction', description: 'What a sync round did with a file.' });

export const ContentSourceReportEntrySchema = z
    .strictObject({
        action: ContentSourceReportActionSchema,
        kind: z
            .enum(['file', 'folder'])
            .meta({ description: '`folder` only for a folder that could not be listed, with its `error`.' }),
        item_id: z.string().meta({ description: "The file's or folder's ID in the external system." }),
        name: z.string(),
        path: z
            .string()
            .meta({ description: "The folder's path below the source's folder; empty for the source's folder itself." })
            .optional(),
        object_id: z.string().meta({ description: 'The document of the file.' }).optional(),
        changes: z
            .array(z.enum(['name', 'location', 'content']))
            .meta({ description: '`updated`: what changed. `content` means the file is processed again.' })
            .optional(),
        reason: z
            .string()
            .meta({
                description:
                    '`skipped`: why the file is not synced (`package`, `not_a_file`, `too_large`, `unsupported_type`). ' +
                    '`deleted`: `file_deleted` (deleted, moved out or no longer synced), `duplicate`, or ' +
                    "`not_sampled` (outside the source's `sample_percent`).",
            })
            .optional(),
        error: z.string().meta({ description: '`failed`: why.' }).optional(),
    })
    .meta({
        id: 'ContentSourceReportEntry',
        description: 'A file a sync round created, updated, deleted, skipped or failed.',
    });

export const ContentSourceReportQuerySchema = z
    .strictObject({
        action: ContentSourceReportActionSchema.meta({ description: 'Only the entries of this action.' }).optional(),
        cursor: z.string().meta({ description: 'The `next_cursor` of the previous page.' }).optional(),
        limit: z
            .number()
            .int()
            .min(1)
            .max(CONTENT_SOURCE_REPORT_MAX_LIMIT)
            .meta({ description: 'Entries per page; 200 when absent.' })
            .optional(),
    })
    .meta({ id: 'ContentSourceReportQuery' });

export const ContentSourceReportSchema = z
    .strictObject({
        round_id: z.string(),
        entries: z.array(ContentSourceReportEntrySchema),
        next_cursor: z.string().meta({ description: 'Present when more entries follow.' }).optional(),
    })
    .meta({
        id: 'ContentSourceReport',
        description:
            'A page of the files a sync round created, updated, deleted, skipped or failed. Unchanged files are only ' +
            "counted, in the round's `counts`. A round still running has a partial report.",
    });

const discoverConnectionFields = {
    type: z.literal('sharepoint').meta({ description: 'The system to inspect. Only SharePoint can be inspected.' }),
    oauth_provider_id: commonCreateFields.oauth_provider_id,
    site_url: z.string().min(1).meta({
        description: 'The SharePoint site URL, e.g. `https://contoso.sharepoint.com/sites/legal`.',
    }),
};

const discoverLibraryField = {
    library_name: z
        .string()
        .min(1)
        .meta({ description: 'The document library name. Defaults to the site’s default library.' })
        .optional(),
};

export const DiscoverContentSourceSitePayloadSchema = z.strictObject(discoverConnectionFields).meta({
    id: 'DiscoverContentSourceSitePayload',
    description: 'The connection to inspect: an OAuth provider and a site. No content source needs to exist.',
});

export const DiscoverContentSourceSchemaPayloadSchema = z
    .strictObject({ ...discoverConnectionFields, ...discoverLibraryField })
    .meta({ id: 'DiscoverContentSourceSchemaPayload', description: 'The document library to read the schema of.' });

export const DiscoverContentSourceSamplePayloadSchema = z
    .strictObject({
        ...discoverConnectionFields,
        ...discoverLibraryField,
        folder_path: z
            .string()
            .meta({ description: 'A folder inside the library, e.g. `Contracts/2026`. Defaults to the whole library.' })
            .optional(),
        limit: z
            .number()
            .int()
            .min(1)
            .max(CONTENT_SOURCE_SAMPLE_MAX_LIMIT)
            .meta({ description: 'The most files to return. Defaults to 100.' })
            .optional(),
    })
    .meta({ id: 'DiscoverContentSourceSamplePayload', description: 'The folder to read a sample of files from.' });

export const DiscoverContentSourceFoldersPayloadSchema = z
    .strictObject({
        ...discoverConnectionFields,
        ...discoverLibraryField,
        folder_path: z
            .string()
            .meta({ description: 'The folder to list, e.g. `Contracts/2026`. Defaults to the library’s root.' })
            .optional(),
    })
    .meta({ id: 'DiscoverContentSourceFoldersPayload', description: 'The folder to list the subfolders of.' });

const inspectRootField = {
    root_id: z
        .string()
        .min(1)
        .meta({
            description:
                'Another root the source’s connection reaches, as `discover/roots` returned it. Defaults to the ' +
                'source’s own root.',
        })
        .optional(),
};

const inspectFolderFields = {
    folder_id: z
        .string()
        .min(1)
        .meta({ description: 'A folder, as a listing returned its `id`. Takes precedence over `folder_path`.' })
        .optional(),
    folder_path: z
        .string()
        .meta({
            description:
                'SharePoint only: a folder inside the library, e.g. `Contracts/2026`; empty for the library’s root.',
        })
        .optional(),
};

export const InspectContentSourceFoldersPayloadSchema = z
    .strictObject({ ...inspectRootField, ...inspectFolderFields })
    .meta({
        id: 'InspectContentSourceFoldersPayload',
        description:
            'The folder to list the subfolders of, through a content source’s connection. Defaults to the top of ' +
            'the root.',
    });

export const InspectContentSourceSchemaPayloadSchema = z.strictObject(inspectRootField).meta({
    id: 'InspectContentSourceSchemaPayload',
    description: 'The root to read the schema of, through a content source’s connection.',
});

export const InspectContentSourceSamplePayloadSchema = z
    .strictObject({
        ...inspectRootField,
        ...inspectFolderFields,
        limit: z
            .number()
            .int()
            .min(1)
            .max(CONTENT_SOURCE_SAMPLE_MAX_LIMIT)
            .meta({ description: 'The most files to return. Defaults to 100.' })
            .optional(),
    })
    .meta({
        id: 'InspectContentSourceSamplePayload',
        description:
            'The folder to read a sample of files from, through a content source’s connection. Defaults to what ' +
            'the source syncs in its own root, and to the top of another root.',
    });

const fileItemField = {
    item_id: z.string().min(1).meta({ description: 'The file, as a sample returned its `id`.' }),
};

export const DiscoverContentSourceFilePayloadSchema = z
    .strictObject({
        ...discoverConnectionFields,
        root_id: z.string().min(1).meta({
            description:
                'The document library of the file, as a sample returned its `root_id`. It must be a library of the site.',
        }),
        ...fileItemField,
    })
    .meta({
        id: 'DiscoverContentSourceFilePayload',
        description: 'A file of a document library to read without importing it. No content source needs to exist.',
    });

export const InspectContentSourceFilePayloadSchema = z.strictObject({ ...inspectRootField, ...fileItemField }).meta({
    id: 'InspectContentSourceFilePayload',
    description: 'A file to read without importing it, through a content source’s connection.',
});

export const ContentSourceFileDownloadSchema = z
    .strictObject({
        id: z.string(),
        name: z.string(),
        size: z.number().int().optional(),
        mime_type: z.string().optional(),
        too_large: z.boolean().meta({
            description: `True when the file is larger than \`max_bytes\`: no download URL is given.`,
        }),
        max_bytes: z.number().int().meta({ description: 'The largest file a download URL is given for.' }),
        download_url: z
            .string()
            .meta({
                description:
                    'The system’s short-lived, pre-authenticated URL of the file’s content. It grants access on its ' +
                    'own: never store or log it. Absent when the file is too large.',
            })
            .optional(),
    })
    .meta({
        id: 'ContentSourceFileDownload',
        description: `A file to read without importing it, up to ${CONTENT_SOURCE_FILE_READ_MAX_BYTES / (1024 * 1024)} MiB.`,
    });

export const ContentSourceRootSchema = z
    .strictObject({
        id: z.string().meta({ description: 'The identifier to pass as `root_id`.' }),
        name: z.string(),
        web_url: z.string().optional(),
    })
    .meta({
        id: 'ContentSourceRoot',
        description: 'What a source can sync from: a SharePoint document library, or a Box folder shared with the app.',
    });

export const ContentSourceRootsDiscoverySchema = z
    .strictObject({
        roots: z.array(ContentSourceRootSchema),
        current_root_id: z.string().meta({ description: 'The root the source syncs from now.' }).optional(),
        truncated: z.boolean().meta({ description: 'True when there are more roots than were read.' }),
    })
    .meta({ id: 'ContentSourceRootsDiscovery', description: 'The roots a content source’s connection reaches.' });

export const ContentSourceLibrarySchema = z
    .strictObject({
        id: z.string().meta({ description: 'The identifier of the library in its system.' }),
        name: z.string().meta({ description: 'The name to pass as `library_name`.' }),
        web_url: z.string().optional(),
    })
    .meta({ id: 'ContentSourceLibrary', description: 'A document library of a site.' });

export const ContentSourceSiteDiscoverySchema = z
    .strictObject({
        site_id: z.string(),
        name: z.string(),
        web_url: z.string().optional(),
        libraries: z.array(ContentSourceLibrarySchema),
    })
    .meta({ id: 'ContentSourceSiteDiscovery', description: 'A site and its document libraries.' });

export const ContentSourceFolderSchema = z
    .strictObject({
        id: z.string().meta({ description: 'The identifier of the folder in its system.' }),
        name: z.string(),
        path: z.string().meta({
            description: 'The path inside the library (SharePoint), or below All Files (Box). Pass `id` to go deeper.',
        }),
        child_count: z.number().int().meta({ description: 'How many files and folders it holds directly.' }).optional(),
    })
    .meta({ id: 'ContentSourceFolder', description: 'A folder a content source can reach.' });

export const ContentSourceFoldersDiscoverySchema = z
    .strictObject({
        root_id: z
            .string()
            .meta({
                description: 'The root read: a SharePoint library. Absent for Box, whose paths start at All Files.',
            })
            .optional(),
        root_name: z.string().optional(),
        folder_id: z.string().meta({ description: 'The folder listed.' }),
        folder_path: z.string().meta({ description: 'The folder listed. Empty for the top of the root.' }),
        folders: z.array(ContentSourceFolderSchema).meta({ description: 'Its direct subfolders, by name.' }),
        truncated: z.boolean().meta({ description: 'True when the folder holds more subfolders than were read.' }),
    })
    .meta({ id: 'ContentSourceFoldersDiscovery', description: 'The direct subfolders of a folder.' });

export const ContentSourceColumnTypeSchema = z
    .enum([
        'text',
        'number',
        'boolean',
        'currency',
        'date',
        'date_time',
        'choice',
        'lookup',
        'person',
        'managed_metadata',
        'url',
        'calculated',
        'location',
        'image',
        'approval_status',
        'unknown',
    ])
    .meta({ id: 'ContentSourceColumnType', description: 'The kind of value a library column holds.' });

export const ContentSourceColumnSchema = z
    .strictObject({
        name: z.string().meta({ description: 'The internal name: the key of the column in a file’s `fields`.' }),
        display_name: z.string(),
        description: z.string().optional(),
        type: ContentSourceColumnTypeSchema,
        required: z.boolean(),
        read_only: z.boolean(),
        multiple: z.boolean().meta({ description: 'Whether a file can hold several values.' }),
        choices: z.array(z.string()).meta({ description: 'The allowed values of a `choice` column.' }).optional(),
    })
    .meta({ id: 'ContentSourceColumn', description: 'A metadata column of a document library.' });

export const ContentSourceContentTypeSchema = z
    .strictObject({
        id: z.string(),
        name: z.string(),
        description: z.string().optional(),
        group: z.string().optional(),
        columns: z.array(ContentSourceColumnSchema),
    })
    .meta({
        id: 'ContentSourceContentType',
        description: 'A kind of document a library defines, with the columns its documents carry.',
    });

export const ContentSourceSchemaDiscoverySchema = z
    .strictObject({
        root_id: z
            .string()
            .meta({
                description: 'The root read: a SharePoint library. Absent for Box, whose paths start at All Files.',
            })
            .optional(),
        root_name: z.string().optional(),
        content_types: z.array(ContentSourceContentTypeSchema).meta({
            description:
                'The kinds of document the system defines, each with its columns: the document content types of a ' +
                'SharePoint library (folder and hidden ones left out), or the metadata templates of a Box enterprise.',
        }),
        columns: z.array(ContentSourceColumnSchema).meta({
            description:
                'Every visible column of a SharePoint library, whichever content type uses it. Empty for Box, whose ' +
                'fields are on its templates.',
        }),
        content_types_truncated: z.boolean().meta({
            description: 'True when there are more content types than were read.',
        }),
    })
    .meta({
        id: 'ContentSourceSchemaDiscovery',
        description: 'How a system describes its documents: content types or metadata templates, and their columns.',
    });

export const ContentSourceSampleFileSchema = z
    .strictObject({
        id: z.string(),
        name: z.string(),
        folder_path: z.string().meta({
            description: 'The folder of the file, inside the library (SharePoint) or below All Files (Box).',
        }),
        size: z.number().int().optional(),
        mime_type: z.string().optional(),
        web_url: z.string().optional(),
        modified_at: z.string().meta({ format: 'date-time' }).optional(),
        content_type: z.string().meta({ description: 'The name of the file’s content type.' }).optional(),
        fields: z.record(z.string(), z.unknown()).meta({
            description: 'The values of the file’s own columns, keyed by internal name. System fields are left out.',
        }),
    })
    .meta({ id: 'ContentSourceSampleFile', description: 'A file of a sample, with its metadata.' });

export const ContentSourceContentTypeCountSchema = z
    .strictObject({ name: z.string(), count: z.number().int() })
    .meta({ id: 'ContentSourceContentTypeCount' });

export const ContentSourceSampleDiscoverySchema = z
    .strictObject({
        root_id: z
            .string()
            .meta({
                description: 'The root read: a SharePoint library. Absent for Box, whose paths start at All Files.',
            })
            .optional(),
        root_name: z.string().optional(),

        files: z.array(ContentSourceSampleFileSchema),
        content_type_counts: z.array(ContentSourceContentTypeCountSchema).meta({
            description: 'How many sampled files have each content type, most frequent first.',
        }),
        folders_read: z.number().int(),
        truncated: z.boolean().meta({
            description: 'True when the folder holds more than was read: the counts describe a sample, not the whole.',
        }),
    })
    .meta({
        id: 'ContentSourceSampleDiscovery',
        description: 'A bounded sample of the files under a folder, spread over its subfolders.',
    });

export const ContentSourceFederationQuerySchema = z
    .strictObject({
        type: z.enum(['s3', 'gcs', 'azure-blob']).meta({ description: 'The bucket provider to set up.' }),
    })
    .meta({ id: 'ContentSourceFederationQuery' });

export const ContentSourceFederationSchema = z
    .strictObject({
        type: ContentSourceFederationQuerySchema.shape.type,
        issuer: z.string().meta({ description: 'The OIDC issuer of the region’s Vertesia tokens, to trust.' }),
        subject: z.string().meta({
            description:
                'The subject of every token this project’s bucket sources of this provider present. Trust it exactly.',
        }),
        audience: z
            .string()
            .meta({
                description:
                    'The audience of the tokens: for S3, the client ID to add to the IAM OIDC provider; for Azure, ' +
                    'the audience of the federated credential. Absent for Cloud Storage, where the audience is the ' +
                    'workload identity provider the source names.',
            })
            .optional(),
    })
    .meta({
        id: 'ContentSourceFederation',
        description:
            'What a bucket’s cloud account must trust before a bucket source of this project can read it: the ' +
            'issuer, subject and audience of the tokens Vertesia presents. It depends only on the project and the ' +
            'provider, so it can be set up before the source exists.',
    });

export const DiscoverS3FoldersPayloadSchema = z
    .strictObject({ type: z.literal('s3'), ...s3BindingFields, prefix: bucketPrefix.optional(), ...s3IdentityFields })
    .meta({ id: 'DiscoverS3FoldersPayload' });

export const DiscoverGcsFoldersPayloadSchema = z
    .strictObject({
        type: z.literal('gcs'),
        ...gcsBindingFields,
        prefix: bucketPrefix.optional(),
        ...gcsIdentityFields,
    })
    .meta({ id: 'DiscoverGcsFoldersPayload' });

export const DiscoverAzureBlobFoldersPayloadSchema = z
    .strictObject({
        type: z.literal('azure-blob'),
        ...azureBindingFields,
        prefix: bucketPrefix.optional(),
        ...azureIdentityFields,
    })
    .meta({ id: 'DiscoverAzureBlobFoldersPayload' });

export const DiscoverBucketFoldersPayloadSchema = z
    .discriminatedUnion('type', [
        DiscoverS3FoldersPayloadSchema,
        DiscoverGcsFoldersPayloadSchema,
        DiscoverAzureBlobFoldersPayloadSchema,
    ])
    .meta({
        id: 'DiscoverBucketFoldersPayload',
        description:
            'A bucket and the identity to read it with, and the prefix to list the folders of (the top of the bucket ' +
            'by default). No content source needs to exist, so this also tests the setup.',
    });
