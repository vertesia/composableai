import { useUITranslation } from '@vertesia/ui/i18n';
import { ListSelectionAction, ListSelectionBar } from '@vertesia/ui/layout';
import { ListChecks } from 'lucide-react';
import type { ReactNode } from 'react';
import { useDocumentSelection } from '../DocumentSelectionProvider';
import { useShownObjects } from '../ObjectCompanionContext';
import { isForeignObject, useObjectOrigins } from '../ObjectOriginContext';
import { useWatchDocumentSearchResult } from '../search/DocumentSearchContext';
import { ObjectsActionContextProvider } from './ObjectsActionContext';
import { useObjectsActionContext } from './ObjectsActionHooks';
import { getAvailableActions } from './SelectionActions';

interface SelectionBarProps {
    allowMutations?: boolean;
    allowDelete?: boolean;
    /** Opt-in, as in `SelectionActions`: running a workflow is its own permission. */
    allowWorkflowRun?: boolean;
    /** What else the page lets the user do with the selection, as `ListSelectionAction`s; before the other actions. */
    children?: ReactNode;
}

/**
 * The bar of a multiple selection of objects (`ListSelectionBar`), shown while objects are selected: how many,
 * "Select all", every action the user may run on them as a visible button, and a button that clears the
 * selection.
 *
 * Placed by `DocumentSearchResults` (its `selectionBar` slot). Its actions are the ones of the selection
 * menu (`SelectionActions`), with the same permission rules, and open the same dialogs.
 */
export function SelectionBar(props: SelectionBarProps) {
    const selection = useDocumentSelection();
    if (!selection?.hasSelection() || selection.isSingleSelection()) return null;
    return (
        <ObjectsActionContextProvider>
            <SelectionBarContent {...props} />
        </ObjectsActionContextProvider>
    );
}

function SelectionBarContent({
    allowMutations = true,
    allowDelete = true,
    allowWorkflowRun = false,
    children,
}: SelectionBarProps) {
    const { t } = useUITranslation();
    const selection = useDocumentSelection();
    const context = useObjectsActionContext();
    const origins = useObjectOrigins();
    const shown = useShownObjects(useWatchDocumentSearchResult().objects);
    // Objects of other projects cannot be selected: the actions work on this project's objects.
    const objects = shown.filter((object) => !isForeignObject(object, origins));
    const actions = getAvailableActions(context.actions, selection, {
        allowMutations,
        allowDelete,
        allowWorkflowRun,
    });
    const allSelected = objects.length > 0 && objects.every((object) => selection.isSelected(object.id));

    return (
        <ListSelectionBar
            label={t('store.selectionActions')}
            count={selection.size()}
            selectAll={
                !allSelected && (
                    <ListSelectionAction onClick={() => selection.addAll(objects)}>
                        <ListChecks />
                        {t('store.selectAllObjects')}
                    </ListSelectionAction>
                )
            }
            onClear={() => selection.removeAll()}
            clearLabel={t('store.clearObjectSelection')}
        >
            {children}
            {actions.map((action) => {
                const Icon = action.icon;
                return (
                    <ListSelectionAction
                        key={action.id}
                        destructive={action.destructive}
                        onClick={(event) => void context.run(action.id, { anchor: event.currentTarget })}
                    >
                        {Icon && <Icon />}
                        {action.name}
                    </ListSelectionAction>
                );
            })}
        </ListSelectionBar>
    );
}
