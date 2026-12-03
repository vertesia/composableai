import type { Command } from 'commander';
import { getClient } from '../client.js';

function print(value: unknown) {
    console.log(JSON.stringify(value, null, 2));
}

/**
 * `vertesia notification-signing`: how the project signs its workflow notifications. With signing on, every
 * notification carries Standard Webhooks `v1` headers made with the project's secret, printed once by `rotate-secret`.
 */
export function registerNotificationSigningCommand(program: Command) {
    const command = program
        .command('notification-signing')
        .description("Manage the signing of the project's workflow notifications. All output is JSON.");
    command
        .command('get')
        .description('Show whether notifications are signed, and the label of the current secret')
        .action(async () => print(await (await getClient(program)).notificationSigning.retrieve()));
    command
        .command('rotate-secret')
        .description(
            'Create a new signing secret, printed once, and sign every notification with it. Turns signing on when ' +
                'it is off; after a rotation the previous secret keeps signing for a day.',
        )
        .action(async () => print(await (await getClient(program)).notificationSigning.rotateSecret()));
    command
        .command('disable')
        .description('Stop signing: the secrets are deleted and notifications go out unsigned')
        .option('-y, --yes', 'Confirm: notifications are then sent unsigned')
        .action(async (options: { yes?: boolean }) => {
            if (!options.yes) throw new Error('Use --yes to confirm: notifications are then sent unsigned.');
            print(await (await getClient(program)).notificationSigning.disable());
        });
}
