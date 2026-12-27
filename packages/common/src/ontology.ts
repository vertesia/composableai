import type * as Wire from './wire-types.generated.js';

export const MAX_CLASSIFICATION_DIRECTIONS_LENGTH = 10_000;
export const MAX_SENSITIVITY_LEVELS = 20;
export const MAX_COMPARTMENTS = 200;
export const MAX_CLASSIFICATION_RULES = 200;

export type OntologyMode = Wire.OntologyMode;
export type TypeManagementMode = Wire.TypeManagementMode;
export type ClassificationManagementMode = Wire.ClassificationManagementMode;
export type SensitivityLevelDefinition = Wire.SensitivityLevelDefinition;
export type CompartmentDefinition = Wire.CompartmentDefinition;
export type ClassificationRule = Wire.ClassificationRule;
export type ClassificationPolicy = Wire.ClassificationPolicy;
export type OntologyProposalKind = Wire.OntologyProposalKind;
export type OntologyProposalStatus = Wire.OntologyProposalStatus;
export type OntologyProposal = Wire.OntologyProposal;
export type OntologyKnownValue = Wire.OntologyKnownValue;
export type OntologyFieldKnownValues = Wire.OntologyFieldKnownValues;
export type OntologyKnownValuesQuery = Wire.OntologyKnownValuesQuery;
export type OntologyKnownValuesResponse = Wire.OntologyKnownValuesResponse;
export type OntologyTypeSnapshot = Wire.OntologyTypeSnapshot;
export type OntologyGuardrails = Wire.OntologyGuardrails;
export type OntologyCuratorStats = Wire.OntologyCuratorStats;
export type OntologyDocumentCounts = Wire.OntologyDocumentCounts;
export type OntologySnapshotQuery = Wire.OntologySnapshotQuery;
export type OntologySnapshotResponse = Wire.OntologySnapshotResponse;
