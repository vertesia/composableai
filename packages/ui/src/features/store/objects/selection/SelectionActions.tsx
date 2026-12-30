import type { ContentObjectTypeCatalogEntry } from '@vertesia/common';
import {
    Button,
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuSeparator,
    DropdownMenuTrigger,
    Tooltip,
    TooltipContent,
    TooltipProvider,
    TooltipTrigger,
} from '@vertesia/ui/core';
import { useUITranslation } from '@vertesia/ui/i18n';
import { Ellipsis, Upload, X } from 'lucide-react';
import { type ComponentPropsWithoutRef, forwardRef, useRef, useState } from 'react';
import { type DocumentSelection, useDocumentSelection } from '../DocumentSelectionProvider.js';
import { type DocumentSearch, useDocumentSearch } from '../search/DocumentSearchContext.js';
import { DocumentUploadModal } from '../upload/DocumentUploadModal.js';
import { ExportPropertiesAction } from './actions/ExportPropertiesAction';
import { ObjectsActionContextProvider } from './ObjectsActionContext';
import { useObjectsActionContext } from './ObjectsActionHooks';
import type { ObjectsActionSpec } from './ObjectsActionSpec';

interface SelectionActionsProps {
    type?: ContentObjectTypeCatalogEntry;
    allowMutations?: boolean;
    allowDelete?: boolean;
    /**
     * Opt-in: shows the "Start Workflow" entry in the actions menu. Defaults to `false` so it never
     * leaks to read-only surfaces — callers must pass a permission-gated value (e.g.
     * `canRunWorkflow(perms)`). Running a workflow is its own permission, so this is deliberately
     * separate from `allowMutations`.
     */
    allowWorkflowRun?: boolean;
    /**
     * Entries the page adds at the top of the menu, for this selection (e.g. "Replace file" in an object
     * preview): `DropdownMenuItem`s. They show even when the library has no action to offer.
     */
    menuItems?: React.ReactNode;
    /** Ids of actions the page offers another way, left out of the menu (e.g. `addToCollection` on an object page). */
    exclude?: string[];
}
export function SelectionActions({
    type,
    allowMutations = true,
    allowDelete = true,
    allowWorkflowRun = false,
    menuItems,
    exclude,
}: SelectionActionsProps) {
    const { t } = useUITranslation();
    const selection = useDocumentSelection();
    const size = selection.size();

    const hasSelection = selection?.hasSelection();
    const hasSingleSelection = selection?.isSingleSelection();

    const onClearSelection = () => {
        selection?.removeAll();
    };

    return (
        <ObjectsActionContextProvider type={type}>
            <div className="flex items-center gap-x-2">
                {hasSelection && !hasSingleSelection && (
                    <div className="flex items-center gap-x-1 shrink-0">
                        <div className="text-sm nowrap">{t('store.documentsSelected', { count: size })}</div>
                        <Button title={t('store.actions.clearSelection')} variant={'ghost'} onClick={onClearSelection}>
                            <X className="size-4" />
                        </Button>
                    </div>
                )}
                <SelectionActionsMenu
                    selection={selection}
                    allowMutations={allowMutations}
                    allowDelete={allowDelete}
                    allowWorkflowRun={allowWorkflowRun}
                    menuItems={menuItems}
                    exclude={exclude}
                >
                    {(actions) => (actions.length > 0 || menuItems ? <MoreActionsButton /> : null)}
                </SelectionActionsMenu>
            </div>
        </ObjectsActionContextProvider>
    );
}

export function UploadObjectsButton({
    collectionId,
    allowFolders = true,
}: {
    collectionId?: string;
    allowFolders?: boolean;
}) {
    const { t } = useUITranslation();
    const [files, setFiles] = useState<File[]>([]);
    const [isOpen, setIsOpen] = useState(false);
    // The list the files go to, when the button sits within one (the Objects and collection pages).
    const search = useDocumentSearch() as DocumentSearch | undefined;

    const onClose = () => {
        setIsOpen(false);
        setFiles([]);
        // Show what was uploaded, as a drop on the list does: now, then once the index has caught up. The modal can
        // be closed from its X as well as its Close button, so on every close: a search is cheap.
        if (search) {
            const refresh = () =>
                void search.search().catch((error: unknown) => {
                    console.error('Failed to refresh the list after an upload:', error);
                });
            refresh();
            setTimeout(refresh, 1000);
        }
    };

    return (
        <>
            <Button onClick={() => setIsOpen(true)}>
                <Upload />
                {t('upload.uploadFiles')}
            </Button>
            <DocumentUploadModal
                collectionId={collectionId ?? ''}
                isOpen={isOpen}
                onClose={onClose}
                files={files}
                onUploadComplete={(result) => {
                    if (result?.success) {
                        setFiles([]);
                    }
                }}
                allowFolders={allowFolders}
            ></DocumentUploadModal>
        </>
    );
}

interface SelectionActionsMenuProps {
    children: (actions: ObjectsActionSpec[]) => React.ReactNode;
    selection: DocumentSelection;
    menuItems?: React.ReactNode;
    exclude?: string[];
}
function SelectionActionsMenu({
    selection,
    children,
    allowMutations = true,
    allowDelete = true,
    allowWorkflowRun = false,
    menuItems,
    exclude,
}: SelectionActionsMenuProps &
    Required<Pick<SelectionActionsProps, 'allowMutations' | 'allowDelete' | 'allowWorkflowRun'>>) {
    // Renders again on a change of language: the actions' names follow it.
    useUITranslation();
    const context = useObjectsActionContext();
    // A list an action opens goes under the menu's trigger (its item is gone once the menu closes).
    const triggerRef = useRef<HTMLButtonElement>(null);
    const executeAction = (action: ObjectsActionSpec) => {
        void context.run(action.id, { anchor: triggerRef.current ?? undefined });
    };
    const actions = getAvailableActions(context.actions, selection, {
        allowMutations,
        allowDelete,
        allowWorkflowRun,
    }).filter((action) => !exclude?.includes(action.id));
    const trigger = children(actions);

    if (!trigger) {
        return null;
    }

    // Destructive actions (delete…) come last, after a separator.
    const regular = actions.filter((action) => !action.destructive);
    const destructive = actions.filter((action) => action.destructive);
    const renderItem = (action: ObjectsActionSpec) => (
        <DropdownMenuItem
            key={action.id}
            variant={action.destructive ? 'destructive' : 'default'}
            onSelect={() => executeAction(action)}
            className="px-3 py-2"
        >
            {/* Every item has the same room for an icon, so the names line up. */}
            {action.icon ? <action.icon aria-hidden="true" /> : <span className="size-4 shrink-0" aria-hidden="true" />}
            {action.name}
        </DropdownMenuItem>
    );

    // A menu opened on click (or Enter, Space, Arrow down): arrow keys move between items, Escape
    // closes it and gives the focus back to the button. Hovering does nothing, so there is no gap
    // between the button and the menu for the pointer to fall into.
    return (
        <DropdownMenu>
            <DropdownMenuTrigger asChild ref={triggerRef}>
                {trigger}
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" sideOffset={8} className="min-w-56 p-1">
                {menuItems}
                {regular.map(renderItem)}
                {(menuItems || regular.length > 0) && destructive.length > 0 && <DropdownMenuSeparator />}
                {destructive.map(renderItem)}
            </DropdownMenuContent>
        </DropdownMenu>
    );
}

export function getAvailableActions(
    actions: ObjectsActionSpec[],
    selection: DocumentSelection,
    permissions: Required<Pick<SelectionActionsProps, 'allowMutations' | 'allowDelete' | 'allowWorkflowRun'>>,
): ObjectsActionSpec[] {
    if (!selection?.hasSelection()) {
        return [ExportPropertiesAction];
    }

    return actions.filter((action: ObjectsActionSpec) => {
        if (action.hideInList) {
            return false;
        }
        if (action.id === 'delete' || action.id === 'deleteFromCollections') {
            return permissions.allowDelete;
        }
        if (action.id === 'runIntake') {
            return permissions.allowWorkflowRun;
        }
        if (action.id === 'changeType' || action.id === 'addToCollection' || action.id === 'removeFromCollection') {
            return permissions.allowMutations;
        }
        return true;
    });
}

/**
 * The "More actions" button, with its name in a tooltip on hover only: the focus comes back to the button when
 * its menu closes, and the tooltip must not pop up then (as on the toolbar's filters). A `title` would not do: it
 * wraps the button in a tooltip that keeps the menu trigger from reaching it.
 */
const MoreActionsButton = forwardRef<HTMLButtonElement, ComponentPropsWithoutRef<'button'>>(
    ({ onPointerEnter, onPointerLeave, onPointerDown, ...props }, ref) => {
        const { t } = useUITranslation();
        const [hovered, setHovered] = useState(false);
        return (
            <TooltipProvider delayDuration={300}>
                <Tooltip open={hovered}>
                    <TooltipTrigger asChild>
                        <Button
                            ref={ref}
                            variant="outline"
                            aria-label={t('view.actions')}
                            className="aspect-square px-0"
                            {...props}
                            onPointerEnter={(event) => {
                                onPointerEnter?.(event);
                                setHovered(true);
                            }}
                            onPointerLeave={(event) => {
                                onPointerLeave?.(event);
                                setHovered(false);
                            }}
                            onPointerDown={(event) => {
                                onPointerDown?.(event);
                                // The menu opens: the tooltip would cover it.
                                setHovered(false);
                            }}
                        >
                            <Ellipsis />
                        </Button>
                    </TooltipTrigger>
                    <TooltipContent side="top">{t('view.actions')}</TooltipContent>
                </Tooltip>
            </TooltipProvider>
        );
    },
);
MoreActionsButton.displayName = 'MoreActionsButton';
