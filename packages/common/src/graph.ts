import type { z } from 'zod';
import type * as GraphSchemas from './api-schemas/graph.js';

export type SubjectEndpointRef = z.infer<typeof GraphSchemas.SubjectEndpointRefSchema>;
export type DocumentEndpointRef = z.infer<typeof GraphSchemas.DocumentEndpointRefSchema>;
export type DocumentVersionEndpointRef = z.infer<typeof GraphSchemas.DocumentVersionEndpointRefSchema>;
export type ExternalEndpointRef = z.infer<typeof GraphSchemas.ExternalEndpointRefSchema>;
export type EndpointRef = z.infer<typeof GraphSchemas.EndpointRefSchema>;
export type SubjectIdentifier = z.infer<typeof GraphSchemas.SubjectIdentifierSchema>;
export type Subject = z.infer<typeof GraphSchemas.SubjectSchema>;
export type CreateSubjectPayload = z.infer<typeof GraphSchemas.CreateSubjectPayloadSchema>;
export type SubjectReadQuery = z.infer<typeof GraphSchemas.SubjectReadQuerySchema>;
export type UpdateSubjectPayload = z.infer<typeof GraphSchemas.UpdateSubjectPayloadSchema>;
export type DeleteSubjectQuery = z.infer<typeof GraphSchemas.DeleteSubjectQuerySchema>;
export type ResolveSubjectsPayload = z.infer<typeof GraphSchemas.ResolveSubjectsPayloadSchema>;
export type SubjectResolution = z.infer<typeof GraphSchemas.SubjectResolutionSchema>;
export type ResolveSubjectsResponse = z.infer<typeof GraphSchemas.ResolveSubjectsResponseSchema>;
export type FindSubjectsPayload = z.infer<typeof GraphSchemas.FindSubjectsPayloadSchema>;
export type FindSubjectsResponse = z.infer<typeof GraphSchemas.FindSubjectsResponseSchema>;
export type SubjectReadResponse = z.infer<typeof GraphSchemas.SubjectReadResponseSchema>;
export type SubjectRelationshipContext = z.infer<typeof GraphSchemas.SubjectRelationshipContextSchema>;
export type UpsertSubjectItem = z.infer<typeof GraphSchemas.UpsertSubjectItemSchema>;
export type UpsertSubjectsPayload = z.infer<typeof GraphSchemas.UpsertSubjectsPayloadSchema>;
export type SubjectMutationResult = z.infer<typeof GraphSchemas.SubjectMutationResultSchema>;
export type UpsertSubjectsResponse = z.infer<typeof GraphSchemas.UpsertSubjectsResponseSchema>;
export type RelationshipEvidence = z.infer<typeof GraphSchemas.RelationshipEvidenceSchema>;
export type Relationship = z.infer<typeof GraphSchemas.RelationshipSchema>;
export type CreateRelationshipPayload = z.infer<typeof GraphSchemas.CreateRelationshipPayloadSchema>;
export type UpdateRelationshipPayload = z.infer<typeof GraphSchemas.UpdateRelationshipPayloadSchema>;
export type DeleteRelationshipQuery = z.infer<typeof GraphSchemas.DeleteRelationshipQuerySchema>;
export type UpsertRelationshipItem = z.infer<typeof GraphSchemas.UpsertRelationshipItemSchema>;
export type UpsertRelationshipsPayload = z.infer<typeof GraphSchemas.UpsertRelationshipsPayloadSchema>;
export type RelationshipMutationResult = z.infer<typeof GraphSchemas.RelationshipMutationResultSchema>;
export type UpsertRelationshipsResponse = z.infer<typeof GraphSchemas.UpsertRelationshipsResponseSchema>;
export type RelationshipContributionSource = z.infer<typeof GraphSchemas.RelationshipContributionSourceSchema>;
export type RelationshipContributionEvidence = z.infer<typeof GraphSchemas.RelationshipContributionEvidenceSchema>;
export type RelationshipContributionEntity = z.infer<typeof GraphSchemas.RelationshipContributionEntitySchema>;
export type RelationshipContributionEntityEndpoint = z.infer<
    typeof GraphSchemas.RelationshipContributionEntityEndpointSchema
>;
export type RelationshipContributionEndpoint = z.infer<typeof GraphSchemas.RelationshipContributionEndpointSchema>;
export type RelationshipContributionRelationship = z.infer<
    typeof GraphSchemas.RelationshipContributionRelationshipSchema
>;
export type SubmitRelationshipContributionPayload = z.infer<
    typeof GraphSchemas.SubmitRelationshipContributionPayloadSchema
>;
export type RelationshipContributionStateQuery = z.infer<typeof GraphSchemas.RelationshipContributionStateQuerySchema>;
export type RelationshipContributionState = z.infer<typeof GraphSchemas.RelationshipContributionStateSchema>;
export type RelationshipContributionEntityResolution = z.infer<
    typeof GraphSchemas.RelationshipContributionEntityResolutionSchema
>;
export type RelationshipContributionRelationshipResolution = z.infer<
    typeof GraphSchemas.RelationshipContributionRelationshipResolutionSchema
>;
export type RelationshipContributionCounts = z.infer<typeof GraphSchemas.RelationshipContributionCountsSchema>;
export type SubmitRelationshipContributionResponse = z.infer<
    typeof GraphSchemas.SubmitRelationshipContributionResponseSchema
>;
export type RelationshipDirection = z.infer<typeof GraphSchemas.RelationshipDirectionSchema>;
export type FindRelationshipsPayload = z.infer<typeof GraphSchemas.FindRelationshipsPayloadSchema>;
export type FindRelationshipsResponse = z.infer<typeof GraphSchemas.FindRelationshipsResponseSchema>;
export type RelationshipTraversalStep = z.infer<typeof GraphSchemas.RelationshipTraversalStepSchema>;
export type TraverseRelationshipsPayload = z.infer<typeof GraphSchemas.TraverseRelationshipsPayloadSchema>;
export type GraphNode = z.infer<typeof GraphSchemas.GraphNodeSchema>;
export type TraverseRelationshipsResponse = z.infer<typeof GraphSchemas.TraverseRelationshipsResponseSchema>;
export type SubjectFieldBinding = z.infer<typeof GraphSchemas.SubjectFieldBindingSchema>;
export type DocumentFieldBinding = z.infer<typeof GraphSchemas.DocumentFieldBindingSchema>;
export type ContentEntityBinding = z.infer<typeof GraphSchemas.ContentEntityBindingSchema>;
export type ProjectContentEntitiesPayload = z.infer<typeof GraphSchemas.ProjectContentEntitiesPayloadSchema>;
export type GraphOverviewQuery = z.infer<typeof GraphSchemas.GraphOverviewQuerySchema>;
export type GraphOverviewCounts = z.infer<typeof GraphSchemas.GraphOverviewCountsSchema>;
export type GraphTypeCount = z.infer<typeof GraphSchemas.GraphTypeCountSchema>;
export type GraphEdgePattern = z.infer<typeof GraphSchemas.GraphEdgePatternSchema>;
export type GraphHubSummary = z.infer<typeof GraphSchemas.GraphHubSummarySchema>;
export type GraphOverviewResponse = z.infer<typeof GraphSchemas.GraphOverviewResponseSchema>;
