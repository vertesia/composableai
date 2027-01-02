import type { Command } from 'commander';
import { getClient } from '../client.js';

function print(value: unknown) {
    console.log(JSON.stringify(value, null, 2));
}

export function registerServiceAccountsCommand(program: Command) {
    const command = program
        .command('service-accounts')
        .description(
            'Show the service accounts of the organization. They are created and changed in Studio, by a signed-in ' +
                'organization administrator. All output is JSON.',
        );
    command.command('list').action(async () => print(await (await getClient(program)).serviceAccounts.list()));
    command
        .command('get <id>')
        .action(async (id: string) => print(await (await getClient(program)).serviceAccounts.retrieve(id)));
    command
        .command('connections <id>')
        .description('List the ways a service account can sign in')
        .action(async (id: string) => print(await (await getClient(program)).serviceAccounts.listConnections(id)));
}
