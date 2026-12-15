import type { AIModel, AvailableAIModel, ModelSearchPayload } from '@llumiverse/common';
import { ApiTopic, type ClientBase } from '@vertesia/api-fetch-client';
import type {
    EmbeddingBatchCapabilityRequest,
    EmbeddingBatchCapabilityResponse,
    EmbeddingBatchCreateRequest,
    EmbeddingBatchJobRequest,
    EmbeddingBatchJobResponse,
    EmbeddingsApiRequest,
    EmbeddingsApiResult,
    EnableEnvironmentModelPayload,
    EnvironmentSpendLimitPayload,
    EnvironmentSpendStatus,
    ExecutionEnvironment,
    ExecutionEnvironmentConfigUpdatePayload,
    ExecutionEnvironmentCreatePayload,
    ExecutionEnvironmentUpdatePayload,
    MigrateInteractionsPayload,
    MigrateInteractionsResult,
    RunBudgetCapability,
    RunBudgetCapabilityQuery,
} from '@vertesia/common';

export default class EnvironmentsApi extends ApiTopic {
    constructor(parent: ClientBase) {
        super(parent, '/api/v1/environments');
    }

    /**
     * List all environments for the current project
     * @param all if true, list all environments, otherwise only the ones for the current project
     */
    list(all: boolean = false): Promise<ExecutionEnvironment[]> {
        const query = all ? { all: true } : undefined;

        return this.get('/', { query });
    }

    create(payload: ExecutionEnvironmentCreatePayload): Promise<ExecutionEnvironment> {
        return this.post('/', {
            payload,
        });
    }

    runBudgetCapability(id: string, query: RunBudgetCapabilityQuery): Promise<RunBudgetCapability> {
        return this.get(`/${id}/run-budget-capability`, { query });
    }

    retrieve(id: string): Promise<ExecutionEnvironment> {
        return this.get(`/${id}`);
    }

    /** The environment's spend this month and its spend limits. */
    getSpend(id: string): Promise<EnvironmentSpendStatus> {
        return this.get(`/${id}/spend`);
    }

    /**
     * Set the environment's monthly spend limit. Inference on the environment is refused with HTTP 402
     * (`errorCode: 'inference_spend_limit_reached'`) once the month's estimated spend reaches it.
     */
    setSpendLimit(id: string, payload: EnvironmentSpendLimitPayload): Promise<EnvironmentSpendStatus> {
        return this.put(`/${id}/spend-limit`, { payload });
    }

    /** Remove the environment's monthly spend limit. A limit Vertesia set stays. */
    removeSpendLimit(id: string): Promise<EnvironmentSpendStatus> {
        return this.del(`/${id}/spend-limit`);
    }

    update(id: string, payload: ExecutionEnvironmentUpdatePayload): Promise<ExecutionEnvironment> {
        return this.put(`/${id}`, {
            payload,
        });
    }

    /**
     * Update enabled models and / or config. If enabled_models is not provided, the existing enabled models will not change.
     * Same, if config is not provided the exiting config is not changed.
     * If the config is provided then it will be updated without removing fields that are not provided.
     *
     * @param id
     * @param payload
     * @returns
     */
    updateConfig(id: string, payload: ExecutionEnvironmentConfigUpdatePayload): Promise<ExecutionEnvironment> {
        return this.put(`/${id}/config`, {
            payload,
        });
    }

    listModels(id: string, payload?: ModelSearchPayload): Promise<AvailableAIModel[]> {
        return this.get(`/${id}/models`, {
            query: payload ? { ...payload } : undefined,
        });
    }

    enableModel(id: string, payload: EnableEnvironmentModelPayload): Promise<ExecutionEnvironment> {
        return this.post(`/${id}/models/enabled`, {
            payload,
        });
    }

    disableModel(id: string, modelId: string): Promise<ExecutionEnvironment> {
        return this.del(`/${id}/models/enabled/${encodeURIComponent(modelId)}`);
    }

    listTrainableModels(id: string): Promise<AIModel[]> {
        return this.get(`/${id}/trainable-models`);
    }

    embeddings(id: string, payload: EmbeddingsApiRequest): Promise<EmbeddingsApiResult> {
        return this.post(`/${id}/embeddings`, {
            payload,
        });
    }

    embeddingBatchCapability(
        id: string,
        payload: EmbeddingBatchCapabilityRequest,
    ): Promise<EmbeddingBatchCapabilityResponse> {
        return this.post(`/${id}/embedding-batches/capability`, { payload });
    }

    createEmbeddingBatch(id: string, payload: EmbeddingBatchCreateRequest): Promise<EmbeddingBatchJobResponse> {
        return this.post(`/${id}/embedding-batches`, { payload });
    }

    getEmbeddingBatch(id: string, payload: EmbeddingBatchJobRequest): Promise<EmbeddingBatchJobResponse> {
        return this.post(`/${id}/embedding-batches/get`, { payload });
    }

    cancelEmbeddingBatch(id: string, payload: EmbeddingBatchJobRequest): Promise<EmbeddingBatchJobResponse> {
        return this.post(`/${id}/embedding-batches/cancel`, { payload });
    }

    deleteEmbeddingBatch(id: string, payload: EmbeddingBatchJobRequest): Promise<EmbeddingBatchJobResponse> {
        return this.post(`/${id}/embedding-batches/delete`, { payload });
    }

    /**
     * Batch update the LLM Environment for multiple Interactions, including the model used and the
     * Environment that they belong to.
     *
     * It only updates Interactions that are in draft status.
     *
     * @param payload - The migration payload containing modelId and interactionIds
     * @returns The count of matched and modified interactions
     */
    migrateInteractions(payload: MigrateInteractionsPayload): Promise<MigrateInteractionsResult> {
        return this.post(`/migrate-interactions`, {
            payload,
        });
    }
}
