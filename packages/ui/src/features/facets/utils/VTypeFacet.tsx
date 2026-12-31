import type { FacetBucket } from '@vertesia/common';
import type { FilterGroup } from '@vertesia/ui/core';
import { i18nInstance, NAMESPACE } from '@vertesia/ui/i18n';
import type { TypeRegistry } from '../../store/types/TypeRegistry.js';
import { unknownTypeLabel, warnUnknownTypeOnce } from './unknownType';

interface VTypeFacetProps {
    buckets: FacetBucket[];
    typeRegistry?: TypeRegistry;
    type?: 'select';
    multiple?: boolean;
}

let warnedNoRegistry = false;

export function VTypeFacet({ buckets, typeRegistry, type = 'select', multiple = false }: VTypeFacetProps) {
    const t = i18nInstance.getFixedT(null, NAMESPACE);
    // Create a map for quick lookups of type names and counts
    const typeDataMap = new Map();
    if (!typeRegistry && !warnedNoRegistry) {
        warnedNoRegistry = true;
        console.warn('Type names cannot be resolved');
    }
    buckets.forEach((bucket) => {
        let name: string | undefined;
        let typeId = bucket._id;
        let unknown = false;

        if (bucket._id == null) {
            typeId = 'Document';
            name = t('agent.document');
        } else {
            name = typeRegistry?.getTypeName(bucket._id);
            if (!name) {
                // Without a registry nothing resolves yet; only a registry that lacks the id is worth a warning.
                if (typeRegistry) warnUnknownTypeOnce(bucket._id);
                name = unknownTypeLabel(bucket._id);
                unknown = true;
            }
        }

        typeDataMap.set(typeId, {
            name,
            count: bucket.count,
            unknown,
        });
    });

    const options = buckets.map((bucket) => {
        const actualId = bucket._id;
        const displayKey = actualId || 'Document';
        const typeData = typeDataMap.get(displayKey);

        return {
            value: actualId,
            label: typeData ? `${typeData.name} (${typeData.count})` : `${t('store.unknown')} (${bucket.count})`,
        };
    });

    const customFilterGroups: FilterGroup = {
        name: 'types',
        placeholder: t('type.type'),
        type: type,
        multiple: multiple,
        options: options,
        labelRenderer: (typeId: string) => {
            const typeData = typeDataMap.get(typeId);
            if (!typeData) {
                console.warn(`Type data not found for ${typeId}`);
                return typeId;
            }

            return (
                // The rest of the line next to the menu's checkbox: the name is cut, the count always shows. The
                // full name on hover, or the id of a type that is not known.
                <div className="flex min-w-0 flex-1 items-center">
                    <span className="truncate text-sm" title={typeData.unknown ? typeId : typeData.name}>
                        {typeData.name}
                    </span>
                    <span className="ms-2 shrink-0 text-xs" data-facet-count="">
                        ({typeData.count})
                    </span>
                </div>
            );
        },
        filterBy: (optionValue: string, searchText: string) => {
            const typeData = typeDataMap.get(optionValue);
            if (!typeData) {
                console.warn(`Type name not found for ${optionValue}`);
                return false;
            }
            const search = searchText.toLowerCase();
            // An unknown type is also found by its id, which its tooltip shows.
            return (
                typeData.name.toLowerCase().includes(search) ||
                (typeData.unknown && optionValue.toLowerCase().includes(search))
            );
        },
    };

    return customFilterGroups;
}
