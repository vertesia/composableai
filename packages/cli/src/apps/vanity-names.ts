import type { Command } from 'commander';
import { getClient } from '../client.js';

function print(value: unknown) {
    console.log(JSON.stringify(value, null, 2));
}

export function registerAppVanityNameCommands(apps: Command, program: Command) {
    const vanityNames = apps
        .command('vanity-names')
        .description('Give an app short host names of its own, such as invoices.us1.vertesia.app');

    vanityNames
        .command('list <appId>')
        .description('List the vanity names of an app in the current project')
        .action(async (appId: string) => {
            print(await (await getClient(program)).apps.listVanityNames(appId));
        });

    vanityNames
        .command('set <appId> <name>')
        .description(
            "Give an app a vanity name; it serves what the app's installation in this project follows, or --alias",
        )
        .option('--alias <alias>', 'Pin the name to this deployment alias of the app, such as preview')
        .action(async (appId: string, name: string, options: { alias?: string }) => {
            const client = await getClient(program);
            print(
                options.alias !== undefined
                    ? await client.apps.setVanityName(appId, name, { deployment_alias: options.alias })
                    : await client.apps.setVanityName(appId, name),
            );
        });

    vanityNames
        .command('delete <appId> <name>')
        .alias('remove')
        .description('Remove a vanity name of an app')
        .action(async (appId: string, name: string) => {
            print(await (await getClient(program)).apps.deleteVanityName(appId, name));
        });
}
