import { i18nInstance, NAMESPACE } from '@vertesia/ui/i18n';

export enum TypeNames {
    string = 'string',
    number = 'number',
    integer = 'integer',
    boolean = 'boolean',
    object = 'object',
    any = 'any',
    text = 'text', // a string with an additional editor: textarea property
    media = 'media', // a media file ref
    document = 'document', // a document ref
}

export interface TypeSignature {
    name: TypeNames;
    isObject: boolean;
    isNullable: boolean;
    isArray: boolean;
}

export function parseTypeSignature(text: string): TypeSignature {
    text = text.trim();
    let isArray = false,
        isNullable = false;
    if (text.endsWith('?')) {
        isNullable = true;
        text = text.substring(0, text.length - 1).trim();
    }
    if (text.endsWith('[]')) {
        isArray = true;
        text = text.substring(0, text.length - 2).trim();
    }
    const name = TypeNames[text as TypeNames];
    if (!name) {
        throw new Error(i18nInstance.getFixedT(null, NAMESPACE)('widgets.schema.unknownType', { type: text }));
    }
    return { name, isArray, isNullable, isObject: name === TypeNames.object };
}
