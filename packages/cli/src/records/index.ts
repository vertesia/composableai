import { createWriteStream } from 'node:fs';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream } from 'node:stream/web';
import { type Command, Option } from 'commander';
import { getClient } from '../client.js';

function print(value: unknown) {
    console.log(JSON.stringify(value, null, 2));
}

function objectInput<T>(input: string): T {
    const parsed: unknown = JSON.parse(input);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Expected a JSON object');
    return parsed as T;
}

interface PageOptions {
    after?: string;
    limit?: string;
}

const page = ({ after, limit }: PageOptions) => ({ after, limit: limit === undefined ? undefined : Number(limit) });

const paged = (command: Command) =>
    command.option('--after <cursor>', 'The `next` of the page before').option('--limit <number>', 'Page size');

export function registerRecordsCommand(program: Command) {
    const api = async () => (await getClient(program)).store.records;
    const records = program
        .command('records')
        .description(
            'Manage retention, legal holds and the destruction of records. All output is JSON. In a governed project, ' +
                'only a person may approve, correct or release: an API key is refused.',
        );

    records.command('settings').action(async () => print(await (await api()).getSettings()));
    records
        .command('update-settings <json>')
        .description(
            'Turn records management on with {"mode":"governed"}, which cannot be undone, or change a setting.',
        )
        .action(async (json: string) => print(await (await api()).updateSettings(objectInput(json))));
    records
        .command('run')
        .description('Do now what the regular job does. Repeat while `completed` is false.')
        .action(async () => print(await (await api()).run()));

    const series = records.command('series').description('The retention schedule.');
    series.command('list').action(async () => print(await (await api()).listSeries()));
    series
        .command('save <json>')
        .description('Add an entry (code, title, trigger, action, period, rule), or a new version of its code.')
        .action(async (json: string) => print(await (await api()).saveSeries(objectInput(json))));

    const proposals = records.command('proposals').description('Documents proposed as records.');
    paged(proposals.command('list'))
        .option('--series <code>', 'Only proposals of this series')
        .option('--type <id>', 'Only documents of this type; `none` for those without one')
        .action(async (options: PageOptions & { series?: string; type?: string }) =>
            print(
                await (await api()).listProposals({
                    ...page(options),
                    series_code: options.series,
                    type_id: options.type,
                }),
            ),
        );
    proposals.command('groups').action(async () => print(await (await api()).listProposalGroups()));
    proposals
        .command('create <json>')
        .description('Propose a series: document_id, series_code, and optionally start_date and quotes.')
        .action(async (json: string) => print(await (await api()).propose(objectInput(json))));
    proposals
        .command('decide <json>')
        .description('Answer proposals: items with the proposal_id and content_hash of the list, approve, correction.')
        .action(async (json: string) => print(await (await api()).decideProposals(objectInput(json))));

    paged(records.command('due').description('Records by the date their retention ends.'))
        .addOption(new Option('--when <when>', 'Which records').choices(['now', 'later', 'never']).default('now'))
        .action(async (options: PageOptions & { when: 'now' | 'later' | 'never' }) =>
            print(await (await api()).listDueRecords({ ...page(options), when: options.when })),
        );

    const document = records.command('document').description('The record of a document.');
    document.command('get <documentId>').action(async (id: string) => print(await (await api()).getDocumentRecord(id)));
    document
        .command('matters <documentId>')
        .description('The matters that hold the document.')
        .action(async (id: string) => print(await (await api()).listDocumentMatters(id)));
    document
        .command('keep <documentId> <json>')
        .description('Keep a record longer: version, note, until.')
        .action(async (id: string, json: string) => print(await (await api()).keepRecord(id, objectInput(json))));
    document
        .command('correct <documentId> <json>')
        .description('Correct a record: version, series_code, series_version, start_date, note.')
        .action(async (id: string, json: string) => print(await (await api()).correctRecord(id, objectInput(json))));

    const matters = records.command('matters').description('Legal matters, which hold documents.');
    matters.command('list').action(async () => print(await (await api()).listMatters()));
    matters.command('get <id>').action(async (id: string) => print(await (await api()).getMatter(id)));
    matters
        .command('open <name>')
        .option('--filter <json>', 'MongoDB query on documents. The matter holds every match.')
        .action(async (name: string, { filter }: { filter?: string }) =>
            print(await (await api()).openMatter({ name, filter: filter ? objectInput(filter) : undefined })),
        );
    paged(matters.command('documents <id>'))
        .option('--name <text>', 'Only documents whose name contains this text')
        .action(async (id: string, options: PageOptions & { name?: string }) =>
            print(await (await api()).listMatterDocuments(id, { ...page(options), name: options.name })),
        );
    matters
        .command('add <id> <documentIds...>')
        .action(async (id: string, ids: string[]) => print(await (await api()).addMatterDocuments(id, ids)));
    matters
        .command('remove <id> <documentIds...>')
        .action(async (id: string, ids: string[]) => print(await (await api()).removeMatterDocuments(id, ids)));
    matters
        .command('release <id>')
        .option('--yes', 'Confirm that the matter stops holding its documents')
        .action(async (id: string, { yes }: { yes?: boolean }) => {
            if (!yes) throw new Error('Use --yes to confirm the release');
            print(await (await api()).releaseMatter(id));
        });
    matters.command('exports <id>').action(async (id: string) => print(await (await api()).listMatterExports(id)));
    matters
        .command('export <id>')
        .description('List the files of the matter for an export, to download with `download`.')
        .action(async (id: string) => print(await (await api()).createMatterExport(id)));
    matters
        .command('download <exportId>')
        .requiredOption('-o, --output <path>', 'The zip file to write')
        .action(async (exportId: string, { output }: { output: string }) => {
            const { body } = await (await api()).downloadMatterExport(exportId);
            if (!body) throw new Error('The server sent an empty file');
            await pipeline(Readable.fromWeb(body as ReadableStream<Uint8Array>), createWriteStream(output));
            print({ output });
        });

    const batches = records.command('batches').description('Batches of records to destroy.');
    batches.command('list').action(async () => print(await (await api()).listBatches()));
    batches.command('get <id>').action(async (id: string) => print(await (await api()).getBatch(id)));
    paged(batches.command('records <id>')).action(async (id: string, options: PageOptions) =>
        print(await (await api()).listBatchRecords(id, page(options))),
    );
    batches
        .command('approve <id>')
        .description('Approve the destruction of the records. It starts after the wait in the settings.')
        .requiredOption('--content-hash <hash>', 'The `content_hash` of the batch that was reviewed')
        .option('--outside-files', 'Destroy the files outside the folders of their documents too')
        .option('--yes', 'Confirm the destruction')
        .action(async (id: string, options: { contentHash: string; outsideFiles?: boolean; yes?: boolean }) => {
            if (!options.yes) throw new Error('Use --yes to confirm the destruction');
            print(
                await (await api()).approveBatch(id, {
                    content_hash: options.contentHash,
                    outside_files: options.outsideFiles,
                }),
            );
        });
    batches
        .command('stop <id>')
        .description('Stop an approved batch before its destruction starts.')
        .action(async (id: string) => print(await (await api()).stopBatch(id)));
    batches.command('certificate <id>').action(async (id: string) => print(await (await api()).getCertificate(id)));
}
