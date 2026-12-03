import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@vertesia/ui/i18n', () => ({ useUITranslation: () => ({ t: (key: string) => key }) }));

const { default: SignInTenantBlockedStep } = await import('./SignInTenantBlockedStep');

describe('SignInTenantBlockedStep', () => {
    it('says an invite is needed when there is none', () => {
        render(<SignInTenantBlockedStep email="jb@example.com" onBack={vi.fn()} />);

        expect(screen.getByText('auth.blocked.title')).toBeTruthy();
        expect(screen.queryByText('auth.inviteLink.title')).toBeNull();
    });

    it('points to the invitation email when the invitation needs its link', () => {
        render(<SignInTenantBlockedStep email="jb@example.com" inviteLinkRequired onBack={vi.fn()} />);

        expect(screen.getByText('auth.inviteLink.title')).toBeTruthy();
        expect(screen.queryByText('auth.blocked.title')).toBeNull();
    });
});
