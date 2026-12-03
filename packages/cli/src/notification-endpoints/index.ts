import type { Command } from 'commander';
import { getClient } from '../client.js';

function print(value: unknown) {
    console.log(JSON.stringify(value, null, 2));
}

/**
 * `vertesia notification-endpoints`: the registered receivers of workflow notifications. A notification sent to a
 * registered URL is signed with the Standard Webhooks `v1` scheme and the endpoint's secret, printed once by `create`
 * and `rotate-secret`.
 */
export function registerNotificationEndpointsCommand(program: Command) {
    const command = program
        .command('notification-endpoints')
        .description(
            'Manage the registered receivers of workflow notifications, which get signed notifications. ' +
                'All output is JSON.',
        );
    command.command('list').action(async () => print(await (await getClient(program)).notificationEndpoints.list()));
    command
        .command('get <id>')
        .action(async (id: string) => print(await (await getClient(program)).notificationEndpoints.retrieve(id)));
    command
        .command('create <url>')
        .description(
            'Register a receiver. It must first answer a signed verification request by echoing its challenge. ' +
                'Prints the signing secret once.',
        )
        .option('--name <name>', 'A name for the endpoint')
        .action(async (url: string, options: { name?: string }) => {
            const payload = { url, ...(options.name !== undefined ? { name: options.name } : {}) };
            print(await (await getClient(program)).notificationEndpoints.create(payload));
        });
    command
        .command('rename <id> <name>')
        .action(async (id: string, name: string) =>
            print(await (await getClient(program)).notificationEndpoints.update(id, { name })),
        );
    command
        .command('rotate-secret <id>')
        .description('Create a new signing secret, printed once. The previous one keeps signing for a day.')
        .action(async (id: string) => print(await (await getClient(program)).notificationEndpoints.rotateSecret(id)));
    command
        .command('delete <id>')
        .option('-y, --yes', 'Confirm deletion: notifications to this URL are then sent unsigned')
        .action(async (id: string, options: { yes?: boolean }) => {
            if (!options.yes) throw new Error('Use --yes to confirm: notifications to this URL are then unsigned.');
            print(await (await getClient(program)).notificationEndpoints.delete(id));
        });
}
