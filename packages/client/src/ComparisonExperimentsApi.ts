import { ApiTopic, type ClientBase } from '@vertesia/api-fetch-client';
import type {
    ComparisonExperimentRecord,
    ComparisonExperimentScorecard,
    ComparisonVerdictRecord,
    CreateComparisonExperimentPayload,
    DeleteByIdResult,
    ListComparisonExperimentsQuery,
    ListComparisonVerdictsQuery,
    OrgModelCalibrationRecord,
    RecordComparisonVerdictPayload,
    TriggerComparisonRunPayload,
    TriggerComparisonRunResponse,
    UpdateComparisonExperimentPayload,
} from '@vertesia/common';

export default class ComparisonExperimentsApi extends ApiTopic {
    constructor(parent: ClientBase) {
        super(parent, '/api/v1/comparison-experiments');
    }

    list(query: ListComparisonExperimentsQuery = {}): Promise<ComparisonExperimentRecord[]> {
        return this.get('/', { query });
    }

    retrieve(id: string): Promise<ComparisonExperimentRecord> {
        return this.get(`/${encodeURIComponent(id)}`);
    }

    create(payload: CreateComparisonExperimentPayload): Promise<ComparisonExperimentRecord> {
        return this.post('/', { payload });
    }

    update(id: string, payload: UpdateComparisonExperimentPayload): Promise<ComparisonExperimentRecord> {
        return this.put(`/${encodeURIComponent(id)}`, { payload });
    }

    delete(id: string): Promise<DeleteByIdResult> {
        return this.del(`/${encodeURIComponent(id)}`);
    }

    listVerdicts(id: string, query: ListComparisonVerdictsQuery = {}): Promise<ComparisonVerdictRecord[]> {
        return this.get(`/${encodeURIComponent(id)}/verdicts`, { query });
    }

    recordVerdict(id: string, payload: RecordComparisonVerdictPayload): Promise<ComparisonVerdictRecord> {
        return this.post(`/${encodeURIComponent(id)}/verdicts`, { payload });
    }

    scorecard(id: string): Promise<ComparisonExperimentScorecard> {
        return this.get(`/${encodeURIComponent(id)}/scorecard`);
    }

    triggerRun(id: string, payload: TriggerComparisonRunPayload): Promise<TriggerComparisonRunResponse> {
        return this.post(`/${encodeURIComponent(id)}/run`, { payload });
    }

    listCalibrations(): Promise<OrgModelCalibrationRecord[]> {
        return this.get('/calibrations');
    }

    deleteCalibration(modelKey: string): Promise<DeleteByIdResult> {
        return this.del(`/calibrations/${encodeURIComponent(modelKey)}`);
    }
}
