import type { CreateCollectionPayload } from '@vertesia/common';
import {
    Button,
    FormItem,
    Input,
    Modal,
    ModalBody,
    ModalFooter,
    ModalTitle,
    Switch,
    Textarea,
    useToast,
} from '@vertesia/ui/core';
import { useUITranslation } from '@vertesia/ui/i18n';
import { useNavigate } from '@vertesia/ui/router';
import { useUserSession } from '@vertesia/ui/session';
import { useState } from 'react';
import { SelectContentType } from '../types/SelectContentType';

interface CreateCollectionFormProps {
    onClose: () => void;
    redirect?: boolean;
    onAddToCollection?: (collectionId: string) => void;
}
/**
 * The form to create a collection, in a modal: name (required, focused), description, kind, allowed types (a static
 * collection) and type, spaced by the form; Cancel and Create in the footer, Enter creating too. A failure shows a
 * short sentence above the footer and the form stays open.
 */
export function CreateCollectionForm({ onClose, redirect = true, onAddToCollection }: CreateCollectionFormProps) {
    const navigate = useNavigate();
    const toast = useToast();
    const { t } = useUITranslation();
    const [isProcessing, setProcessing] = useState(false);
    const [failed, setFailed] = useState(false);
    const { client } = useUserSession();
    const [payload, setPayload] = useState<CreateCollectionPayload>({
        dynamic: false,
        name: '',
        description: '',
    });

    function setPayloadProp(name: string, value: unknown) {
        setPayload({
            ...payload,
            [name]: value,
        });
    }

    const canCreate = !!payload.name?.trim() && !isProcessing;

    const onCreate = () => {
        if (!canCreate) return;
        const created: CreateCollectionPayload = {
            ...payload,
            name: payload.name.trim(),
            description: payload.description?.trim(),
            dynamic: payload.dynamic ?? false,
        };
        setProcessing(true);
        setFailed(false);
        client.store.collections
            .create(created)
            .then((r) => {
                onClose();
                toast({
                    title: t('store.collectionCreated'),
                    description: r.name,
                    status: 'success',
                    duration: 3000,
                });
                if (redirect) navigate(`/collections/${r.id}`);
                if (onAddToCollection) {
                    onAddToCollection(r.id);
                }
            })
            .catch((err: unknown) => {
                console.error('Creating the collection failed', err);
                setFailed(true);
            })
            .finally(() => setProcessing(false));
    };

    return (
        <>
            <ModalBody>
                <form
                    id={FORM_ID}
                    className="flex flex-col gap-4"
                    onSubmit={(e) => {
                        e.preventDefault();
                        onCreate();
                    }}
                >
                    <FormItem label={t('type.name')} required>
                        <Input
                            type="text"
                            autoFocus
                            value={payload.name || ''}
                            onChange={(value) => setPayloadProp('name', value)}
                        />
                    </FormItem>
                    <FormItem label={t('type.description')}>
                        <Textarea
                            value={payload.description || ''}
                            onChange={(ev) => setPayloadProp('description', ev.target.value)}
                        />
                    </FormItem>
                    <FormItem
                        label={t('store.dynamicCollection')}
                        direction="row"
                        description={t('store.dynamicCollectionDescription')}
                    >
                        <Switch
                            value={payload.dynamic || false}
                            onChange={(value) => setPayloadProp('dynamic', value)}
                        />
                    </FormItem>
                    {!payload.dynamic && (
                        <FormItem
                            label={t('store.allowedContentTypes')}
                            description={t('store.allowedContentTypesOptionalDescription')}
                        >
                            <SelectContentType
                                defaultValue={payload.allowed_types || null}
                                onChange={(v) => {
                                    if (Array.isArray(v)) {
                                        setPayloadProp(
                                            'allowed_types',
                                            v.map((type) => type.id),
                                        );
                                    } else {
                                        setPayloadProp('allowed_types', v ? [v.id] : []);
                                    }
                                }}
                                isClearable
                                multiple
                            />
                        </FormItem>
                    )}
                    <FormItem label={t('store.contentType')} description={t('store.typeDescription')}>
                        <SelectContentType
                            defaultValue={payload.type || null}
                            onChange={(v) => {
                                if (Array.isArray(v)) {
                                    setPayloadProp('type', v.length > 0 ? v[0].id : null);
                                } else {
                                    setPayloadProp('type', v?.id || null);
                                }
                            }}
                            isClearable
                        />
                    </FormItem>
                    {failed && (
                        <p role="alert" className="text-sm text-destructive">
                            {t('store.failedToCreateCollection')}
                        </p>
                    )}
                </form>
            </ModalBody>
            <ModalFooter>
                <Button variant="outline" onClick={onClose} disabled={isProcessing}>
                    {t('modal.cancel')}
                </Button>
                <Button type="submit" form={FORM_ID} isDisabled={!canCreate} isLoading={isProcessing}>
                    {t('store.createCollection')}
                </Button>
            </ModalFooter>
        </>
    );
}

/** Ties the footer's submit button to the form, which it sits outside of. */
const FORM_ID = 'create-collection-form';

interface CreateCollectionModalProps {
    isOpen: boolean;
    onClose: () => void;
    /**
     * The collection was created from somewhere that goes on with it (adding objects to it): it is given here, and the
     * page stays. Without it, the new collection's page opens.
     */
    onCreated?: (collectionId: string) => void;
}
export function CreateCollectionModal({ isOpen, onClose, onCreated }: CreateCollectionModalProps) {
    const { t } = useUITranslation();
    return (
        <Modal onClose={onClose} isOpen={isOpen}>
            <ModalTitle>{t('store.createACollection')}</ModalTitle>
            <CreateCollectionForm onClose={onClose} redirect={!onCreated} onAddToCollection={onCreated} />
        </Modal>
    );
}
