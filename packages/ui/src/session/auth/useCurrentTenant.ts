import { useUITranslation } from '@vertesia/ui/i18n';
import { useEffect, useMemo, useState } from 'react';
import { useUserSession } from '../UserSession';

interface TenantConfig {
    tenantKey: string;
    name: string;
    domain: string[];
    firebaseTenantId: string;
    provider?: string;
    logo?: string;
}

export function useCurrentTenant() {
    const { user } = useUserSession();
    const { t } = useUITranslation();
    const [tenant, setTenant] = useState<TenantConfig | null>(null);
    const [isLoading, setIsLoading] = useState(true);
    const [hasFailed, setHasFailed] = useState(false);

    useEffect(() => {
        const loadCurrentTenant = async () => {
            if (!user?.email) {
                setTenant(null);
                setIsLoading(false);
                return;
            }

            try {
                const response = await fetch('/api/resolve-tenant', {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                    },
                    body: JSON.stringify({
                        tenantEmail: user.email,
                    }),
                });

                if (response.ok) {
                    const tenantData = await response.json();
                    if (tenantData) {
                        // Convert the resolved tenant data to our TenantConfig format
                        setTenant({
                            tenantKey: tenantData.name || 'unknown',
                            name: tenantData.label || tenantData.name || '',
                            domain: tenantData.domain || [],
                            firebaseTenantId: tenantData.firebaseTenantId,
                            provider: tenantData.provider,
                            logo: tenantData.logo,
                        });
                    } else {
                        setTenant(null);
                    }
                } else {
                    setTenant(null);
                }
            } catch (error) {
                console.error('Error loading current tenant:', error);
                setHasFailed(true);
                setTenant(null);
            } finally {
                setIsLoading(false);
            }
        };

        void loadCurrentTenant();
    }, [user?.email]);

    const currentTenant = useMemo(() => tenant && { ...tenant, name: tenant.name || t('store.unknown') }, [tenant, t]);

    return {
        currentTenant,
        isLoading,
        error: hasFailed ? t('errors.failedToLoadTenantConfig') : null,
    };
}
