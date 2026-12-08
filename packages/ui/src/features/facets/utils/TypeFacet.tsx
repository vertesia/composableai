import type { FacetBucket } from '@vertesia/common';
import { SelectBox } from '@vertesia/ui/core';
import { useEffect, useState } from 'react';
import { useTypeRegistry } from '../../store/types/TypeRegistryProvider.js';
import type { SearchInterface } from './SearchInterface';
import { unknownTypeLabel, warnUnknownTypeOnce } from './unknownType';

interface TypeFacetBucket {
    name: string;
    _id: string;
    count: number;
    /** The registry does not know this type: `name` is a placeholder. */
    unknown?: boolean;
}

export function facetOptionLabel(bucket: TypeFacetBucket) {
    return `${bucket.name} (${bucket.count})`;
}

function typeOptionLabel(bucket: TypeFacetBucket) {
    return bucket.unknown ? <span title={bucket._id}>{facetOptionLabel(bucket)}</span> : facetOptionLabel(bucket);
}

interface TypeFacetProps {
    search: SearchInterface;
    buckets: FacetBucket[];
    placeholder?: string;
    className?: string;
}
export function TypeFacet({ search, buckets, placeholder = 'Filter by Type', className }: TypeFacetProps) {
    const [options, setOptions] = useState<TypeFacetBucket[]>([]);
    const { registry: typeRegistry } = useTypeRegistry();
    const filterValue = search.getFilterValue('type') as string;
    const onChange = (option: FacetBucket | undefined) => {
        search.setFilterValue('type', option?._id);
    };

    useEffect(() => {
        if (typeRegistry) {
            const options = buckets.map((bucket) => {
                let name: string | undefined;
                let unknown = false;
                if (bucket._id == null) {
                    bucket._id = 'Document';
                    name = 'Document';
                } else {
                    name = typeRegistry.getTypeName(bucket._id);
                    if (!name) {
                        warnUnknownTypeOnce(bucket._id);
                        name = unknownTypeLabel(bucket._id);
                        unknown = true;
                    }
                }
                return {
                    ...bucket,
                    name,
                    unknown,
                };
            });
            options.sort((a, b) => a.name.localeCompare(b.name));
            setOptions(options);
        }
    }, [buckets, typeRegistry]);

    const value = options?.find((option) => option._id === filterValue);

    return (
        <SelectBox
            filterBy="name"
            className={className}
            isClearable
            optionLabel={typeOptionLabel}
            options={options}
            value={value}
            onChange={onChange}
            by="_id"
            placeholder={placeholder}
        />
    );
}
