import type { ListSchedulesQuery, ScheduleListItem } from '@vertesia/common';
import { type Command, Option } from 'commander';
import { getClient } from '../client.js';

interface ListSchedulesOptions {
    name?: string;
    runs?: string;
    target?: ListSchedulesQuery['target'];
    status?: 'active' | 'paused';
    interaction?: string[];
    process?: string[];
    json?: boolean;
}

function scheduleLine(schedule: ScheduleListItem): string {
    const runs = schedule.interaction_name ?? schedule.interaction ?? schedule.process_name ?? schedule.process ?? '-';
    return [
        schedule.id,
        schedule.enabled ? 'active' : 'paused',
        schedule.name,
        runs,
        `${schedule.cron_expression} (${schedule.timezone ?? 'UTC'})`,
    ].join('\t');
}

export function registerSchedulesCommand(program: Command) {
    const schedules = program.command('schedules').description('Inspect the recurring schedules of the project.');
    schedules
        .command('list')
        .description('List the schedules. Filters combine: a schedule must match all of them.')
        .option('--name <text>', 'Only schedules whose name contains this text')
        .option('--runs <text>', 'Only schedules whose agent or process name or ID contains this text')
        .addOption(new Option('--target <target>', 'Only schedules of this kind').choices(['agent', 'process']))
        .addOption(new Option('--status <status>', 'Only schedules in this state').choices(['active', 'paused']))
        .option('--interaction <ids...>', 'Only schedules of these interactions, by exact ID or endpoint name')
        .option('--process <ids...>', 'Only schedules of these process definitions, by exact ID')
        .option('--json', 'Print the full result as JSON')
        .action(async ({ status, json, ...filters }: ListSchedulesOptions) => {
            const client = await getClient(program);
            const result = await client.store.schedules.list({
                ...filters,
                enabled: status && status === 'active',
            });
            if (json) {
                console.log(JSON.stringify(result, null, 2));
                return;
            }
            for (const schedule of result) console.log(scheduleLine(schedule));
        });
}
