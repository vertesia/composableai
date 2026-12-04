import { Button } from '@vertesia/ui/core';
import { useUITranslation } from '@vertesia/ui/i18n';
import { ListChecks, X } from 'lucide-react';
import { useDocumentSelection } from '../DocumentSelectionProvider';
import { isForeignObject, useObjectOrigins } from '../ObjectOriginContext';
import { useWatchDocumentSearchResult } from '../search/DocumentSearchContext';
import { ObjectsActionContextProvider } from './ObjectsActionContext';
import { useObjectsActionContext } from './ObjectsActionHooks';
import { getAvailableActions } from './SelectionActions';

/** An icon for each known action; an action without one shows its name alone. */
/** A button of the bar: light on the dark surface, a lighter shade on hover. */
const BAR_BUTTON =
    'h-8 gap-1.5 rounded-md px-2.5 text-sm font-normal text-tooltips hover:bg-tooltips-foreground/10 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-tooltips-foreground/60';

interface SelectionBarProps {
    allowMutations?: boolean;
    allowDelete?: boolean;
    /** Opt-in, as in `SelectionActions`: running a workflow is its own permission. */
    allowWorkflowRun?: boolean;
}

/**
 * The bar of a multiple selection: floating at the bottom of the list, centred on it, shown while objects
 * are selected. It holds how many are selected, "Select all", every action the user may run on them as a
 * visible button, and a button that clears the selection.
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
}: SelectionBarProps) {
    const { t } = useUITranslation();
    const selection = useDocumentSelection();
    const context = useObjectsActionContext();
    const origins = useObjectOrigins();
    // Objects of other projects cannot be selected: the actions work on this project's objects.
    const objects = useWatchDocumentSearchResult().objects.filter((object) => !isForeignObject(object, origins));
    const count = selection.size();
    const actions = getAvailableActions(context.actions, selection, {
        allowMutations,
        allowDelete,
        allowWorkflowRun,
    });
    const allSelected = objects.length > 0 && objects.every((object) => selection.isSelected(object.id));

    return (
        <div
            role="toolbar"
            aria-label={t('store.selectionActions')}
            data-slot="selection-bar"
            className="absolute inset-x-0 bottom-4 z-20 mx-auto flex w-fit max-w-[calc(100%-2rem)] items-center gap-1 overflow-x-auto rounded-lg bg-tooltips p-1.5 text-tooltips shadow-lg animate-in fade-in-0 slide-in-from-bottom-2"
        >
            <span className="flex shrink-0 items-center gap-1.5 px-2 text-sm" aria-live="polite">
                <span className="rounded-sm bg-tooltips-foreground/15 px-1.5 text-xs leading-5 tabular-nums">
                    {count}
                </span>
                {t('store.selectedLabel')}
            </span>
            {!allSelected && (
                <Button variant="unstyled" className={BAR_BUTTON} onClick={() => selection.addAll(objects)}>
                    <ListChecks />
                    {t('store.selectAllObjects')}
                </Button>
            )}
            {actions.length > 0 && (
                <span aria-hidden="true" className="mx-1 h-5 w-px shrink-0 bg-tooltips-foreground/25" />
            )}
            {actions.map((action) => {
                const Icon = action.icon;
                return (
                    <Button
                        key={action.id}
                        variant="unstyled"
                        className={`${BAR_BUTTON} shrink-0`}
                        onClick={() => void context.run(action.id)}
                    >
                        {Icon && <Icon />}
                        {action.name}
                    </Button>
                );
            })}
            <span aria-hidden="true" className="mx-1 h-5 w-px shrink-0 bg-tooltips-foreground/25" />
            <Button
                variant="unstyled"
                aria-label={t('store.clearObjectSelection')}
                className={`${BAR_BUTTON} aspect-square shrink-0 px-0`}
                onClick={() => selection.removeAll()}
            >
                <X />
            </Button>
        </div>
    );
}
