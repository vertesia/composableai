import { z } from 'zod';
import { ProcessRunTypeSchema } from './process.js';

export const ScheduleTargetSchema = z.enum(['agent', 'process']).meta({
    id: 'ScheduleTarget',
    description: 'What a schedule starts.',
});

export const ScheduleRunAsCreatorSchema = z.object({ mode: z.literal('creator') }).meta({ id: 'ScheduleRunAsCreator' });

export const ScheduleRunAsUserSchema = z
    .object({ mode: z.literal('user'), user_id: z.string() })
    .meta({ id: 'ScheduleRunAsUser' });

export const ScheduleRunAsSchema = z
    .discriminatedUnion('mode', [ScheduleRunAsCreatorSchema, ScheduleRunAsUserSchema])
    .meta({ id: 'ScheduleRunAs', description: 'Who the runs of a schedule act as: its creator, or a named user.' });

export const ScheduleListItemSchema = z
    .object({
        id: z.string(),
        name: z.string(),
        description: z.string().optional(),
        target: ScheduleTargetSchema.optional().meta({
            description: 'What the schedule starts. Absent on older agent schedules.',
        }),
        interaction: z
            .string()
            .optional()
            .meta({ description: 'Interaction ID or endpoint name of an agent schedule.' }),
        interaction_name: z.string().optional().meta({ description: 'Interaction name, for display.' }),
        process: z.string().optional().meta({ description: 'Process definition ID of a process schedule.' }),
        process_name: z.string().optional().meta({
            description: 'Current name of the process. Absent when it was deleted, or is not a stored process.',
        }),
        run_type: ProcessRunTypeSchema.optional(),
        cron_expression: z.string(),
        timezone: z.string().optional().meta({ description: 'Time zone of the cron expression. UTC when absent.' }),
        enabled: z.boolean().meta({ description: 'False when the schedule is paused.' }),
        temporal_schedule_id: z.string().optional(),
        owner: z.string().optional(),
        run_as: ScheduleRunAsSchema.optional(),
        delegation_grant_id: z.string().optional(),
        delegation_expires_at: z.string().nullable().optional(),
        created_by: z.string(),
        updated_at: z.string().meta({ format: 'date-time' }),
        last_run_at: z.string().optional().meta({ format: 'date-time', description: 'Time of the latest run.' }),
        next_run_at: z.string().optional().meta({ format: 'date-time', description: 'Time of the next planned run.' }),
    })
    .meta({ id: 'ScheduleListItem', description: 'Summary of a schedule, as listed.' });

export const ScheduleListItemArraySchema = z.array(ScheduleListItemSchema).meta({ id: 'ScheduleListItemArray' });

export const ListSchedulesQuerySchema = z
    .object({
        name: z.string().optional().meta({
            description: 'Only schedules whose name contains this text, ignoring case.',
        }),
        runs: z.string().optional().meta({
            description:
                'Only schedules whose agent or process matches: its name or ID contains this text, ignoring case.',
        }),
        target: ScheduleTargetSchema.optional().meta({
            description: 'Only schedules that start an agent, or only those that start a process.',
        }),
        enabled: z.boolean().optional().meta({
            description: 'True for active schedules only, false for paused ones only.',
        }),
        interaction: z.array(z.string()).optional().meta({
            description: 'Only schedules that run one of these interactions, by the exact ID or endpoint name.',
        }),
        process: z.array(z.string()).optional().meta({
            description: 'Only schedules that run one of these process definitions, by exact ID.',
        }),
    })
    .meta({ id: 'ListSchedulesQuery' });
