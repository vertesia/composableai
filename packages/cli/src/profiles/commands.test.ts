import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import { join } from 'node:path';
import type Enquirer from 'enquirer';
import { expect, it, vi } from 'vitest';

vi.mock('enquirer', async (importOriginal) => {
    const { default: Prompt } = await importOriginal<{ default: typeof Enquirer }>();
    // Exercise the real select prompt, with EU1 focused and submitted without a terminal.
    const picker = new Prompt({ show: false, autofocus: 'eu1' });
    picker.on('prompt', (prompt) => prompt.once('run', () => prompt.submit()));
    return { default: { prompt: picker.prompt.bind(picker) } };
});

it('uses the EU1 browser and STS endpoints when EU1 is selected in profiles add', async ({ onTestFinished }) => {
    const home = await mkdtemp(join(os.tmpdir(), 'cli-region-picker-'));
    vi.spyOn(os, 'homedir').mockReturnValue(home);
    onTestFinished(async () => {
        vi.restoreAllMocks();
        await rm(home, { recursive: true, force: true });
    });

    const { ConfigureProfile } = await import('./index.js');
    const { createProfile } = await import('./commands.js');
    const start = vi.spyOn(ConfigureProfile.prototype, 'start').mockResolvedValue();

    await createProfile('eu-project', { target: 'prod' });

    expect(start.mock.contexts[0]).toMatchObject({
        data: {
            region: 'eu1',
            config_url: 'https://cloud.eu1.vertesia.io/cli',
            oauth_server_url: 'https://sts.eu1.vertesia.io',
        },
    });
});
