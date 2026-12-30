import type { ContentObject, JSONSchema } from '@vertesia/common';
import { Button, errorMessage, Modal, ModalBody, ModalFooter, ModalTitle, useTheme, useToast } from '@vertesia/ui/core';
import { Trans, useUITranslation } from '@vertesia/ui/i18n';
import { useNavigate } from '@vertesia/ui/router';
import { useUserSession } from '@vertesia/ui/session';
// Import Monaco Editor wrapper
import { type IEditorApi, MonacoEditor } from '@vertesia/ui/widgets';
import { useCallback, useEffect, useRef, useState } from 'react';

// Import SaveVersionConfirmModal
import { SaveVersionConfirmModal } from './SaveVersionConfirmModal';

export interface PropertiesEditorModalProps {
    isOpen: boolean;
    onClose: () => void;
    object: ContentObject;
    refetch?: () => Promise<unknown>;
}

export function PropertiesEditorModal({ isOpen, onClose, object, refetch }: PropertiesEditorModalProps) {
    const { client, store } = useUserSession();
    const toast = useToast();
    const { t, i18n } = useUITranslation();
    const { theme } = useTheme();
    const navigate = useNavigate();
    const [isLoading, setIsLoading] = useState(false);
    const [propertiesJson, setPropertiesJson] = useState('');
    const [showConfirmation, setShowConfirmation] = useState(false);
    const [parsedProperties, setParsedProperties] = useState<unknown>(null);
    const editorRef = useRef<IEditorApi | undefined>(undefined);
    const [jsonSchema, setJsonSchema] = useState<JSONSchema | null>(null);
    //TODO  state not used
    const [_newVersionId, setNewVersionId] = useState<string | null>(null);

    // Fetch JSON schema for the object type
    const fetchJsonSchema = useCallback(
        async (typeId: string) => {
            try {
                const typeDetails = await store.types.retrieve(typeId);
                if (typeDetails.object_schema) {
                    setJsonSchema(typeDetails.object_schema);
                }
            } catch (error) {
                console.error('Failed to fetch JSON schema:', error);
            }
        },
        [store.types],
    );

    // Initialize editor content when modal opens
    useEffect(() => {
        if (isOpen) {
            setPropertiesJson(JSON.stringify(object.properties || {}, null, 2));

            // Try to fetch JSON schema if object has a type
            if (object.type?.id) {
                void fetchJsonSchema(object.type.id);
            }
        }
    }, [isOpen, object, fetchJsonSchema]);

    // Configure Monaco editor with JSON schema validation
    const beforeMount = (monaco: typeof import('monaco-editor')) => {
        if (jsonSchema) {
            monaco.json.jsonDefaults.setDiagnosticsOptions({
                validate: true,
                schemas: [
                    {
                        uri: 'http://myserver/object-schema.json',
                        fileMatch: ['*'],
                        schema: jsonSchema,
                    },
                ],
            });
        }
    };

    // Validate JSON and open confirmation modal
    function handleSave() {
        if (!editorRef.current) return;

        const editorValue = editorRef.current.getValue();

        try {
            const properties = JSON.parse(editorValue);
            setParsedProperties(properties);
            setShowConfirmation(true);
        } catch {
            toast({
                status: 'error',
                title: t('store.invalidJson'),
                description: t('store.pleaseFixJsonSyntax'),
                duration: 5000,
            });
        }
    }

    // Handle editor changes
    const handleEditorChange = (value: string) => {
        setPropertiesJson(value);
    };

    // Save properties
    async function saveProperties(createVersion: boolean, versionLabel?: string) {
        try {
            setIsLoading(true);

            const properties = parsedProperties || JSON.parse(propertiesJson);

            if (createVersion) {
                // Create a new version with the updated properties
                const response = await client.objects.update(
                    object.id,
                    {
                        properties: properties,
                    },
                    {
                        createRevision: true,
                        revisionLabel: versionLabel,
                    },
                );

                // Store the new version ID for navigation
                if (response.id !== object.id) {
                    setNewVersionId(response.id);
                }

                toast({
                    status: 'success',
                    title: t('store.newVersionCreated'),
                    description: t('store.newVersionCreatedDesc'),
                    duration: 2000,
                });

                // Close modals
                setShowConfirmation(false);
                onClose();

                // Navigate to the new version
                if (response.id !== object.id) {
                    // Delay slightly to allow modal closing to complete
                    setTimeout(() => {
                        navigate(`/objects/${response.id}`);
                        toast({
                            status: 'info',
                            title: t('store.viewingNewVersion'),
                            description: versionLabel
                                ? t('store.viewingVersionLabel', { label: versionLabel })
                                : t('store.viewingNewVersionDefault'),
                            duration: 3000,
                        });
                    }, 100);
                }
            } else {
                // Update the object properties in place
                await store.objects.update(object.id, {
                    properties: properties,
                });

                toast({
                    status: 'success',
                    title: t('store.propertiesUpdated'),
                    description: t('store.propertiesUpdatedDesc'),
                    duration: 2000,
                });

                if (refetch) {
                    await refetch();
                }

                setShowConfirmation(false);
                onClose();
            }
        } catch (error: unknown) {
            toast({
                status: 'error',
                title: t('store.errorUpdatingProperties'),
                description: errorMessage(error, t('store.errorUpdatingPropertiesDefault')),
                duration: 5000,
            });
            setIsLoading(false);
        }
    }

    // Handle closing the confirmation modal without saving
    function handleCancelConfirmation() {
        setShowConfirmation(false);
    }

    return (
        <>
            <Modal
                isOpen={isOpen}
                onClose={onClose}
                className="sm:max-w-[90%] md:max-w-[80%] lg:max-w-[75%] xl:max-w-[70%]"
            >
                <ModalTitle>{t('store.editProperties')}</ModalTitle>
                <ModalBody>
                    <div className="mb-2 text-sm text-muted">
                        {object.type?.name ? (
                            <span>
                                <Trans
                                    i18n={i18n}
                                    t={t}
                                    i18nKey="store.editingPropertiesOfType"
                                    values={{ type: object.type.name }}
                                    components={{ strong: <strong /> }}
                                />
                            </span>
                        ) : (
                            <span>{t('store.editingGenericDocument')}</span>
                        )}
                        {jsonSchema !== null && (
                            <span className="ms-2 text-success">{t('store.jsonSchemaValidationEnabled')}</span>
                        )}
                    </div>
                    <div className="h-[75vh] border rounded-md overflow-hidden">
                        <MonacoEditor
                            value={propertiesJson}
                            language="json"
                            editorRef={editorRef}
                            onChange={(update) => handleEditorChange(update.state.doc.toString())}
                            beforeMount={beforeMount}
                            theme={theme === 'dark' ? 'vs-dark' : 'vs'}
                        />
                    </div>
                </ModalBody>
                <ModalFooter>
                    <Button variant="secondary" onClick={onClose}>
                        {t('modal.cancel')}
                    </Button>
                    <Button variant="primary" onClick={handleSave}>
                        {t('modal.saveChanges')}
                    </Button>
                </ModalFooter>
            </Modal>

            {/* Version Confirmation Modal */}
            <SaveVersionConfirmModal
                isOpen={showConfirmation}
                onClose={handleCancelConfirmation}
                onConfirm={saveProperties}
                isLoading={isLoading}
            />
        </>
    );
}
