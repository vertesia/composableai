import { ApiTopic, type ClientBase } from '@vertesia/api-fetch-client';
import type {
    ApproveRecordBatchPayload,
    CorrectRecordPayload,
    DecideRecordProposalsPayload,
    DocumentRecord,
    DueRecordPage,
    DueRecordsQuery,
    KeepRecordPayload,
    Matter,
    MatterDetails,
    MatterDocumentPage,
    MatterDocumentsChange,
    MatterDocumentsQuery,
    MatterExport,
    OpenMatterPayload,
    ProposeRecordPayload,
    RecordBatch,
    RecordBatchCertificate,
    RecordBatchDetails,
    RecordBatchPage,
    RecordBatchRecordsQuery,
    RecordDecisionResult,
    RecordProposal,
    RecordProposalGroupList,
    RecordProposalPage,
    RecordProposalsQuery,
    RecordSeries,
    RecordsRestoreReport,
    RecordsRunResponse,
    RecordsSettings,
    SaveRecordSeriesPayload,
    UpdateRecordsSettingsPayload,
} from '@vertesia/common';
import { withIdempotencyKey } from '../idempotency-key.js';

const matterPath = (id: string) => `/matters/${encodeURIComponent(id)}`;
const documentPath = (id: string) => `/documents/${encodeURIComponent(id)}`;
const batchPath = (id: string) => `/batches/${encodeURIComponent(id)}`;

/**
 * Records management: the retention schedule, the records, the legal holds (matters) and the destruction of records.
 *
 * In a project in the `governed` mode, only a person may approve, correct, release or change a setting: a request with
 * an API key or from an agent is refused with 403.
 */
export class RecordsApi extends ApiTopic {
    constructor(parent: ClientBase) {
        super(parent, '/api/v1/records');
    }

    getSettings(): Promise<RecordsSettings> {
        return this.get('/settings');
    }

    /** Turns records management on, or changes its settings. */
    updateSettings(payload: UpdateRecordsSettingsPayload): Promise<RecordsSettings> {
        return this.put('/settings', { payload });
    }

    /** Does now what the regular job does: proposals, filters of matters, protected copies, due records, destruction. */
    run(): Promise<RecordsRunResponse> {
        return this.post('/run');
    }

    /** What to review after the database was restored from a backup. */
    getRestoreReport(): Promise<RecordsRestoreReport> {
        return this.get('/restore');
    }

    /** Ends the review: holds can end and records can be destroyed again. */
    endRestoreReview(): Promise<RecordsSettings> {
        return this.post('/restore/reviewed');
    }

    /** The retention schedule. */
    listSeries(): Promise<RecordSeries[]> {
        return this.get('/series');
    }

    /** Adds an entry to the retention schedule, or a new version of the entry with the same code. */
    saveSeries(payload: SaveRecordSeriesPayload): Promise<RecordSeries> {
        return this.post('/series', { payload });
    }

    /** Proposes the series of a document. The document is a record once a person approves it. */
    propose(payload: ProposeRecordPayload): Promise<RecordProposal> {
        return this.post('/proposals', { payload });
    }

    /** How many proposals wait, by series and document type. */
    listProposalGroups(): Promise<RecordProposalGroupList> {
        return this.get('/proposals/groups');
    }

    listProposals(query?: RecordProposalsQuery): Promise<RecordProposalPage> {
        return this.get('/proposals', { query });
    }

    /** Approves, corrects or refuses proposals. */
    decideProposals(payload: DecideRecordProposalsPayload): Promise<RecordDecisionResult> {
        return this.post('/proposals/decide', { payload });
    }

    /** The record of a document. One that is not a record answers 404. */
    getDocumentRecord(documentId: string): Promise<DocumentRecord> {
        return this.get(`${documentPath(documentId)}/record`);
    }

    /** Keeps a record longer than its series says. */
    keepRecord(documentId: string, payload: KeepRecordPayload): Promise<DocumentRecord> {
        return this.post(`${documentPath(documentId)}/record/keep`, { payload });
    }

    /** Corrects the series or the start date of a record. */
    correctRecord(documentId: string, payload: CorrectRecordPayload): Promise<DocumentRecord> {
        return this.post(`${documentPath(documentId)}/record/correct`, { payload });
    }

    listDueRecords(query: DueRecordsQuery): Promise<DueRecordPage> {
        return this.get('/due', { query });
    }

    listMatters(): Promise<Matter[]> {
        return this.get('/matters');
    }

    /** Opens a matter, which holds the documents that match its filter and those added to it. */
    openMatter(payload: OpenMatterPayload): Promise<Matter> {
        return this.post('/matters', { payload: withIdempotencyKey(this.client, payload) });
    }

    getMatter(id: string): Promise<MatterDetails> {
        return this.get(matterPath(id));
    }

    /** Releases a matter. It holds its documents until the end of the wait in the settings. */
    releaseMatter(id: string): Promise<Matter> {
        return this.post(`${matterPath(id)}/release`);
    }

    listMatterDocuments(id: string, query?: MatterDocumentsQuery): Promise<MatterDocumentPage> {
        return this.get(`${matterPath(id)}/documents`, { query });
    }

    addMatterDocuments(id: string, document_ids: string[]): Promise<MatterDocumentsChange> {
        return this.post(`${matterPath(id)}/documents`, { payload: { document_ids } });
    }

    removeMatterDocuments(id: string, document_ids: string[]): Promise<MatterDocumentsChange> {
        return this.post(`${matterPath(id)}/documents/remove`, { payload: { document_ids } });
    }

    /** The matters that hold a document. */
    listDocumentMatters(documentId: string): Promise<Matter[]> {
        return this.get(`${documentPath(documentId)}/matters`);
    }

    listMatterExports(id: string): Promise<MatterExport[]> {
        return this.get(`${matterPath(id)}/exports`);
    }

    /** Lists the files of a matter for an export. Each download builds the package from that list. */
    createMatterExport(id: string): Promise<MatterExport> {
        return this.post(`${matterPath(id)}/exports`);
    }

    /** The zip file of an export, in the body of the response. No timeout: it takes as long as its files are large. */
    async downloadMatterExport(exportId: string): Promise<Response> {
        const path = `/exports/${encodeURIComponent(exportId)}/download`;
        const response = await this.get<Response>(path, { timeoutMs: false, reader: (raw) => raw });
        if (!response.ok) {
            const payload = await this.readJSONPayload(response);
            const request = await this.createRequest(response.url || this.getUrl(path), { method: 'GET' });
            throw this.createServerError(request, response, payload);
        }
        return response;
    }

    /** The batches of records to destroy. */
    listBatches(): Promise<RecordBatch[]> {
        return this.get('/batches');
    }

    getBatch(id: string): Promise<RecordBatchDetails> {
        return this.get(batchPath(id));
    }

    listBatchRecords(id: string, query?: RecordBatchRecordsQuery): Promise<RecordBatchPage> {
        return this.get(`${batchPath(id)}/records`, { query });
    }

    /** Approves the destruction of the records of a batch. It starts at the end of the wait in the settings. */
    approveBatch(id: string, payload: ApproveRecordBatchPayload): Promise<RecordBatchDetails> {
        return this.post(`${batchPath(id)}/approve`, { payload });
    }

    /** Stops an approved batch before its destruction starts. */
    stopBatch(id: string): Promise<RecordBatchDetails> {
        return this.post(`${batchPath(id)}/stop`);
    }

    /** The certificate of destruction of a batch. */
    getCertificate(id: string): Promise<RecordBatchCertificate> {
        return this.get(`${batchPath(id)}/certificate`);
    }
}
