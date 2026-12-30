import type { FacetBucket } from '@vertesia/common';
import type { FilterGroup } from '@vertesia/ui/core';
import { facetOptionLabel } from './utils';

interface StringFacetProps {
    buckets: FacetBucket[];
    name: string;
    placeholder?: string;
    type?: 'select';
    multiple?: boolean;
    /** Names a value for the reader, in the language of the interface. */
    valueText?: (value: string) => string;
}

export function createStringFilterGroup({
    buckets,
    name,
    placeholder,
    type = 'select',
    multiple = false,
    valueText = (value) => value,
}: StringFacetProps): FilterGroup {
    const options = buckets.map((bucket) => ({
        label: facetOptionLabel({ ...bucket, _id: valueText(bucket._id) }),
        value: bucket._id,
    }));

    const filterGroup: FilterGroup = {
        name: name,
        options: options,
        type: type,
        multiple: multiple,
        placeholder: `${placeholder ?? `${name.charAt(0).toUpperCase() + name.slice(1)}`}`,
        ...{ allowCreate: false },
    };

    return filterGroup;
}

export function VStringFacet({
    buckets,
    name,
    placeholder,
    type,
    multiple,
    valueText,
}: StringFacetProps & { className?: string }) {
    return createStringFilterGroup({ buckets, name, placeholder, type, multiple, valueText });
}
