import type { AppGithubConnectionStatus } from '@vertesia/common';
import type { Command } from 'commander';
import { getClient } from '../client.js';

export function registerAppGithubConnectionCommands(apps: Command, program: Command) {
    const github = apps.command('github-connection').description('Manage your GitHub identity for App Builder');
    const print = (status: AppGithubConnectionStatus, json?: boolean) => {
        if (json) console.log(JSON.stringify(status, null, 2));
        else {
            for (const connection of status.connections) {
                console.log(
                    `${connection.id === status.selected_connection_id ? '*' : ' '} ${connection.login} (${connection.id})`,
                );
            }
            console.log(status.access_error ?? (status.can_write ? 'Read/write access' : 'Read-only access'));
        }
    };
    github
        .command('status <app>')
        .option('--json', 'Print connection metadata as JSON')
        .action(async (app: string, options: { json?: boolean }) =>
            print(await (await getClient(program)).apps.getGithubConnection(app), options.json),
        );
    github
        .command('select <app> <connectionId>')
        .option('--json', 'Print connection metadata as JSON')
        .action(async (app: string, connectionId: string, options: { json?: boolean }) =>
            print(await (await getClient(program)).apps.selectGithubConnection(app, connectionId), options.json),
        );
    github
        .command('disconnect <app>')
        .description('Remove the selected authorization from all your apps in this project')
        .option('--json', 'Print remaining connection metadata as JSON')
        .action(async (app: string, options: { json?: boolean }) =>
            print(await (await getClient(program)).apps.disconnectGithubConnection(app), options.json),
        );
}
