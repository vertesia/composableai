import { z } from 'zod';

/** Records management: retention schedule, records, legal holds (matters) and destruction. */

const IdSchema = z.string().regex(/^[a-fA-F0-9]{24}$/);
const DateTimeSchema = z.string().meta({ format: 'date-time' });

export const RecordsSettingsSchema = z
    .strictObject({
        mode: z.enum(['off', 'test', 'governed']),
        available_mode: z.enum(['test', 'governed']).optional().meta({
            description: 'The mode that can be turned on here, while records management is off. Absent when none can.',
        }),
        release_wait_days: z.number().int().meta({
            description: 'Days that a released matter keeps holding its documents.',
        }),
        destroy_wait_days: z.number().int().meta({
            description: 'Days between the approval of a batch and its destruction.',
        }),
        check_again_days: z.number().int().meta({
            description:
                'Days between the start of a destruction and the last look at what it removed. Only then is it certified.',
        }),
        ai_proposals: z.boolean().meta({
            description: 'Whether a model proposes a series for the documents that no rule matches.',
        }),
        last_run_at: DateTimeSchema.optional().meta({
            description: 'When the regular job last did all its work in this project.',
        }),
        restored_at: DateTimeSchema.optional().meta({
            description:
                'When the database was found to be restored from a backup. No hold ends and nothing is destroyed until ' +
                'a person has reviewed it.',
        }),
    })
    .meta({ id: 'RecordsSettings' });

export const UpdateRecordsSettingsPayloadSchema = z
    .strictObject({
        mode: z
            .enum(['test', 'governed'])
            .optional()
            .meta({
                description:
                    'Turns records management on. `test` is for development data, and purging the project turns it off. ' +
                    '`governed` is for production data, in an environment that is open to it. It cannot be turned off.',
            }),
        release_wait_days: z.number().int().min(0).max(3650).optional().meta({
            description: 'Applies to later releases. A wait that has started keeps its end.',
        }),
        destroy_wait_days: z.number().int().min(0).max(3650).optional().meta({
            description: 'Applies to later approvals. A wait that has started keeps its end.',
        }),
        check_again_days: z.number().int().min(0).max(3650).optional().meta({
            description: 'An upload URL issued before a destruction works for up to 7 days: use less for tests only.',
        }),
        ai_proposals: z
            .boolean()
            .optional()
            .meta({
                description:
                    'Lets the regular job ask a model which series fits each document without a proposal. It uses the ' +
                    'default model of the project. A person still approves each record.',
            }),
    })
    .meta({ id: 'UpdateRecordsSettingsPayload' });

export const MatterPathParamsSchema = z.strictObject({ matter_id: IdSchema }).meta({ id: 'MatterPathParams' });

export const OpenMatterPayloadSchema = z
    .strictObject({
        name: z.string().min(1).max(200),
        filter: z.record(z.string(), z.unknown()).optional().meta({
            description:
                'MongoDB query on documents. The matter holds every match, those the caller may not read included.',
        }),
        idempotency_key: z
            .string()
            .min(1)
            .max(256)
            .optional()
            .meta({
                description:
                    'Repeating a request of the project with the same key returns the matter it opened. The same key with ' +
                    'other input is refused with 422.',
            }),
    })
    .meta({ id: 'OpenMatterPayload' });

export const MatterSchema = z
    .strictObject({
        id: z.string(),
        name: z.string(),
        owner: z.string().meta({ description: 'Principal ref of the person who opened it.' }),
        filter: z.record(z.string(), z.unknown()).optional(),
        filter_applied_at: DateTimeSchema.optional().meta({
            description: 'When the filter last ran over all documents. Absent until it did once.',
        }),
        status: z.enum(['open', 'released', 'closed']),
        opened_at: DateTimeSchema,
        released_at: DateTimeSchema.optional(),
        wait_ends_at: DateTimeSchema.optional().meta({
            description: 'Until then a released matter holds its documents.',
        }),
    })
    .meta({ id: 'Matter' });

export const MatterDocumentCountsSchema = z
    .strictObject({
        total: z.number().int(),
        protected: z.number().int().meta({ description: 'Every file has its protected copy.' }),
        incomplete: z.number().int().meta({
            description: 'Cannot be changed, but a file has no protected copy yet, or its original was altered.',
        }),
        outside: z.number().int().meta({
            description: 'The file is not in the storage of the project, so only the document itself is protected.',
        }),
    })
    .meta({ id: 'MatterDocumentCounts', description: 'Documents that the matter holds, each counted in one group.' });

export const MatterDetailsSchema = MatterSchema.extend({ documents: MatterDocumentCountsSchema }).meta({
    id: 'MatterDetails',
});

export const MatterListSchema = z.array(MatterSchema).meta({ id: 'MatterList' });

export const MatterDocumentIdsPayloadSchema = z
    .strictObject({ document_ids: z.array(IdSchema).min(1).max(1000) })
    .meta({ id: 'MatterDocumentIdsPayload' });

export const MatterDocumentsChangeSchema = z
    .strictObject({
        done: z.array(z.string()),
        failed: z.array(z.string()).meta({
            description: 'Not a document that the caller may read, or not in the matter.',
        }),
    })
    .meta({ id: 'MatterDocumentsChange' });

export const RecordsDocumentPathParamsSchema = z
    .strictObject({ document_id: IdSchema })
    .meta({ id: 'RecordsDocumentPathParams' });

export const MatterDocumentsQuerySchema = z
    .strictObject({
        after: IdSchema.optional().meta({ description: 'The `next` of the page before.' }),
        limit: z.number().int().min(1).max(1000).optional(),
        name: z.string().min(1).max(200).optional().meta({ description: 'Text that the name contains.' }),
    })
    .meta({ id: 'MatterDocumentsQuery' });

export const MatterDocumentSchema = z
    .strictObject({
        id: z.string(),
        name: z.string(),
        added_by: z.enum(['filter', 'person', 'agent']),
        added_at: DateTimeSchema,
        wait_ends_at: DateTimeSchema.optional().meta({
            description: 'Set when the document was taken out of the matter, which holds it until then.',
        }),
    })
    .meta({ id: 'MatterDocument' });

export const MatterDocumentPageSchema = z
    .strictObject({
        documents: z.array(MatterDocumentSchema).meta({
            description: 'Only the documents that the caller may read.',
        }),
        next: z.string().optional().meta({ description: 'Absent on the last page.' }),
    })
    .meta({ id: 'MatterDocumentPage' });

export const MatterExportSchema = z
    .strictObject({
        id: z.string(),
        created_by: z.string().meta({ description: 'Principal ref of the person who made it.' }),
        created_at: DateTimeSchema,
        revisions: z.number().int(),
        files: z.number().int().meta({ description: 'Originals and texts. A file that revisions share counts once.' }),
        missing: z
            .number()
            .int()
            .meta({ description: 'Revisions with an original or a text that has no protected copy.' }),
        withheld: z.number().int().meta({
            description: 'Revisions that the matter held and that the person who made the export may not read.',
        }),
    })
    .meta({ id: 'MatterExport', description: 'The list of files that each download of the export has.' });

export const MatterExportListSchema = z.array(MatterExportSchema).meta({ id: 'MatterExportList' });

export const MatterExportPathParamsSchema = z
    .strictObject({ export_id: IdSchema })
    .meta({ id: 'MatterExportPathParams' });

export const RecordsRunResponseSchema = z
    .strictObject({
        completed: z.boolean().meta({
            description: 'False when there was too much to do in one request, or something failed. Ask again to go on.',
        }),
    })
    .meta({ id: 'RecordsRunResponse' });

const ReportedDocumentsSchema = z.strictObject({
    count: z.number().int(),
    document_ids: z.array(IdSchema).meta({ description: 'The first 1,000.' }),
});

export const RecordsRestoreReportSchema = z
    .strictObject({
        lost_protection: ReportedDocumentsSchema.meta({
            description: 'Documents with a protected copy that the ledger does not know: they lost a hold or a record.',
        }),
        returned: ReportedDocumentsSchema.meta({
            description: 'Documents that were destroyed, and that the backup brought back.',
        }),
    })
    .meta({ id: 'RecordsRestoreReport' });

const DaySchema = z
    .string()
    .regex(/^[12]\d{3}-\d{2}-\d{2}$/)
    .meta({ format: 'date' });

const RecordSeriesCodeSchema = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,49}$/);

export const RecordSeriesRuleSchema = z
    .strictObject({
        filter: z.record(z.string(), z.unknown()).meta({
            description: 'MongoDB query on documents, such as their type and properties.',
        }),
        date_field: z
            .string()
            .regex(/^(created_at|properties(\.[A-Za-z0-9_-]+)+)$/)
            .meta({ description: 'The field with the start date, such as `properties.end_date`.' }),
    })
    .meta({
        id: 'RecordSeriesRule',
        description: 'Proposes the series for the documents that match. A person still approves each record.',
    });

export const SaveRecordSeriesPayloadSchema = z
    .strictObject({
        code: RecordSeriesCodeSchema,
        title: z.string().min(1).max(200),
        description: z.string().min(1).max(2000).optional().meta({
            description: 'Which documents belong to it. The model that proposes series reads it.',
        }),
        authority: z.string().min(1).max(500).optional().meta({ description: 'The law or policy it comes from.' }),
        trigger: z.string().min(1).max(200).meta({
            description: 'What starts the retention period, such as the end of the contract.',
        }),
        period: z
            .string()
            .regex(/^P([1-9]\d{0,2}Y|[1-9]\d{0,3}[MD])$/)
            .optional()
            .meta({ description: 'Years, months or days, such as `P7Y`. Only with the action `destroy`.' }),
        action: z.enum(['destroy', 'keep']).meta({
            description: 'What happens at the end of the period. A record of a series to `keep` is never due.',
        }),
        rule: RecordSeriesRuleSchema.optional(),
    })
    .meta({ id: 'SaveRecordSeriesPayload' });

export const RecordSeriesSchema = SaveRecordSeriesPayloadSchema.extend({
    version: z.number().int().meta({ description: 'Records keep the version they were approved for.' }),
    effective_at: DateTimeSchema,
}).meta({ id: 'RecordSeries', description: 'An entry of the retention schedule, in its latest version.' });

export const RecordSeriesListSchema = z.array(RecordSeriesSchema).meta({ id: 'RecordSeriesList' });

export const RecordQuoteSchema = z
    .strictObject({
        text: z.string().min(1).max(2000),
        page: z.number().int().min(1).optional(),
    })
    .meta({ id: 'RecordQuote', description: 'A passage of the document.' });

export const ProposeRecordPayloadSchema = z
    .strictObject({
        document_id: IdSchema,
        series_code: RecordSeriesCodeSchema,
        start_date: DaySchema.optional().meta({
            description: 'The day that starts the retention period. Leave it out when the document does not say.',
        }),
        quotes: z.array(RecordQuoteSchema).max(20).optional(),
        model: z.string().min(1).max(200).optional().meta({ description: 'The model that made the proposal.' }),
        prompt_version: z.string().min(1).max(200).optional(),
    })
    .meta({ id: 'ProposeRecordPayload' });

const ProposalAuthorTypeSchema = z.enum(['rule', 'model', 'person']);

export const RecordProposalSchema = z
    .strictObject({
        id: z.string(),
        document: z.strictObject({ id: z.string(), name: z.string(), type: z.string().optional() }),
        series_code: z.string(),
        series_version: z.number().int().meta({ description: 'The latest version, which an approval applies.' }),
        start_date: DaySchema.optional(),
        due_at: DateTimeSchema.optional().meta({ description: 'When the record would be due, if it is approved.' }),
        quotes: z.array(RecordQuoteSchema),
        author_type: ProposalAuthorTypeSchema,
        model: z.string().optional(),
        created_at: DateTimeSchema,
        content_hash: z
            .string()
            .meta({ description: 'The content and the series under review, to send back with the decision.' }),
    })
    .meta({ id: 'RecordProposal' });

export const RecordProposalsQuerySchema = z
    .strictObject({
        series_code: RecordSeriesCodeSchema.optional(),
        type_id: z.string().min(1).max(200).optional().meta({
            description: 'Only documents of this type, as in the groups. `none`: those without a type.',
        }),
        after: IdSchema.optional().meta({ description: 'The `next` of the page before.' }),
        limit: z.number().int().min(1).max(100).optional(),
    })
    .meta({ id: 'RecordProposalsQuery' });

export const RecordProposalPageSchema = z
    .strictObject({
        proposals: z.array(RecordProposalSchema).meta({
            description: 'Only for the documents that the caller may read.',
        }),
        next: z.string().optional().meta({ description: 'Absent on the last page.' }),
    })
    .meta({ id: 'RecordProposalPage' });

export const RecordProposalGroupListSchema = z
    .array(
        z.strictObject({
            series_code: z.string(),
            type: z.strictObject({ id: z.string(), name: z.string().optional() }).optional(),
            count: z.number().int(),
        }),
    )
    .meta({ id: 'RecordProposalGroupList', description: 'How many proposals wait, by series and document type.' });

export const DecideRecordProposalsPayloadSchema = z
    .strictObject({
        items: z
            .array(z.strictObject({ proposal_id: IdSchema, content_hash: z.string().regex(/^[a-f0-9]{64}$/) }))
            .min(1)
            .max(100),
        approve: z.boolean().meta({ description: 'False: the document is not a record.' }),
        correction: z
            .strictObject({
                series_code: RecordSeriesCodeSchema,
                series_version: z
                    .number()
                    .int()
                    .meta({ description: 'The one the person saw. It must be the latest.' }),
                start_date: DaySchema.optional(),
            })
            .optional()
            .meta({ description: 'Replaces what was proposed. Only when approving.' }),
    })
    .meta({ id: 'DecideRecordProposalsPayload' });

export const RecordDecisionResultSchema = z
    .strictObject({
        done: z.array(z.string()).meta({ description: 'Ids of the proposals that were answered.' }),
        failed: z.array(
            z.strictObject({
                proposal_id: z.string(),
                reason: z.enum(['not_found', 'changed', 'own_proposal', 'in_intake', 'outside_storage']),
            }),
        ),
    })
    .meta({ id: 'RecordDecisionResult' });

export const DocumentRecordSchema = z
    .strictObject({
        id: z.string(),
        state: z.enum(['declaring', 'active', 'due', 'approved', 'destroying', 'destroyed']).meta({
            description: '`declaring`: locked, but a file has no protected copy yet.',
        }),
        reasons: z.array(
            z.strictObject({
                type: z.enum(['series', 'manual']),
                series: z
                    .strictObject({
                        code: z.string(),
                        version: z.number().int(),
                        title: z.string(),
                        trigger: z.string(),
                        period: z.string().optional(),
                    })
                    .optional()
                    .meta({ description: 'The version of the series that applies to this record.' }),
                start_date: DaySchema.optional().meta({ description: 'The day the period of the series starts from.' }),
                note: z.string().optional(),
                ends_at: DateTimeSchema.optional().meta({ description: 'Absent while no end is known.' }),
            }),
        ),
        due_at: DateTimeSchema.optional(),
        version: z.number().int().meta({ description: 'Raised by each change. Send it back to change the record.' }),
    })
    .meta({ id: 'DocumentRecord' });

const NoteSchema = z.string().max(1000).regex(/\S/);

export const KeepRecordPayloadSchema = z
    .strictObject({
        version: z.number().int(),
        note: NoteSchema.meta({ description: 'Why the document is kept longer.' }),
        until: DaySchema.meta({ description: 'The last day it is kept for this reason. It must be in the future.' }),
    })
    .meta({ id: 'KeepRecordPayload' });

export const CorrectRecordPayloadSchema = z
    .strictObject({
        version: z.number().int(),
        series_code: RecordSeriesCodeSchema,
        series_version: z
            .number()
            .int()
            .meta({ description: 'The one the person saw: the latest one, or the one the record already has.' }),
        start_date: DaySchema.optional(),
        note: NoteSchema.meta({ description: 'Why: a correction can shorten how long it is kept.' }),
    })
    .meta({ id: 'CorrectRecordPayload' });

/** The id of a document, and its due date in milliseconds when it has one. */
const DUE_CURSOR_PATTERN = /^[0-9a-f]{24}(:-?\d{1,16})?$/;

export const DueRecordsQuerySchema = z
    .strictObject({
        when: z.enum(['now', 'later', 'never']).meta({
            description: '`never`: the series is kept permanently, or the date that starts its period is not known.',
        }),
        after: z.string().regex(DUE_CURSOR_PATTERN).optional().meta({ description: 'The `next` of the page before.' }),
        limit: z.number().int().min(1).max(100).optional(),
    })
    .meta({ id: 'DueRecordsQuery' });

export const DueRecordPageSchema = z
    .strictObject({
        records: z
            .array(
                z.strictObject({
                    document: z.strictObject({ id: z.string(), name: z.string(), type: z.string().optional() }),
                    series_code: z.string().optional(),
                    due_at: DateTimeSchema.optional(),
                }),
            )
            .meta({ description: 'Only the documents that the caller may read, the earliest due first.' }),
        next: z.string().optional().meta({ description: 'Absent on the last page.' }),
    })
    .meta({ id: 'DueRecordPage' });

export const RecordBatchPathParamsSchema = z.strictObject({ batch_id: IdSchema }).meta({ id: 'RecordBatchPathParams' });

const recordBatchFields = {
    id: z.string(),
    status: z.enum(['review', 'waiting', 'running', 'done', 'cancelled']).meta({
        description:
            '`waiting`: approved. The destruction starts at `starts_at`. `running`: it has started, and nobody can ' +
            'stop it. `done`: every record left in the batch is destroyed.',
    }),
    records: z.number().int().meta({
        description: 'A record that is held, kept longer or corrected leaves the batch, also after the approval.',
    }),
    created_at: DateTimeSchema,
    approved_by: z.string().optional().meta({ description: 'Principal ref.' }),
    approved_at: DateTimeSchema.optional(),
    starts_at: DateTimeSchema.optional(),
};

export const RecordBatchSchema = z.strictObject(recordBatchFields).meta({ id: 'RecordBatch' });

export const RecordBatchListSchema = z.array(RecordBatchSchema).meta({ id: 'RecordBatchList' });

export const RecordBatchDetailsSchema = z
    .strictObject({
        ...recordBatchFields,
        series: z
            .array(z.strictObject({ code: z.string(), count: z.number().int() }))
            .meta({ description: 'Of the records whose document the caller may read.' }),
        excluded: z
            .strictObject({
                unreadable: z.number().int().meta({ description: 'The caller may not read the document.' }),
                own: z.number().int().meta({ description: 'The caller proposed or changed the record.' }),
                files: z.number().int().meta({ description: 'A file has no protected copy, or changed since.' }),
            })
            .meta({ description: 'The records that the caller cannot approve. They go to another batch.' }),
        outside_files: z
            .number()
            .int()
            .meta({
                description:
                    'Files of the records that are in the storage of the project, but not in the folder of their document. ' +
                    'The approval tells whether they are destroyed too.',
            }),
        content_hash: z.string().meta({
            description:
                'Identifies the records as they are now, and those that the caller can approve. Send it to approve.',
        }),
    })
    .meta({ id: 'RecordBatchDetails' });

export const RecordBatchRecordsQuerySchema = z
    .strictObject({
        after: IdSchema.optional().meta({ description: 'The `next` of the page before.' }),
        limit: z.number().int().min(1).max(100).optional(),
    })
    .meta({ id: 'RecordBatchRecordsQuery' });

export const RecordBatchPageSchema = z
    .strictObject({
        records: z
            .array(
                z.strictObject({
                    id: z.string(),
                    document: z.strictObject({ id: z.string(), name: z.string(), type: z.string().optional() }),
                    series_code: z.string().optional(),
                    due_at: DateTimeSchema.optional(),
                    obstacle: z
                        .enum(['own', 'files'])
                        .optional()
                        .meta({ description: 'Why the caller cannot approve it. See `excluded`.' }),
                }),
            )
            .meta({ description: 'Only those whose document the caller may read.' }),
        next: z.string().optional().meta({ description: 'Absent on the last page.' }),
    })
    .meta({ id: 'RecordBatchPage' });

export const ApproveRecordBatchPayloadSchema = z
    .strictObject({
        content_hash: z.string().regex(/^[a-f0-9]{64}$/),
        outside_files: z
            .boolean()
            .optional()
            .meta({
                description:
                    'Destroys the `outside_files` of the batch too, unless another document uses them. Otherwise the ' +
                    'certificate lists them as kept.',
            }),
    })
    .meta({ id: 'ApproveRecordBatchPayload' });

export const RecordBatchCertificateSchema = z
    .strictObject({
        batch_id: z.string(),
        test: z.boolean().meta({ description: 'It proves nothing: the project uses the test mode.' }),
        status: z.enum(['running', 'done']),
        approved_by: z.string().meta({ description: 'Principal ref.' }),
        approved_at: DateTimeSchema,
        remaining: z.number().int().meta({
            description: 'Records of the batch that are not destroyed yet, or not checked for the last time.',
        }),
        checked: z.array(z.string()).meta({ description: 'What was removed for each record, and checked twice.' }),
        not_checked: z.string(),
        records: z.array(
            z.strictObject({
                id: z.string(),
                document_id: z.string(),
                title: z.string().optional(),
                revisions: z.number().int(),
                series: z.strictObject({ code: z.string(), version: z.number().int() }).optional(),
                due_at: DateTimeSchema.optional(),
                started_at: DateTimeSchema,
                destroyed_at: DateTimeSchema.meta({ description: 'When the last check found nothing.' }),
                files: z
                    .array(z.strictObject({ name: z.string(), sha256: z.string().optional() }))
                    .meta({ description: 'The originals that were destroyed.' }),
                kept: z.array(
                    z.strictObject({
                        name: z.string(),
                        reason: z.enum(['used', 'not_included', 'outside_storage']).meta({
                            description:
                                '`used`: by another document. `not_included`: in the approval. `outside_storage`: not in ' +
                                'the storage of the project.',
                        }),
                    }),
                ),
            }),
        ),
    })
    .meta({ id: 'RecordBatchCertificate' });
