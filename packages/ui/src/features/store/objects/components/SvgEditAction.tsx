import { type ContentObject, Permission } from '@vertesia/common';
import { errorMessage, useToast } from '@vertesia/ui/core';
import { useUITranslation } from '@vertesia/ui/i18n';
import { useNavigate } from '@vertesia/ui/router';
import { useUserSession } from '@vertesia/ui/session';
import { SquarePen } from 'lucide-react';
import { type ComponentType, useEffect, useRef, useState } from 'react';
import { SecureButton } from '../../../permissions/SecureButton.js';
import { SaveVersionConfirmModal } from './SaveVersionConfirmModal.js';

export const SVG_CONTENT_TYPE = 'image/svg+xml';

export interface SvgEditorProps {
    /** The SVG document as stored, unsanitized: the editor decides what it keeps. */
    xml: string;
    /** The document's name, e.g. for a downloaded copy. */
    name: string;
    /** Save the edited document to the object. The editor stays open until the save succeeds. */
    onSave: (xml: string) => void;
    onClose: () => void;
}

/** An SVG editor supplied by the host application, so that this package does not carry its engine. */
export type SvgEditorComponent = ComponentType<SvgEditorProps>;

interface SvgEditActionProps {
    object: ContentObject;
    Editor: SvgEditorComponent;
    /** Called when editing starts and ends, so the page can hold back a reload that would lose the edit. */
    onEditingChange: (editing: boolean) => void;
    /** Called after the object was updated in place. */
    onSaved: () => void;
}

/** Opens the host's SVG editor on an SVG object, and saves the result as a new version or in place. */
export function SvgEditAction({ object, Editor, onEditingChange, onSaved }: SvgEditActionProps) {
    const { t } = useUITranslation();
    const { store, client } = useUserSession();
    const toast = useToast();
    const navigate = useNavigate();
    // The document being edited, and the edited copy waiting for the user to choose how to save it.
    const [xml, setXml] = useState<string>();
    const [edited, setEdited] = useState<string>();
    const [isLoading, setIsLoading] = useState(false);
    const [isSaving, setIsSaving] = useState(false);
    const mounted = useRef(true);
    useEffect(() => {
        mounted.current = true;
        return () => {
            mounted.current = false;
        };
    }, []);

    useEffect(() => {
        onEditingChange(xml !== undefined);
    }, [xml, onEditingChange]);
    // Leaving with the editor open must not keep the page holding back its reloads.
    useEffect(() => () => onEditingChange(false), [onEditingChange]);

    const open = async () => {
        const source = object.content?.source;
        if (!source || isLoading) return;
        setIsLoading(true);
        try {
            const text = await new Response(await client.files.downloadFile(source)).text();
            if (mounted.current) setXml(text);
        } catch (error: unknown) {
            console.error('Failed to load the SVG for editing', error);
            if (mounted.current) {
                toast({ status: 'error', title: t('store.failedToLoadDocument'), duration: 5000 });
            }
        } finally {
            if (mounted.current) setIsLoading(false);
        }
    };

    const save = async (createVersion: boolean, versionLabel?: string) => {
        if (edited === undefined) return;
        const fileName = object.content?.name || `${object.name || 'image'}.svg`;
        setIsSaving(true);
        try {
            const response = await store.objects.update(
                object.id,
                { content: new File([edited], fileName, { type: SVG_CONTENT_TYPE }) },
                { createRevision: createVersion, revisionLabel: versionLabel, ifMatch: object.content?.etag },
            );
            toast({ status: 'success', title: t('store.svgSaved'), duration: 2000 });
            setEdited(undefined);
            setXml(undefined);
            if (createVersion && response.id !== object.id) {
                navigate(`/objects/${response.id}`);
            } else {
                onSaved();
            }
        } catch (error: unknown) {
            const status = typeof error === 'object' && error !== null && 'status' in error ? error.status : undefined;
            toast({
                status: 'error',
                title: t('store.errorSavingSvg'),
                description: status === 412 ? t('store.textConflict') : errorMessage(error),
                duration: 5000,
            });
        } finally {
            if (mounted.current) setIsSaving(false);
        }
    };

    return (
        <>
            <SecureButton
                permission={Permission.content_write}
                variant="ghost"
                size="sm"
                onClick={() => void open()}
                isLoading={isLoading}
                title={t('store.editSvg')}
                aria-label={t('store.editSvg')}
                className="h-8 w-8 p-0"
            >
                <SquarePen className="size-4" />
            </SecureButton>
            {xml !== undefined && (
                <Editor
                    xml={xml}
                    name={object.name || 'image'}
                    onSave={setEdited}
                    onClose={() => {
                        setEdited(undefined);
                        setXml(undefined);
                    }}
                />
            )}
            <SaveVersionConfirmModal
                isOpen={edited !== undefined}
                onClose={() => setEdited(undefined)}
                onConfirm={save}
                isLoading={isSaving}
                replacesContent
            />
        </>
    );
}
