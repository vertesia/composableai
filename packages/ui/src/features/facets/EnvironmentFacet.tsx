import type { FacetBucket, FacetNameBucket } from '@vertesia/common';
import { SelectBox } from '@vertesia/ui/core';
import { useUITranslation } from '@vertesia/ui/i18n';
import { useUserSession } from '@vertesia/ui/session';
import { useEffect, useState } from 'react';
import type { SearchInterface } from './utils/SearchInterface';
import { facetOptionNameLabel } from './utils/utils';

interface EnvironmentOption extends FacetNameBucket {
    deleted?: boolean;
}

interface EnvironmentFacetProps {
    search: SearchInterface;
    buckets: FacetBucket[];
    placeholder?: string;
    className?: string;
}
export function EnvironmentFacet({ search, buckets, placeholder, className }: EnvironmentFacetProps) {
    const { t } = useUITranslation();
    const { client } = useUserSession();

    const [environments, setEnvironments] = useState<EnvironmentOption[]>([]);

    const filterValue = search.getFilterValue('environment') as string;
    const onChange = (option: FacetBucket | undefined) => {
        search.setFilterValue('environment', option?._id);
    };

    useEffect(() => {
        if (client) {
            const options = buckets.map(async (bucket) => {
                let name: string | undefined;
                let deleted = false;
                await client.environments
                    .retrieve(bucket._id)
                    .then((environment) => {
                        name = environment.name;
                    })
                    .catch(() => {
                        deleted = true;
                    });
                if (!name) {
                    name = bucket._id;
                }
                return {
                    ...bucket,
                    name,
                    deleted,
                };
            });
            void Promise.all(options).then((resolvedOptions) => {
                resolvedOptions.sort((a, b) => a.name.localeCompare(b.name));
                setEnvironments(resolvedOptions);
            });
        }
    }, [buckets, client]);

    const options = environments.map((environment) =>
        environment.deleted
            ? { ...environment, name: t('facets.deletedEnvironment', { id: environment._id }) }
            : environment,
    );
    const value = options.find((option) => option._id === filterValue);

    return (
        <SelectBox
            filterBy="name"
            className={className}
            isClearable
            optionLabel={facetOptionNameLabel}
            options={options}
            value={value}
            onChange={onChange}
            by="_id"
            placeholder={placeholder ?? t('facets.allEnvironments')}
        />
    );
}
