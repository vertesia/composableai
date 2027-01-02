import { render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../../i18n/index.js';
import { UserInfo, UserName } from './UserInfo';

const { retrieveApiKey, retrieveGroup, retrieveServiceAccount, retrieveUser, session } = vi.hoisted(() => ({
    session: { isMissing: false },
    retrieveApiKey: vi.fn(),
    retrieveGroup: vi.fn(),
    retrieveServiceAccount: vi.fn(),
    retrieveUser: vi.fn(),
}));

vi.mock('@vertesia/ui/session', () => ({
    useUserSession: () => {
        if (session.isMissing) throw new Error('No session');
        return {
            client: {
                apikeys: {
                    retrieve: retrieveApiKey,
                },
                iam: {
                    groups: {
                        retrieve: retrieveGroup,
                    },
                },
                serviceAccounts: {
                    retrieve: retrieveServiceAccount,
                },
                users: {
                    retrieve: retrieveUser,
                },
            },
        };
    },
}));

describe('UserInfo', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('renders a missing API key as an unknown principal and caches the 404', async () => {
        const error = Object.assign(new Error('Not Found'), { status: 404 });
        retrieveApiKey.mockRejectedValueOnce(error);

        render(
            <I18nProvider lng="en">
                <UserInfo userRef="apikey:missing-key-for-test" showTitle />
                <UserInfo userRef="apikey:missing-key-for-test" showTitle />
            </I18nProvider>,
        );

        await waitFor(() => {
            expect(screen.getAllByText('Unknown User')).toHaveLength(2);
        });
        expect(screen.queryByText('Failed to fetch the apikey')).toBeNull();
        expect(retrieveApiKey).toHaveBeenCalledTimes(1);
    });

    it('renders a missing user as an unknown principal and caches the 404', async () => {
        const error = Object.assign(new Error('Not Found'), { status: 404 });
        retrieveUser.mockRejectedValueOnce(error);

        render(
            <I18nProvider lng="en">
                <UserInfo userRef="user:missing-user-for-test" showTitle />
                <UserInfo userRef="user:missing-user-for-test" showTitle />
            </I18nProvider>,
        );

        await waitFor(() => {
            expect(screen.getAllByText('Unknown User')).toHaveLength(2);
        });
        expect(screen.queryByText('Failed to fetch user')).toBeNull();
        expect(retrieveUser).toHaveBeenCalledTimes(1);
    });

    it('names a service account of the organization, in an avatar and alone', async () => {
        retrieveServiceAccount.mockResolvedValue({ id: '66b27abd91cf39f93cdc1000', name: 'Nightly worker' });
        render(
            <I18nProvider lng="en">
                <UserInfo userRef="service_account:66b27abd91cf39f93cdc1000" showTitle />
                <p>
                    <UserName userRef="service_account:66b27abd91cf39f93cdc1000" />
                </p>
            </I18nProvider>,
        );
        expect(await screen.findAllByText('Nightly worker')).toHaveLength(2);
        expect(retrieveServiceAccount).toHaveBeenCalledTimes(1);
    });

    it('shows the whole ID of a service that has no record, and asks for none', () => {
        render(
            <I18nProvider lng="en">
                <UserInfo userRef="service_account:workflow-worker" showTitle />
                <p>
                    <UserName userRef="service_account:workflow-worker" />
                </p>
                <UserInfo userRef="service_account:service_account:a:p:1700000000" showTitle />
            </I18nProvider>,
        );
        screen.getByText('Service Account : workflow-worker');
        screen.getByText('Service Account workflow-worker');
        screen.getByText('Service Account : ~000000');
        expect(retrieveServiceAccount).not.toHaveBeenCalled();
    });

    it('shows the ID of a service account that the reader may not open, and asks once', async () => {
        retrieveServiceAccount.mockRejectedValue(Object.assign(new Error('Forbidden'), { status: 403 }));
        render(
            <I18nProvider lng="en">
                <UserInfo userRef="service_account:66b27abd91cf39f93cdc1335" showTitle />
                <UserInfo userRef="service_account:66b27abd91cf39f93cdc1335" showTitle />
            </I18nProvider>,
        );

        await waitFor(() => expect(retrieveServiceAccount).toHaveBeenCalledTimes(1));
        expect(await screen.findAllByText(/~dc1335/)).toHaveLength(2);
    });

    it('fetches only the user for an agent acting on behalf of a user', async () => {
        retrieveUser.mockResolvedValueOnce({ id: 'agent-user-for-test', name: 'Ada Lovelace' });

        render(
            <I18nProvider lng="en">
                <UserInfo userRef="agent:acct:proj:1700000000:user:agent-user-for-test" showTitle />
            </I18nProvider>,
        );

        await waitFor(() => {
            expect(retrieveUser).toHaveBeenCalledWith('agent-user-for-test');
        });
        expect(retrieveUser).toHaveBeenCalledTimes(1);
        expect(retrieveApiKey).not.toHaveBeenCalled();
    });

    it('fetches only the API key for an agent acting on behalf of an API key', async () => {
        retrieveApiKey.mockResolvedValueOnce({ id: 'agent-key-for-test', name: 'CI key' });

        render(
            <I18nProvider lng="en">
                <UserInfo userRef="agent:acct:proj:1700000000:apikey:agent-key-for-test" showTitle />
            </I18nProvider>,
        );

        await waitFor(() => {
            expect(retrieveApiKey).toHaveBeenCalledWith('agent-key-for-test');
        });
        expect(retrieveApiKey).toHaveBeenCalledTimes(1);
        expect(retrieveUser).not.toHaveBeenCalled();
    });

    it('renders a missing group as an unknown principal and caches the 404', async () => {
        const error = Object.assign(new Error('Not Found'), { status: 404 });
        retrieveGroup.mockRejectedValueOnce(error);

        render(
            <I18nProvider lng="en">
                <UserInfo userRef="group:missing-group-for-test" showTitle />
                <UserInfo userRef="group:missing-group-for-test" showTitle />
            </I18nProvider>,
        );

        await waitFor(() => {
            expect(screen.getAllByText('Unknown User')).toHaveLength(2);
        });
        expect(screen.queryByText('Failed to fetch group')).toBeNull();
        expect(retrieveGroup).toHaveBeenCalledTimes(1);
    });

    it('gives the name alone of a person, of their agent and of a service account', async () => {
        retrieveUser.mockResolvedValue({ name: 'Ann Lee', email: 'ann@example.com' });
        retrieveApiKey.mockResolvedValue({ name: 'Nightly import' });
        render(
            <I18nProvider lng="en">
                <p>
                    <UserName userRef="user:name-test" isMe />
                </p>
                <p>
                    <UserName userRef="agent:a:p:1:user:name-test" isMe />
                </p>
                <p>
                    <UserName userRef="apikey:name-test" />
                </p>
                <p>
                    <UserName userRef="service_account:service_account:a:p123456" />
                </p>
                <p>
                    <UserName userRef="system" />
                </p>
            </I18nProvider>,
        );
        for (const name of ['Ann Lee (me)', 'Agent (Ann Lee)', 'Nightly import', 'Service Account ~123456']) {
            await screen.findByText(name);
        }
        screen.getByText('System User');
        expect(retrieveUser).toHaveBeenCalledTimes(1);
    });

    it('gives the names that need no request where there is no session', () => {
        session.isMissing = true;
        try {
            render(
                <I18nProvider lng="en">
                    <p>
                        <UserName userRef="system" />
                    </p>
                    <p>
                        <UserName userRef="email:zoe@example.com" />
                    </p>
                </I18nProvider>,
            );
            screen.getByText('System User');
            screen.getByText('Agent (zoe@example.com)');
        } finally {
            session.isMissing = false;
        }
    });

    it('says that the user of a name is unknown', async () => {
        retrieveUser.mockRejectedValueOnce(Object.assign(new Error('Not Found'), { status: 404 }));
        render(
            <I18nProvider lng="en">
                <UserName userRef="user:missing-name-for-test" />
            </I18nProvider>,
        );
        await screen.findByText('Unknown User');
    });
});
