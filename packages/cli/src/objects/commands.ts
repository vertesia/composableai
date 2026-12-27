import { createReadStream, createWriteStream, type Dirent, type Stats } from 'node:fs';
import { readdir, stat } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream as NodeReadableStream } from 'node:stream/web';
import type { VertesiaClient } from '@vertesia/client';
import { NodeStreamSource } from '@vertesia/client/node';
import type {
    ComplexSearchPayload,
    ContentObject,
    ContentObjectTypeItem,
    ContentQueryPayload,
    ContentQueryResult,
    ObjectSearchPayload,
    ProjectedContentObjectApiResponse,
    UpdateContentObjectPayload,
} from '@vertesia/common';
import type { Command } from 'commander';
import enquirer from 'enquirer';
import { glob } from 'glob';
import mime from 'mime';
import { getClient } from '../client.js';
import { type CliOptions, getStringOption, hasErrorCode } from '../utils/options.js';

const { prompt } = enquirer;

const AUTOMATIC_TYPE_SELECTION = 'auto';
const AUTOMATIC_TYPE_SELECTION_DESC = 'Auto (Vertesia will analyze the file and select the most appropriate type)';
const TYPE_SELECTION_ERROR = 'TypeSelectionError';

interface JsonOutputOptions {
    json?: boolean;
}

interface ListObjectsOptions extends JsonOutputOptions {
    limit?: string;
    skip?: string;
}

interface SearchObjectsOptions extends JsonOutputOptions {
    limit?: string;
    type?: string;
    path?: string;
    select?: string;
}

interface QueryObjectsOptions extends JsonOutputOptions {
    dsl?: string;
    allRevisions?: boolean;
}

type CreateObjectOptions = CliOptions<{
    name?: string;
    type?: string;
    path?: string;
    mime?: string;
    recursive?: boolean;
}>;

type DownloadObjectOptions = CliOptions<{
    output?: string;
}>;

interface TypeChoice {
    name: string;
    value: string;
}

interface TypePromptState {
    focused: TypeChoice;
}

function splitInChunksWithSize<T>(arr: Array<T>, size: number): T[][] {
    if (size < 1) {
        return [];
    }
    const chunks: T[][] = [];
    const len = arr.length;
    let i = 0;
    while (i < len) {
        chunks.push(arr.slice(i, i + size));
        i += size;
    }
    return chunks;
}

function splitInChunks<T>(arr: Array<T>, chunksCount: number): T[][] {
    if (arr.length < 1) {
        return [];
    }
    if (chunksCount <= arr.length) {
        const size = Math.ceil(arr.length / chunksCount);
        return splitInChunksWithSize(arr, size);
    } else {
        return [arr];
    }
}

async function listFilesInDirectory(dir: string, recursive = false): Promise<string[]> {
    return await readdir(dir, {
        withFileTypes: true,
        recursive,
    }).then((entries: Dirent[]) =>
        entries
            .filter((ent) => {
                // exclude hidden files and include only file with extensions
                return ent.isFile() && ent.name.lastIndexOf('.') > 0;
            })
            .map((ent) => {
                // Node.js 24 exposes parentPath; fallback to dir for older generated/runtime shapes.
                const parentPath = 'parentPath' in ent ? (ent as Dirent & { parentPath: string }).parentPath : dir;
                return join(parentPath, ent.name);
            }),
    );
}

export async function createObject(program: Command, files: string[], options: CreateObjectOptions) {
    if (files.length === 0) {
        return 'No files specified';
    }
    const file = files[0];
    if (files.length > 1) {
        options.type = await resolveObjectType(program, options.type, 'Select a Type');
        return await createObjectFromFiles(program, files, options);
    }
    if (file.indexOf('*') > -1 || file.includes('://')) {
        // No prompt here, as before; an explicit --type still has to be resolved to a type id.
        if (options.type) {
            options.type = await resolveObjectType(program, options.type);
        }
        if (file.includes('://')) {
            return await createObjectFromExternalSource(await getClient(program), file, options);
        }
        return await createObjectFromFiles(program, await glob(file), options);
    }

    const path = resolve(file);
    let stats: Stats;
    try {
        stats = await stat(path);
    } catch (err: unknown) {
        if (hasErrorCode(err, 'ENOENT')) {
            console.error('No such file or directory: ', path);
            process.exit(2);
        }
        console.error(err);
        process.exit(2);
    }
    if (stats.isFile()) {
        options.type = await resolveObjectType(program, options.type, 'Select a Type');
        return await createObjectFromFile(program, path, options);
    }
    if (stats.isDirectory()) {
        options.type = await resolveObjectType(
            program,
            options.type,
            'Select a Type (the type will be used for all the files in the directory)',
        );
        const dirFiles = await listFilesInDirectory(path, options.recursive ?? false);
        return await createObjectFromFiles(program, dirFiles, options);
    }
}

/**
 * Resolves `--type` (a type name, a type id or "auto") to a type id, or prompts when it is not given.
 * Returns undefined for "auto", which lets the server pick the type.
 */
async function resolveObjectType(program: Command, type: string | undefined, promptMessage?: string) {
    const types = await listTypes(program);
    let value: string;
    if (type) {
        value = findTypeValue(types, type);
        if (value === TYPE_SELECTION_ERROR) {
            console.error(`${type} is not an existing type`);
            process.exit(2);
        }
    } else if (promptMessage) {
        // `limit` is a select option enquirer's typings omit, so pass the question as a variable.
        const question = {
            type: 'select',
            name: 'type',
            message: promptMessage,
            choices: types,
            limit: 10,
            result(this: TypePromptState) {
                return this.focused.value;
            },
        };
        value = (await prompt<{ type: string }>(question)).type;
    } else {
        return undefined;
    }
    return value === AUTOMATIC_TYPE_SELECTION ? undefined : value;
}

export async function createObjectFromFiles(program: Command, files: string[], options: CreateObjectOptions) {
    if (!options) options = {};
    // split in 10 chunks
    const chunks = splitInChunks(files, 10);
    await Promise.all(
        chunks.map(async (chunk) => {
            for (const file of chunk) {
                await createObjectFromFile(program, file, options);
            }
        }),
    );
}

export async function createObjectFromFile(program: Command, file: string, options: CreateObjectOptions) {
    const client = await getClient(program);
    let res: ContentObject;
    if (/^(s3|gs|az):\/\//.test(file)) {
        res = await createObjectFromExternalSource(client, file, options);
    } else {
        res = await createObjectFromLocalFile(client, file, options);
    }
    console.log('Created object', res.id);
    return res;
}

export async function createObjectFromLocalFile(client: VertesiaClient, file: string, options: CreateObjectOptions) {
    const fileName = basename(file);
    const stream = createReadStream(file);

    const content = new NodeStreamSource(stream, fileName);
    const mime_type = getStringOption(options.mime) || mime.getType(file);
    if (mime_type) {
        content.type = mime_type;
    }

    const res = await client.objects.create({
        name: options.name || fileName,
        type: options.type,
        location: options.path,
        content: content,
    });

    return res;
}

async function createObjectFromExternalSource(client: VertesiaClient, uri: string, options: CreateObjectOptions) {
    return client.objects.createFromExternalSource(uri, {
        name: options.name,
        type: options.type,
        location: options.path,
    });
}

export async function updateObject(
    program: Command,
    objectId: string,
    type: string,
    _options: Record<string, unknown>,
) {
    const types = await listTypes(program);
    let searchedType: string | undefined = findTypeValue(types, type);
    if (searchedType === TYPE_SELECTION_ERROR) {
        console.error(`${type} is not an existing type`);
        process.exit(2);
    }
    if (searchedType === AUTOMATIC_TYPE_SELECTION) {
        searchedType = undefined;
    }
    const payload: UpdateContentObjectPayload = { type: searchedType };
    const client = await getClient(program);
    console.log(await client.objects.update(objectId, payload));
}

export async function deleteObject(program: Command, objectId: string, _options: Record<string, unknown>) {
    const client = await getClient(program);
    await client.objects.delete(objectId);
}

export async function getObject(program: Command, objectId: string, _options: Record<string, unknown>) {
    const client = await getClient(program);
    const object = await client.objects.retrieve(objectId);
    console.log(object);
}

export async function getObjectText(program: Command, objectId: string, options: JsonOutputOptions) {
    const client = await getClient(program);
    const text = await client.objects.getObjectText(objectId);
    if (options.json) {
        printJson(text);
        return;
    }
    console.log(text.text);
}

interface IntakeCostOptions extends JsonOutputOptions {
    limit?: string;
}

function formatUsd(amount: number): string {
    return `$${amount.toFixed(amount < 0.01 ? 6 : 4)}`;
}

export async function getObjectIntakeCost(program: Command, objectId: string, options: IntakeCostOptions) {
    const limit = options.limit === undefined ? undefined : Number(options.limit);
    if (limit !== undefined && (!Number.isInteger(limit) || limit < 1 || limit > 200)) {
        throw new Error('Invalid limit: expected an integer from 1 to 200');
    }
    const client = await getClient(program);
    const cost = await client.objects.getIntakeCost(objectId, limit === undefined ? undefined : { limit });
    if (options.json) {
        printJson(cost);
        return;
    }
    const unpriced = cost.unpriced_calls ? `, ${cost.unpriced_calls} unpriced` : '';
    const acrossVersions = cost.versions.length > 1;
    const versions = acrossVersions ? ` across ${cost.versions.length} versions` : '';
    console.log(
        `${formatUsd(cost.cost_usd)} over ${cost.run_count} intake run(s)${versions}, ` +
            `${cost.priced_calls} priced call(s)${unpriced}`,
    );
    if (cost.versions.length === 1 && !cost.versions[0].head) {
        console.log('An earlier version: only its own runs. The latest version covers all of them.');
    }
    for (const run of cost.runs) {
        const type = run.content_type_name ?? run.content_type_id ?? '-';
        const outcome = run.outcome ?? 'not reported';
        const version = acrossVersions ? `  ${run.object_id}` : '';
        console.log(
            `${run.started_at}  ${outcome.padEnd(12)} ${formatUsd(run.cost_usd).padStart(11)}  ${type}${version}`,
        );
    }
}

interface IntakeCostSummaryOptions extends JsonOutputOptions {
    from?: string;
    to?: string;
    resolution?: string;
    contentType?: string;
}

const INTAKE_COST_RESOLUTIONS = ['hour', 'day', 'week', 'month'] as const;

export async function getIntakeCostSummary(program: Command, options: IntakeCostSummaryOptions) {
    const resolution = options.resolution;
    if (resolution !== undefined && !INTAKE_COST_RESOLUTIONS.some((value) => value === resolution)) {
        throw new Error(`Invalid resolution: expected one of ${INTAKE_COST_RESOLUTIONS.join(', ')}`);
    }
    const client = await getClient(program);
    const summary = await client.store.cost.getIntakeCostSummary({
        ...(options.from ? { from: options.from } : {}),
        ...(options.to ? { to: options.to } : {}),
        ...(resolution ? { resolution: resolution as (typeof INTAKE_COST_RESOLUTIONS)[number] } : {}),
        ...(options.contentType ? { content_type_id: options.contentType } : {}),
    });
    if (options.json) {
        printJson(summary);
        return;
    }
    const { totals } = summary;
    const unpriced = totals.unpriced_calls ? `, ${totals.unpriced_calls} unpriced` : '';
    console.log(`Intake cost from ${summary.from} to ${summary.to}`);
    console.log(
        `${formatUsd(totals.cost_usd)} over ${totals.run_count} intake run(s) on ${totals.document_count} document(s), ` +
            `${totals.priced_calls} priced call(s)${unpriced}`,
    );
    if (summary.per_page) {
        const page = summary.per_page;
        console.log(
            `Per page: ${formatUsd(page.average_usd)} on average, median ${formatUsd(page.median_usd)}, ` +
                `p95 ${formatUsd(page.p95_usd)} (${page.page_count} page(s) over ${page.run_count} run(s))`,
        );
    }
    if (summary.by_content_nature.length > 0) {
        console.log('\nBy kind of content:');
        for (const group of summary.by_content_nature) {
            const perDocument = formatUsd(group.cost_usd / group.document_count);
            const perMinute =
                group.cost_per_minute_usd === undefined ? '' : `, ${formatUsd(group.cost_per_minute_usd)} per minute`;
            console.log(
                `  ${formatUsd(group.cost_usd).padStart(11)}  ${group.content_nature ?? '(unknown)'}: ` +
                    `${group.document_count} document(s), ${perDocument} each${perMinute}`,
            );
        }
    }
    if (summary.by_content_type.length > 0) {
        console.log('\nBy content type:');
        for (const group of summary.by_content_type) {
            const type = group.content_type_name ?? group.content_type_id ?? '(no type)';
            console.log(
                `  ${formatUsd(group.cost_usd).padStart(11)}  ${String(group.run_count).padStart(6)} run(s)  ${type}`,
            );
        }
    }
    if (summary.top_documents.length > 0) {
        console.log('\nMost expensive documents:');
        for (const document of summary.top_documents) {
            const name = document.name ?? '(no access)';
            console.log(`  ${formatUsd(document.cost_usd).padStart(11)}  ${document.object_id}  ${name}`);
        }
    }
}

export async function listObjects(program: Command, folderPath: string | undefined, options: ListObjectsOptions) {
    const client = await getClient(program);
    const payload: ObjectSearchPayload = {
        limit: readOptionalIntegerOption(options.limit),
        offset: readOptionalIntegerOption(options.skip),
    };
    if (folderPath) {
        payload.query = { location: folderPath };
    }
    const objects = await client.objects.list(payload);
    if (options.json) {
        printJson(objects);
        return;
    }
    printObjectItems(objects);
}

export async function searchObjects(program: Command, query: string, options: SearchObjectsOptions) {
    const client = await getClient(program);
    const payload: ComplexSearchPayload = {
        limit: readOptionalIntegerOption(options.limit) ?? 20,
        select: options.select,
        query: {
            full_text: query,
            ...(options.type ? { type: options.type } : {}),
            ...(options.path ? { location: options.path } : {}),
        },
    };
    const results = await client.objects.search(payload);
    if (options.json) {
        printJson(results);
        return;
    }
    printObjectItems(results.results);
    if (results.facets.total !== undefined) {
        console.error(`Found ${results.facets.total} results`);
    }
}

export async function queryObjects(program: Command, options: QueryObjectsOptions) {
    const payload = readQueryPayload(options);
    const client = await getClient(program);
    const result = await client.query.execute(payload);
    if (options.json) {
        printJson(result);
        return;
    }
    printQueryResult(result);
}

export async function listTypes(program: Command): Promise<TypeChoice[]> {
    const types: TypeChoice[] = [];
    types.push({ name: AUTOMATIC_TYPE_SELECTION_DESC, value: AUTOMATIC_TYPE_SELECTION });

    const client = await getClient(program);
    const platformTypes: ContentObjectTypeItem[] = await client.types.list();
    for (const type of platformTypes) {
        types.push({ name: type.name, value: type.id });
    }
    return types;
}

export function findTypeValue(types: TypeChoice[], name: string) {
    // `value` is the type id, or "auto" for the automatic choice.
    const type = types.find((type) => type.name === name || type.value === name);
    return type ? type.value : TYPE_SELECTION_ERROR;
}

export async function downloadObjectContent(program: Command, objectId: string, options: DownloadObjectOptions) {
    const client = await getClient(program);

    // Get object to find content source and name
    const object = await client.objects.retrieve(objectId);
    const contentSource = await client.objects.getContentSource(objectId);

    if (!contentSource?.source) {
        console.error('Object has no downloadable content');
        process.exit(1);
    }

    const body = await client.files.downloadFile(contentSource.source);
    const outputPath = getStringOption(options.output) || object.name;
    const nodeStream = Readable.fromWeb(body as NodeReadableStream<Uint8Array>);
    const writeStream = createWriteStream(outputPath);
    await pipeline(nodeStream, writeStream);

    console.log(`Downloaded to: ${outputPath}`);
}

function readOptionalIntegerOption(value: string | undefined): number | undefined {
    if (value === undefined || value === '') {
        return undefined;
    }
    const parsed = Number.parseInt(value, 10);
    if (!Number.isFinite(parsed) || parsed < 0) {
        console.error(`Invalid numeric option: ${value}`);
        process.exit(2);
    }
    return parsed;
}

function readQueryPayload(options: QueryObjectsOptions): ContentQueryPayload {
    if (!options.dsl) {
        console.error('Specify --dsl with a JSON object.');
        process.exit(2);
    }
    try {
        const dsl = JSON.parse(options.dsl ?? '');
        if (!isRecord(dsl)) {
            console.error('Invalid JSON for --dsl: expected a JSON object.');
            process.exit(2);
        }
        return {
            dsl: dsl as NonNullable<ContentQueryPayload['dsl']>,
            ...(options.allRevisions ? { all_revisions: true } : {}),
        };
    } catch (error: unknown) {
        const message = error instanceof Error ? error.message : String(error);
        console.error(`Invalid JSON for --dsl: ${message}`);
        process.exit(2);
    }
}

function printJson(value: unknown) {
    console.log(JSON.stringify(value, null, 2));
}

type ObjectListRow = Pick<ProjectedContentObjectApiResponse, 'id' | 'name' | 'type' | 'status' | 'location'>;

function printObjectItems(objects: ObjectListRow[]) {
    if (objects.length === 0) {
        console.log('No objects found');
        return;
    }
    console.log(
        objects
            .map((object) => {
                const typeName = readObjectTypeName(object);
                const location = object.location ?? '';
                const status = object.status ?? '';
                return [object.id, object.name, typeName, status, location].join('\t');
            })
            .join('\n'),
    );
}

function readObjectTypeName(object: ObjectListRow): string {
    if (!object.type) {
        return '';
    }
    if (typeof object.type === 'string') {
        return object.type;
    }
    return object.type.name || object.type.id || '';
}

function printQueryResult(result: ContentQueryResult) {
    if (result.type === 'dsl') {
        const hits = result.hits ?? [];
        const hasAggs = Boolean(result.aggregations && Object.keys(result.aggregations).length > 0);
        if (hits.length > 0) {
            console.log(
                hits
                    .map((hit) =>
                        JSON.stringify({
                            id: hit.id,
                            score: hit.score,
                            source: hit.source,
                        }),
                    )
                    .join('\n'),
            );
        }
        if (hasAggs) {
            console.log(`Aggregations:\n${JSON.stringify(result.aggregations, null, 2)}`);
        }
        if (hits.length === 0 && !hasAggs) {
            if (result.total !== undefined && result.total > 0) {
                console.log(`Total: ${result.total}`);
            } else {
                console.log(result.total !== undefined ? `No hits (total: ${result.total})` : 'No hits');
            }
            return;
        }
        if (result.total !== undefined) {
            console.log(`Total: ${result.total}`);
        }
        return;
    }

    const columns = result.columns?.map((column) => column.name) ?? [];
    const rows = result.rows ?? [];
    if (columns.length > 0) {
        console.log(columns.join('\t'));
    }
    if (rows.length === 0) {
        if (columns.length === 0) {
            console.log('No rows');
        }
        return;
    }
    console.log(rows.map((row) => row.map((value) => formatQueryValue(value)).join('\t')).join('\n'));
    if (result.truncated) {
        console.log('Note: results were truncated');
    }
}

function formatQueryValue(value: unknown): string {
    if (value === null || value === undefined) {
        return '';
    }
    if (typeof value === 'string') {
        return value;
    }
    if (typeof value === 'number' || typeof value === 'boolean') {
        return String(value);
    }
    return JSON.stringify(value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}
