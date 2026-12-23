import {
    BUCKET_CONTENT_SOURCE_TYPES,
    type BucketContentSourceType,
    CONTENT_SOURCE_MAX_SYNC_PATHS,
    type ContentSourceFederation,
    type ContentSourceReportAction,
    type ContentSourceReportEntry,
    type ContentSourceStatus,
    type ContentSourceSyncRound,
    type ContentSourceSyncSettings,
    type CreateContentSourcePayload,
    type ExternalContentSource,
    type UpdateContentSourcePayload,
} from '@vertesia/common';
import type { Command } from 'commander';
import { getClient } from '../client.js';

const SOURCE_TYPES = ['sharepoint', 'box', 'google-drive', ...BUCKET_CONTENT_SOURCE_TYPES] as const;
type SourceType = (typeof SOURCE_TYPES)[number];
const REPORT_ACTIONS: readonly ContentSourceReportAction[] = ['created', 'updated', 'deleted', 'skipped', 'failed'];
/** The largest page the report endpoint returns. */
const REPORT_PAGE_SIZE = 1000;

interface CreateOptions {
    type: string;
    name: string;
    oauthProvider?: string;
    reader?: string;
    drive?: string;
    allDrives?: boolean;
    mirrorPermissions?: string;
    siteUrl?: string;
    library?: string;
    folder?: string;
    folderId?: string;
    bucket?: string;
    region?: string;
    prefix?: string;
    roleArn?: string;
    expectedBucketOwner?: string;
    audience?: string;
    serviceAccount?: string;
    storageAccount?: string;
    container?: string;
    tenantId?: string;
    clientId?: string;
    locationRoot?: string;
    collection?: string;
    description?: string;
    interval?: string;
    schedule?: boolean;
    notifications?: boolean;
    json?: boolean;
}

interface UpdateOptions {
    name?: string;
    description?: string;
    interval?: string;
    schedule?: boolean;
    notifications?: boolean;
    json?: boolean;
}

function print(value: unknown) {
    console.log(JSON.stringify(value, null, 2));
}

function describeFolder(source: ExternalContentSource): string {
    if (source.type === 'sharepoint') {
        const folder = source.folder_path ? `/${source.folder_path}` : '';
        return `${source.site_url} → ${source.library_name}${folder}`;
    }
    if (source.type === 'google-drive')
        return source.selection.mode === 'all' ? 'All shared drives' : source.selection.drive_id;
    if (source.type === 's3') return `s3://${source.bucket}/${source.prefix} (${source.region})`;
    if (source.type === 'gcs') return `gs://${source.bucket}/${source.prefix}`;
    if (source.type === 'azure-blob') return `${source.storage_account}/${source.container}/${source.prefix}`;
    return `Box folder ${source.folder_id} (${source.folder_path || source.folder_name})`;
}

function describeSource(source: ExternalContentSource): string {
    const scheduled = source.sync.enabled ? `every ${source.sync.interval_minutes} min` : 'manual';
    const schedule = source.sync.enabled && source.sync.notifications ? `${scheduled} + on change` : scheduled;
    return `${source.id}  ${source.name}  [${source.type}]  ${describeFolder(source)}  (${source.location_root}, ${schedule})`;
}

function describeRound(label: string, round: ContentSourceSyncRound): string {
    const { counts } = round;
    const end = round.finished_at ? ` → ${round.finished_at}` : '';
    const parts = [
        `listed ${counts.listed}`,
        `created ${counts.created}`,
        `updated ${counts.updated}`,
        `unchanged ${counts.unchanged}`,
        `deleted ${counts.deleted}`,
        `skipped ${counts.skipped}`,
        `failed ${counts.failed}`,
    ];
    const swept = round.swept === undefined ? '' : round.swept ? ', swept' : ', not swept';
    const reasons = Object.entries(round.skipped_by_reason ?? {})
        .map(([reason, count]) => `${reason} ${count}`)
        .join(', ');
    const skipped = reasons ? `\n    skipped: ${reasons}` : '';
    const error = round.error ? `\n    error: ${round.error}` : '';
    const id = round.id ? ` (round ${round.id})` : '';
    return `${label}: ${round.kind} ${round.started_at}${end}${id}\n    ${parts.join(', ')}${swept}${skipped}${error}`;
}

function describeEntry(entry: ContentSourceReportEntry): string {
    const where =
        entry.kind === 'folder'
            ? `folder ${entry.path || '/'}`
            : entry.path
              ? `${entry.path}/${entry.name}`
              : entry.name;
    const details = [
        entry.changes?.length ? `changed: ${entry.changes.join(', ')}` : '',
        entry.reason ? `reason: ${entry.reason}` : '',
        entry.error ? `error: ${entry.error}` : '',
        entry.object_id ? `document ${entry.object_id}` : '',
    ].filter(Boolean);
    return `${entry.action.padEnd(7)}  ${where}${details.length ? `  (${details.join('; ')})` : ''}`;
}

function parseAction(value: string | undefined): ContentSourceReportAction | undefined {
    if (value === undefined) {
        return undefined;
    }
    const action = REPORT_ACTIONS.find((candidate) => candidate === value);
    if (!action) {
        throw new Error(`Invalid action "${value}": expected ${REPORT_ACTIONS.join(', ')}`);
    }
    return action;
}

function parseLimit(value: string | undefined): number | undefined {
    if (value === undefined) {
        return undefined;
    }
    const limit = Number(value);
    if (!Number.isInteger(limit) || limit < 1) {
        throw new Error('Invalid limit: expected a positive whole number');
    }
    return limit;
}

function describeStatus(status: ContentSourceStatus): string {
    const lines = [`state: ${status.state}`];
    if (status.permissions) {
        const { state, refreshed_at, unresolved } = status.permissions;
        lines.push(
            `Permissions ${state} · ${unresolved} unresolved${refreshed_at ? ` · verified ${refreshed_at}` : ''}`,
        );
    }
    if (status.error) {
        lines.push(`error: ${status.error}`);
    }
    if (status.current_round) {
        lines.push(describeRound('current', status.current_round));
    }
    if (status.last_round) {
        lines.push(describeRound('last', status.last_round));
    }
    const earlier = (status.recent_rounds ?? []).filter((round) => round.id !== status.last_round?.id);
    if (earlier.length > 0) {
        lines.push('earlier rounds:');
        for (const round of earlier) {
            lines.push(
                `    ${round.id}  ${round.kind} ${round.started_at}  created ${round.counts.created}, ` +
                    `updated ${round.counts.updated}, deleted ${round.counts.deleted}, ` +
                    `skipped ${round.counts.skipped}, failed ${round.counts.failed}`,
            );
        }
    }
    if (status.cursor_taken_at) {
        lines.push(`changes read since: ${status.cursor_taken_at}`);
    }
    if (status.next_sync_at) {
        lines.push(`next sync: ${status.next_sync_at}`);
    }
    if (status.notifications) {
        const { state, last_notification_at, error } = status.notifications;
        lines.push(
            `change notifications: ${state}` +
                (last_notification_at ? ` · last ${last_notification_at}` : '') +
                (error ? ` · ${error}` : ''),
        );
    }
    return lines.join('\n');
}

function parseInterval(value: string | undefined): number | undefined {
    if (value === undefined) {
        return undefined;
    }
    const minutes = Number(value);
    if (!Number.isInteger(minutes) || minutes < 1) {
        throw new Error('Invalid interval: expected a whole number of minutes');
    }
    return minutes;
}

function parseType(value: string): SourceType {
    const type = SOURCE_TYPES.find((candidate) => candidate === value);
    if (!type) {
        throw new Error(`Invalid type "${value}": expected ${SOURCE_TYPES.join(', ')}`);
    }
    return type;
}

function parseBucketType(value: string): BucketContentSourceType {
    const type = BUCKET_CONTENT_SOURCE_TYPES.find((candidate) => candidate === value);
    if (!type) {
        throw new Error(`Invalid type "${value}": expected ${BUCKET_CONTENT_SOURCE_TYPES.join(', ')}`);
    }
    return type;
}

/** Collects a repeatable option. */
function collect(value: string, previous: string[] = []): string[] {
    return [...previous, value];
}

/** The options a bucket type needs, named as on the command line, missing from `options`. */
function missingOptions(options: CreateOptions, required: Array<[keyof CreateOptions, string]>): string[] {
    return required.filter(([key]) => !options[key]).map(([, flag]) => flag);
}

function bucketPayload(type: BucketContentSourceType, options: CreateOptions) {
    const required: Record<BucketContentSourceType, Array<[keyof CreateOptions, string]>> = {
        s3: [
            ['bucket', '--bucket'],
            ['region', '--region'],
            ['roleArn', '--role-arn'],
        ],
        gcs: [
            ['bucket', '--bucket'],
            ['audience', '--audience'],
            ['serviceAccount', '--service-account'],
        ],
        'azure-blob': [
            ['storageAccount', '--storage-account'],
            ['container', '--container'],
            ['tenantId', '--tenant-id'],
            ['clientId', '--client-id'],
        ],
    };
    const missing = missingOptions(options, required[type]);
    if (missing.length > 0) {
        throw new Error(`${missing.join(', ')} ${missing.length === 1 ? 'is' : 'are'} required for a ${type} source`);
    }
    const prefix = options.prefix ? { prefix: options.prefix } : {};
    if (type === 's3') {
        return {
            type,
            bucket: options.bucket as string,
            region: options.region as string,
            ...prefix,
            role_arn: options.roleArn as string,
            ...(options.expectedBucketOwner ? { expected_bucket_owner: options.expectedBucketOwner } : {}),
        };
    }
    if (type === 'gcs') {
        return {
            type,
            bucket: options.bucket as string,
            ...prefix,
            audience: options.audience as string,
            service_account: options.serviceAccount as string,
        };
    }
    return {
        type,
        storage_account: options.storageAccount as string,
        container: options.container as string,
        ...prefix,
        tenant_id: options.tenantId as string,
        client_id: options.clientId as string,
    };
}

function describeFederation(federation: ContentSourceFederation): string {
    const lines = [`issuer:   ${federation.issuer}`, `subject:  ${federation.subject}`];
    lines.push(
        `audience: ${federation.audience ?? 'the full name of your workload identity provider (--audience of create)'}`,
    );
    return lines.join('\n');
}

/**
 * The sync settings an option set asks for, or undefined when it names none. Change notifications are sent only
 * when the option names them, so an update of the interval leaves them as they are.
 */
function syncSettings(
    options: { interval?: string; schedule?: boolean; notifications?: boolean },
    current?: ContentSourceSyncSettings,
): ContentSourceSyncSettings | undefined {
    const interval = parseInterval(options.interval);
    if (interval === undefined && options.schedule === undefined && options.notifications === undefined) {
        return undefined;
    }
    return {
        // Asking for notifications turns the schedule on, whatever it was: they are only sent with it. Asking for an
        // interval turns it on for a new source.
        enabled: options.schedule ?? (options.notifications === true || (current?.enabled ?? interval !== undefined)),
        interval_minutes: interval ?? current?.interval_minutes ?? 60,
        ...(options.notifications === undefined ? {} : { notifications: options.notifications }),
    };
}

function createPayload(options: CreateOptions): CreateContentSourcePayload {
    const type = parseType(options.type);
    const sync = syncSettings(options);
    const common = {
        name: options.name,

        ...(options.description ? { description: options.description } : {}),
        ...(options.locationRoot ? { location_root: options.locationRoot } : {}),
        ...(options.collection ? { collection_id: options.collection } : {}),
        ...(sync ? { sync } : {}),
    };
    if (type === 's3' || type === 'gcs' || type === 'azure-blob') {
        return { ...common, ...bucketPayload(type, options) };
    }
    if (type === 'google-drive') {
        if (!options.reader || Boolean(options.drive) === Boolean(options.allDrives)) {
            throw new Error('Supply --reader and exactly one of --drive or --all-drives');
        }
        return {
            ...common,
            type,
            ...(options.mirrorPermissions && {
                permissions: {
                    mode: 'source',
                    provider: 'google-drive',
                    scim_connection_id: options.mirrorPermissions,
                },
            }),
            reader_binding_id: options.reader,
            selection: options.drive ? { mode: 'single', drive_id: options.drive } : { mode: 'all' },
        };
    }
    if (!options.oauthProvider) throw new Error('--oauth-provider is required for this source');
    if (type === 'sharepoint') {
        if (!options.siteUrl) {
            throw new Error('--site-url is required for a SharePoint source');
        }
        return {
            ...common,
            type,
            oauth_provider_id: options.oauthProvider,
            site_url: options.siteUrl,
            ...(options.library ? { library_name: options.library } : {}),
            ...(options.folder ? { folder_path: options.folder } : {}),
        };
    }
    if (!options.folderId) {
        throw new Error('--folder-id is required for a Box source');
    }
    return { ...common, type, oauth_provider_id: options.oauthProvider, folder_id: options.folderId };
}

export function registerContentSourcesCommand(program: Command) {
    const command = program
        .command('content-sources')
        .description(
            'Sync folders of SharePoint, Box or Google Drive, and prefixes of S3, Cloud Storage or Azure Blob Storage ' +
                'buckets, into the project without copying their files.',
        );

    command
        .command('configure-drive-reader <audience> <service-account>')
        .action(async (audience: string, service: string) =>
            print(
                await (await getClient(program)).googleDriveReaders.configure({ audience, service_account: service }),
            ),
        );
    command
        .command('shared-drives <reader>')
        .action(async (reader: string) => print(await (await getClient(program)).googleDriveReaders.drives(reader)));
    command
        .command('disconnect-drive-reader <reader>')
        .action(async (reader: string) =>
            print(await (await getClient(program)).googleDriveReaders.disconnect(reader)),
        );

    command
        .command('federation')
        .description(
            "What a bucket's cloud account must trust before a bucket source of this project can read it: the " +
                'issuer, subject and audience of the tokens Vertesia presents.',
        )
        .requiredOption('--type <type>', BUCKET_CONTENT_SOURCE_TYPES.join(', '))
        .option('--json', 'Print the trust information as JSON')
        .action(async (options: { type: string; json?: boolean }) => {
            const type = parseBucketType(options.type);
            const federation = await (await getClient(program)).contentSources.federation(type);
            console.log(options.json ? JSON.stringify(federation, null, 2) : describeFederation(federation));
        });

    command
        .command('list')
        .description('List the content sources of the project.')
        .option('--json', 'Print the full sources as JSON')
        .action(async (options: { json?: boolean }) => {
            const sources = await (await getClient(program)).contentSources.list();
            if (options.json) {
                print(sources);
                return;
            }
            for (const source of sources) {
                console.log(describeSource(source));
            }
        });

    command
        .command('get <id>')
        .description('Show a content source.')
        .action(async (id: string) => print(await (await getClient(program)).contentSources.retrieve(id)));

    command
        .command('create')
        .description('Register a folder after checking it with the system, then start its first sync.')
        .requiredOption('--type <type>', SOURCE_TYPES.join(', '))
        .requiredOption('--name <name>', 'Unique name in the project')
        .option('--reader <id>', 'Google Drive federated reader')
        .option('--drive <id>', 'One shared drive')
        .option('--mirror-permissions <scim-key-id>', 'Mirror read permissions through the reader’s SCIM connection')
        .option('--all-drives', 'All current and future shared drives of the reader')
        .option(
            '--oauth-provider <id>',
            'OAuth provider of the project (grant type client_credentials) that issues the tokens of the system',
        )
        .option('--site-url <url>', 'SharePoint: site URL, e.g. https://contoso.sharepoint.com/sites/legal')
        .option('--library <name>', "SharePoint: document library name (defaults to the site's default library)")
        .option('--folder <path>', 'SharePoint: folder inside the library, e.g. Contracts/2026')
        .option('--folder-id <id>', "Box: folder ID, shared with the Box app's service account")
        .option('--bucket <name>', 'S3 and Cloud Storage: bucket name')
        .option('--region <region>', 'S3: bucket region, e.g. eu-west-1')
        .option('--prefix <prefix>', 'Buckets: key prefix to cover, e.g. reports/2026/ (defaults to the whole bucket)')
        .option('--role-arn <arn>', 'S3: IAM role Vertesia assumes (see `content-sources federation --type s3`)')
        .option('--expected-bucket-owner <account>', 'S3: AWS account that must own the bucket')
        .option('--audience <provider>', 'Cloud Storage: full name of the workload identity provider')
        .option('--service-account <email>', 'Cloud Storage: service account Vertesia impersonates')
        .option('--storage-account <name>', 'Azure Blob Storage: storage account name')
        .option('--container <name>', 'Azure Blob Storage: container name')
        .option('--tenant-id <guid>', 'Azure Blob Storage: Microsoft Entra tenant of the identity')
        .option('--client-id <guid>', 'Azure Blob Storage: client ID of the app or managed identity')
        .option('--location-root <location>', 'Location root for synced documents (defaults to /<type>/<name>)')
        .option('--collection <id>', 'Collection to add synced documents to')
        .option('--description <text>', 'Description')
        .option('--interval <minutes>', 'Minutes between scheduled syncs (enables the schedule)')
        .option('--schedule', 'Enable the schedule, every 60 minutes unless --interval is given')
        .option(
            '--notifications',
            'SharePoint: also sync as soon as the library notifies a change (enables the schedule)',
        )
        .option('--json', 'Print the created source as JSON')
        .action(async (options: CreateOptions) => {
            const source = await (await getClient(program)).contentSources.create(createPayload(options));
            if (options.json) {
                print(source);
            } else {
                console.log(`Created ${describeSource(source)}`);
            }
        });

    command
        .command('update <id>')
        .description('Change the name, description or schedule. Also restarts a sync whose credentials were refused.')
        .option('--name <name>', 'New name')
        .option('--description <text>', 'New description')
        .option('--interval <minutes>', 'Minutes between scheduled syncs')
        .option('--schedule', 'Enable the schedule')
        .option('--no-schedule', 'Disable the schedule: sync only on request')
        .option('--notifications', 'SharePoint: also sync as soon as the library notifies a change')
        .option('--no-notifications', 'Sync on the schedule only')
        .option('--json', 'Print the updated source as JSON')
        .action(async (id: string, options: UpdateOptions) => {
            const client = await getClient(program);
            const wantsSync =
                options.interval !== undefined || options.schedule !== undefined || options.notifications !== undefined;
            const current = wantsSync ? (await client.contentSources.retrieve(id)).sync : undefined;
            const sync = syncSettings(options, current);
            const payload: UpdateContentSourcePayload = {
                ...(options.name ? { name: options.name } : {}),
                ...(options.description !== undefined ? { description: options.description } : {}),
                ...(sync ? { sync } : {}),
            };
            const source = await client.contentSources.update(id, payload);
            if (options.json) {
                print(source);
            } else {
                console.log(`Updated ${describeSource(source)}`);
            }
        });

    command
        .command('delete <id>')
        .description('Stop the sync and remove the source. Synced documents are kept.')
        .action(async (id: string) => print(await (await getClient(program)).contentSources.delete(id)));

    command
        .command('sync <id>')
        .description(
            'Sync now: read the changes, or with --full, list the whole folder and remove deleted files. A bucket ' +
                'source lists its whole prefix on every sync, or only the --path given.',
        )
        .option('--full', 'List the whole folder again')
        .option(
            '--path <path>',
            'Buckets: import only this key, or this folder when it ends with /, relative to the source prefix ' +
                `(repeatable, at most ${CONTENT_SOURCE_MAX_SYNC_PATHS})`,
            collect,
        )
        .option('--json', 'Print the status as JSON')
        .action(async (id: string, options: { full?: boolean; path?: string[]; json?: boolean }) => {
            if (options.path && options.path.length > CONTENT_SOURCE_MAX_SYNC_PATHS) {
                throw new Error(`At most ${CONTENT_SOURCE_MAX_SYNC_PATHS} --path options`);
            }
            const status = await (await getClient(program)).contentSources.sync(id, {
                ...(options.full ? { full: true } : {}),
                ...(options.path?.length ? { paths: options.path } : {}),
            });
            console.log(options.json ? JSON.stringify(status, null, 2) : describeStatus(status));
        });

    command
        .command('status <id>')
        .description("Show the sync's state, its current and last rounds, and the next scheduled sync.")
        .option('--json', 'Print the status as JSON')
        .action(async (id: string, options: { json?: boolean }) => {
            const status = await (await getClient(program)).contentSources.status(id);
            console.log(options.json ? JSON.stringify(status, null, 2) : describeStatus(status));
        });

    command
        .command('report <id> [round]')
        .description(
            'List what a sync round did with each file: created, updated, deleted, skipped or failed. ' +
                'Defaults to the current round, or the last one; round IDs are in the status.',
        )
        .option('--action <action>', `Only one action: ${REPORT_ACTIONS.join(', ')}`)
        .option('--limit <count>', 'Stop after this many entries')
        .option('--json', 'Print the entries as JSON')
        .action(
            async (
                id: string,
                round: string | undefined,
                options: { action?: string; limit?: string; json?: boolean },
            ) => {
                const action = parseAction(options.action);
                const limit = parseLimit(options.limit);
                const client = await getClient(program);
                let roundId = round;
                if (!roundId) {
                    const status = await client.contentSources.status(id);
                    roundId = status.current_round?.id ?? status.last_round?.id;
                    if (!roundId) {
                        throw new Error('This source has no round with a report yet');
                    }
                }
                const entries: ContentSourceReportEntry[] = [];
                let cursor: string | undefined;
                do {
                    const remaining = limit === undefined ? REPORT_PAGE_SIZE : limit - entries.length;
                    const page = await client.contentSources.report(id, roundId, {
                        ...(action ? { action } : {}),
                        ...(cursor ? { cursor } : {}),
                        limit: Math.min(REPORT_PAGE_SIZE, remaining),
                    });
                    entries.push(...page.entries);
                    cursor = page.next_cursor;
                } while (cursor && (limit === undefined || entries.length < limit));

                if (options.json) {
                    print({ round_id: roundId, entries, ...(cursor ? { truncated: true } : {}) });
                    return;
                }
                console.log(`round ${roundId}: ${entries.length} entries${cursor ? ' (more not shown)' : ''}`);
                for (const entry of entries) {
                    console.log(describeEntry(entry));
                }
            },
        );
}
