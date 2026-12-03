import type { OAuthProviderAuthStatus } from '@vertesia/common';
import { useUITranslation } from '@vertesia/ui/i18n';
import { useUserSession } from '@vertesia/ui/session';
import { CheckCircle2, ExternalLink } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Button, Spinner, useToast } from '../../core/index.js';
import { OAuthStatusUnknown } from './OAuthStatusUnknown.js';
import { isOAuthStatusUnknownError, oauthErrorDetail } from './oauthStatusError.js';
import { useOAuthPopup } from './useOAuthPopup.js';

interface OAuthProviderConnectButtonProps {
    oauthProviderId: string;
    /**
     * The endpoint the token is for (RFC 8707). The button then connects, shows and disconnects the user's grant made
     * for that endpoint, which is kept apart from the provider's other grants.
     */
    resource?: string;
    onAuthChange?: () => void;
}

/**
 * Connect button for generic OAuth Providers (not MCP-specific).
 * Uses the OAuth Providers API for authorize/status/disconnect.
 */
export function OAuthProviderConnectButton({
    oauthProviderId,
    resource,
    onAuthChange,
}: OAuthProviderConnectButtonProps) {
    const { client } = useUserSession();
    const { t } = useUITranslation();
    const toast = useToast();
    const [status, setStatus] = useState<OAuthProviderAuthStatus | null>(null);
    const [statusUnknown, setStatusUnknown] = useState(false);
    const [loading, setLoading] = useState(true);
    const [authenticating, setAuthenticating] = useState(false);
    const [disconnecting, setDisconnecting] = useState(false);

    // Only the latest status request updates the button: a slower answer for a previous resource is discarded.
    const statusRequest = useRef(0);
    // The grant the button shows now. A disconnect still pending when the button moved to another grant must not
    // reload the old one's status over it.
    const shown = useRef({ oauthProviderId, resource });
    useEffect(() => {
        shown.current = { oauthProviderId, resource };
    }, [oauthProviderId, resource]);
    const loadStatus = useCallback(async () => {
        if (shown.current.oauthProviderId !== oauthProviderId || shown.current.resource !== resource) return;
        const request = ++statusRequest.current;
        try {
            setLoading(true);
            const data = await client.oauthProviders.getStatus(oauthProviderId, resource ? { resource } : {});
            if (request !== statusRequest.current) return;
            setStatus(data);
            setStatusUnknown(false);
        } catch (err: unknown) {
            if (request !== statusRequest.current) return;
            console.error('Failed to load OAuth provider status:', err);
            // The status held may be another grant's, such as the previous provider's for the same resource.
            setStatus(null);
            setStatusUnknown(isOAuthStatusUnknownError(err));
        } finally {
            if (request === statusRequest.current) setLoading(false);
        }
    }, [client, oauthProviderId, resource]);

    useEffect(() => {
        void loadStatus();
    }, [loadStatus]);

    const { openOAuthPopup } = useOAuthPopup({
        onComplete: () => {
            setAuthenticating(false);
            void loadStatus();
            onAuthChange?.();
        },
        onError: (error) => {
            console.error('OAuth provider auth failed:', error);
            setAuthenticating(false);
            toast({ status: 'error', title: t('oauthStatus.connectFailed'), description: error });
        },
    });

    const handleConnect = async () => {
        if (authenticating) return;
        try {
            setAuthenticating(true);
            const response = await client.oauthProviders.authorize(oauthProviderId, resource ? { resource } : {});
            if (response.authorization_url) {
                // Only the callback of this authorization completes it, not one from another tab or grant.
                openOAuthPopup(response.authorization_url, { state: response.state });
            }
        } catch (err: unknown) {
            console.error('Failed to authorize OAuth provider:', err);
            setAuthenticating(false);
            toast({ status: 'error', title: t('oauthStatus.connectFailed'), description: oauthErrorDetail(err) });
        }
    };

    const handleDisconnect = async () => {
        if (disconnecting) return;
        try {
            setDisconnecting(true);
            await client.oauthProviders.disconnect(oauthProviderId, resource ? { resource } : {});
            await loadStatus();
            onAuthChange?.();
        } catch (err: unknown) {
            console.error('Failed to disconnect OAuth provider:', err);
            toast({ status: 'error', title: t('oauthStatus.disconnectFailed'), description: oauthErrorDetail(err) });
        } finally {
            setDisconnecting(false);
        }
    };

    if (loading) {
        return <Spinner className="size-4" />;
    }

    if (statusUnknown) {
        return <OAuthStatusUnknown onRetry={() => void loadStatus()} />;
    }

    if (status?.authenticated && (!resource || status.resource === resource)) {
        return (
            <div className="flex items-center gap-2">
                <div className="flex items-center gap-1 text-success text-sm">
                    <CheckCircle2 className="size-4" />
                    <span>{t('oauthProvider.connected')}</span>
                </div>
                <Button variant="outline" size="sm" onClick={handleDisconnect} disabled={disconnecting}>
                    {disconnecting ? <Spinner className="size-3" /> : t('oauthProvider.disconnect')}
                </Button>
            </div>
        );
    }

    return (
        <Button variant="outline" size="sm" onClick={handleConnect} disabled={authenticating}>
            {authenticating ? (
                <>
                    <Spinner className="size-4" />
                    <span>{t('oauthProvider.authenticating')}</span>
                </>
            ) : (
                <>
                    <ExternalLink className="size-4 me-1" />
                    <span>{t('oauthProvider.authenticate')}</span>
                </>
            )}
        </Button>
    );
}
