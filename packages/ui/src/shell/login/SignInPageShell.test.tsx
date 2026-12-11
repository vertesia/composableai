import { cleanup, render, screen } from '@testing-library/react';
import { Env } from '@vertesia/ui/env';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SignInPageShell } from './SignInPageShell';

describe('SignInPageShell footer', () => {
    beforeEach(() => {
        Env.init({
            name: 'test',
            version: 'test',
            isLocalDev: true,
            isDocker: false,
            type: 'development',
            region: 'eu1',
            endpoints: { studio: '', zeno: '', sts: '' },
        });
    });
    afterEach(cleanup);

    it('shows the read-only region tag by default', () => {
        render(<SignInPageShell>step</SignInPageShell>);
        expect(screen.getByText('EU1')).toBeTruthy();
    });

    it('replaces the region tag with the region slot', () => {
        render(<SignInPageShell region={<button type="button">Switch region</button>}>step</SignInPageShell>);
        expect(screen.getByRole('button', { name: 'Switch region' })).toBeTruthy();
        expect(screen.queryByText('EU1')).toBeNull();
    });
});
