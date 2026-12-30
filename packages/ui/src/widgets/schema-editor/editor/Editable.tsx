import { Button, Styles, useClickOutside, useFlag } from '@vertesia/ui/core';
import { useUITranslation } from '@vertesia/ui/i18n';
import clsx from 'clsx';

import { SquarePen, Trash2 } from 'lucide-react';
import { type ChangeEvent, type ComponentType, type KeyboardEvent, useEffect, useRef, useState } from 'react';

const VIEW_BOX = 'block text-sm sm:leading-6 rounded-md border-0 py-1.5 px-4';
const VIEW_BOX_HOVER = `${VIEW_BOX} hover:shadow-xs hover:ring-1 hover:ring-inset hover:ring-ring`;
const EDIT_BOX = `${VIEW_BOX} shadow-xs ring-1 ring-inset ring-ring`;

export interface DataViewerProps<T> {
    value: T | undefined;
    placeholder?: string;
}

export interface DataEditorProps<T> {
    value: T | undefined;
    onChange: (value: T, autoSave?: boolean) => void;
    onSave?: () => void;
    onCancel?: () => void;
}

interface EditableProps<T> {
    value: T;
    viewer: ComponentType<DataViewerProps<T>>;
    editor: ComponentType<DataEditorProps<T>>;
    isEditing?: boolean;
    placeholder?: string;
    onChange: (value: T) => boolean;
    onDelete?: () => void;
    outlineOnHover?: boolean;
    editOnClick?: boolean;
    skipClickOutside?: (e: MouseEvent) => boolean;
    readonly?: boolean;
    /**
     * An optional validation function that returns an error message if the value is invalid.
     *
     * @returns An error message or undefined if the value is valid.
     */
    onValidate?: (value: T) => string | undefined;
}
export function Editable<T>({
    value,
    onChange,
    onDelete,
    outlineOnHover = false,
    editOnClick = true,
    placeholder,
    viewer,
    editor,
    skipClickOutside,
    isEditing = false,
    readonly = false,
    onValidate,
}: EditableProps<T>) {
    const { on, off, isOn } = useFlag(isEditing);
    const [invalid, setInvalid] = useState<{ value: T }>();
    // Not kept in the state: the message follows the language.
    const validationError = invalid && onValidate?.(invalid.value);

    const _onChange = (value: T) => {
        if (onValidate) {
            if (onValidate(value)) {
                setInvalid({ value });
                return; // don't save
            } else {
                setInvalid(undefined);
            }
        }

        if (onChange(value)) {
            off();
        }
    };

    const _skipClickOutside = (e: MouseEvent) => {
        if (skipClickOutside) {
            return skipClickOutside(e);
        }
        return false;
    };

    return (
        <div className="">
            {isOn && !readonly ? (
                <DataEdit
                    value={value}
                    onSave={_onChange}
                    onCancel={off}
                    editor={editor}
                    skipClickOutside={_skipClickOutside}
                />
            ) : (
                <EditableDataView
                    value={value}
                    onEdit={on}
                    viewer={viewer}
                    placeholder={placeholder}
                    outlineOnHover={outlineOnHover}
                    editOnClick={editOnClick}
                    onDelete={onDelete}
                    readonly={readonly}
                />
            )}
            {validationError && <div className="text-destructive text-sm">{validationError}</div>}
        </div>
    );
}

interface EditableDataViewProps<T> {
    value: T;
    viewer: ComponentType<DataViewerProps<T>>;
    onEdit: () => void;
    outlineOnHover?: boolean;
    editOnClick?: boolean;
    placeholder?: string;
    onDelete?: () => void;
    readonly?: boolean;
}
function EditableDataView<T>({
    viewer: Viewer,
    value,
    onEdit,
    editOnClick,
    outlineOnHover,
    placeholder,
    onDelete,
    readonly: isReadonly,
}: EditableDataViewProps<T>) {
    const { t } = useUITranslation();
    const onClick = () => {
        if (editOnClick) onEdit();
    };

    const onKeyUp = (e: KeyboardEvent<HTMLDivElement>) => {
        // Only the row's own Enter: an Enter on its delete button must not also open the editor.
        if (e.key === 'Enter' && e.target === e.currentTarget) {
            onEdit();
        }
    };

    // Shown on hover and while the row or a button in it has keyboard focus (`invisible` cannot take focus).
    const btnStyle = 'invisible group-hover:visible group-focus-within:visible';

    return (
        // biome-ignore lint/a11y/noStaticElementInteractions: container is interactive only when editOnClick is true; role/keyboard provided conditionally and onClick is a no-op otherwise.
        <div
            role={editOnClick ? 'button' : undefined}
            tabIndex={0}
            onKeyUp={onKeyUp}
            onClick={onClick}
            className={clsx('flex justify-start items-center group', outlineOnHover ? VIEW_BOX_HOVER : VIEW_BOX, {
                'cursor-pointer': editOnClick,
            })}
        >
            <Viewer value={value} placeholder={placeholder} />
            <div className="ms-auto flex gap-2">
                {!isReadonly && onDelete && (
                    <Button
                        variant="ghost"
                        size="sm"
                        className={btnStyle}
                        aria-label={t('widgets.schema.delete')}
                        onClick={onDelete}
                    >
                        <Trash2 className="size-4" />
                    </Button>
                )}
                {!isReadonly ? (
                    <Button
                        variant="ghost"
                        size="sm"
                        className={btnStyle}
                        aria-label={t('widgets.schema.edit')}
                        onClick={onEdit}
                    >
                        <SquarePen className="size-4" />
                    </Button>
                ) : null}
            </div>
        </div>
    );
}

interface DataEditProps<T> {
    value: T;
    editor: ComponentType<DataEditorProps<T>>;
    onSave: (value: T) => void;
    onCancel: () => void;
    skipClickOutside?: (e: MouseEvent) => boolean;
}
function DataEdit<T>({ editor: Editor, value, onSave, onCancel, skipClickOutside }: DataEditProps<T>) {
    const [actualValue, setActualValue] = useState(value);
    const latestValue = useRef(value);
    const [debounceTimer, setDebounceTimer] = useState<NodeJS.Timeout | null>(null);

    const handleSave = () => {
        onSave(latestValue.current);
    };

    const ref = useClickOutside<HTMLDivElement>(handleSave, skipClickOutside);

    const _onChange = (value: T, autoSave = false) => {
        setActualValue(value);
        latestValue.current = value;
        if (autoSave) {
            if (debounceTimer) {
                clearTimeout(debounceTimer);
            }
            setDebounceTimer(
                setTimeout(() => {
                    onSave(value);
                }, 500),
            );
        }
    };

    return (
        <div ref={ref}>
            <div className={EDIT_BOX}>
                {/* biome-ignore lint/a11y/noStaticElementInteractions: stop-propagation wrapper to keep clicks inside the editor from triggering outer handlers; not a user-facing interaction. */}
                {/* biome-ignore lint/a11y/useKeyWithClickEvents: same — wrapper exists only to stop event propagation, not as an interactive element. */}
                <div className="w-full" onClick={(e) => e.stopPropagation()}>
                    <Editor value={actualValue} onChange={_onChange} onSave={handleSave} onCancel={onCancel} />
                </div>
            </div>
        </div>
    );
}

export function TextDataViewer({ value, placeholder }: DataViewerProps<string>) {
    const { t } = useUITranslation();
    if (!value) {
        return <span className="text-muted">{placeholder || t('widgets.schema.missingValue')}</span>;
    } else {
        return <span>{value == null ? '' : value.toString()}</span>;
    }
}

export function TextDataEditor({ value, onChange, onCancel, onSave }: DataEditorProps<string>) {
    const ref = useRef<HTMLInputElement>(null);

    useEffect(() => {
        ref.current?.focus();
    }, []);

    const onKeyUp = (e: KeyboardEvent<HTMLInputElement>) => {
        switch (e.key) {
            case 'Enter':
                onSave?.();
                break;
            case 'Escape':
                onCancel?.();
                break;
        }
    };

    const _onChange = (e: ChangeEvent<HTMLInputElement>) => {
        onChange(e.target.value);
    };

    return (
        <input
            data-handles-escape
            onKeyUp={onKeyUp}
            ref={ref}
            value={value}
            onChange={_onChange}
            className={Styles.INPUT_UNSTYLED}
            style={{ fontSize: 'inherit' }}
        />
    );
}

interface EditableTextProps extends Omit<EditableProps<string>, 'viewer' | 'editor'> {
    viewer?: ComponentType<DataViewerProps<string>>;
    editor?: ComponentType<DataEditorProps<string>>;
}
export function EditableText(props: EditableTextProps) {
    if (!props.viewer) {
        props.viewer = TextDataViewer;
    }

    if (!props.editor) {
        props.editor = TextDataEditor;
    }

    return <Editable {...(props as EditableProps<string>)} />;
}
