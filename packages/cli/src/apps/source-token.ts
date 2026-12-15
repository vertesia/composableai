import type { Command } from 'commander';
import { getClient } from '../client.js';

export function registerAppSourceTokenCommand(apps: Command, program: Command) {
    apps.command('source-token <app>')
        .description('Issue a one-hour GitHub source token (requires app:manage in the development project)')
        .option('--json', 'Print the complete credentials response, including the secret token')
        .addHelpText(
            'after',
            '\nTreat stdout as a secret. Do not send it to agent transcripts or logs. Call again after expiry.',
        )
        .action(async (app: string, options: { json?: boolean }) => {
            const result = await (await getClient(program)).apps.createGithubSourceToken(app);
            console.log(options.json ? JSON.stringify(result, null, 2) : result.token);
        });
}
