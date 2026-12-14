import type * as Wire from './wire-types.generated.js';

// OAuth connector grants continue to use the OAuth/MCP token flows.
export type SecretKind = Wire.SecretKind;

export type ToolSecretName = Wire.ToolSecretName;

/**
 * The shortest tool secret value. The worker blocks a tool response that echoes a value, and a shorter one would match
 * ordinary text too often to be screened.
 */
export const TOOL_SECRET_MIN_LENGTH = 8;

/** Discovery clients opt in before the server includes required_secrets in tool definitions. */
export const TOOL_SECRETS_DISCOVERY_HEADER = 'vertesia-tool-secret-discovery';

/** Website credential IDs also use the unprefixed secret lookup route. */
export const TOOL_SECRET_NAME_PATTERN = /^(?![0-9a-f]{24}$)[a-z][a-z0-9_]{0,63}$/;

export type ToolSecretApprovalTarget = Wire.ToolSecretApprovalTarget;

export type ToolSecretApprovalTargetsResponse = Wire.ToolSecretApprovalTargetsResponse;

export type ToolSecretDetails = Wire.ToolSecretDetails;

export type CreateToolSecret = Wire.CreateToolSecret;

export type UpdateToolSecret = Wire.UpdateToolSecret;

export type SecretProjectQuery = Wire.SecretProjectQuery;

export type ListSecretsQuery = Wire.ListSecretsQuery;

export type SecretLookupQuery = Wire.SecretLookupQuery;

export type SecretRecord = Wire.SecretRecord;

export type ListSecretsResponse = Wire.ListSecretsResponse;

export type CreateSecretRequest = Wire.CreateSecretRequest;

export type UpdateSecretRequest = Wire.UpdateSecretRequest;

export type DeleteSecretResponse = Wire.DeleteSecretResponse;
