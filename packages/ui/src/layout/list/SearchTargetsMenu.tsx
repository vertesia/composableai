import {
    Button,
    DropdownMenu,
    DropdownMenuCheckboxItem,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuLabel,
    DropdownMenuRadioGroup,
    DropdownMenuRadioItem,
    DropdownMenuSeparator,
    DropdownMenuTrigger,
} from '@vertesia/ui/core';
import { useUITranslation } from '@vertesia/ui/i18n';
import { Settings } from 'lucide-react';
import type { ReactNode } from 'react';
import type { SearchTarget } from './searchTargets.js';
import type { SearchTargetsState } from './useSearchTargets.js';

interface SearchTargetsMenuProps {
    /** From `useSearchTargets`. */
    search: SearchTargetsState;
    /** More settings of the search, under the targets (a page's own: how many results, their diversity). */
    children?: ReactNode;
    /** Those settings differ from their defaults: the gear shows it, and Reset puts them back too. */
    customized?: boolean;
    /** Puts those settings back, with the targets. */
    onReset?: () => void;
}

/**
 * The settings of a list's search field, on a gear inside it (`ListSearchField`'s `settings`): what the text typed
 * is searched in. Checkboxes when the targets can be searched together, radio buttons when one at a time. A change
 * applies at once; the gear shows a dot while the settings differ from the defaults. With one target, the field's
 * placeholder names it and the menu holds only the page's own settings (`children`); without those, no menu.
 */
export function SearchTargetsMenu({ search, children, customized = false, onReset }: SearchTargetsMenuProps) {
    const { t } = useUITranslation();
    const { targets, multiple, selected, defaults, toggle, reset } = search;
    const targetsChanged = selected.length !== defaults.length || selected.some((value) => !defaults.includes(value));
    const changed = targetsChanged || customized;
    const choice = targets.length > 1;
    if (!choice && !children) return null;

    return (
        <DropdownMenu>
            <DropdownMenuTrigger asChild>
                {/* aria-label, not title: a title wraps the button in a tooltip, which keeps the menu from opening. */}
                <Button
                    variant="ghost"
                    aria-label={t('layout.searchSettings')}
                    className="absolute inset-e-1 top-1/2 size-7 -translate-y-1/2 p-0"
                >
                    <Settings />
                    {changed && (
                        <>
                            <span
                                aria-hidden="true"
                                className="absolute inset-e-1 top-1 size-1.5 rounded-full bg-primary"
                            />
                            <span className="sr-only">{t('store.searchSettingsCustomized')}</span>
                        </>
                    )}
                </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" sideOffset={8} className="w-80 p-1">
                {choice && <DropdownMenuLabel className="px-3 pt-2">{t('layout.searchByHeading')}</DropdownMenuLabel>}
                {!choice ? null : multiple ? (
                    targets.map((target) => {
                        const checked = selected.includes(target.value);
                        return (
                            <DropdownMenuCheckboxItem
                                key={target.value}
                                checked={checked}
                                // At least one target stays on.
                                disabled={checked && selected.length === 1}
                                onCheckedChange={(value) => toggle(target.value, value === true)}
                                // Keep the menu open to change several settings.
                                onSelect={(event) => event.preventDefault()}
                                className="items-start px-3 py-2"
                            >
                                <TargetText target={target} />
                            </DropdownMenuCheckboxItem>
                        );
                    })
                ) : (
                    <DropdownMenuRadioGroup value={selected[0]} onValueChange={(value) => toggle(value, true)}>
                        {targets.map((target) => (
                            <DropdownMenuRadioItem
                                key={target.value}
                                value={target.value}
                                onSelect={(event) => event.preventDefault()}
                                className="items-start px-3 py-2"
                            >
                                <TargetText target={target} />
                            </DropdownMenuRadioItem>
                        ))}
                    </DropdownMenuRadioGroup>
                )}
                {children && (
                    <>
                        {choice && <DropdownMenuSeparator />}
                        {children}
                    </>
                )}
                {changed && (
                    <>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem
                            onSelect={() => {
                                reset();
                                onReset?.();
                            }}
                            className="px-3 py-2 text-info"
                        >
                            {t('store.searchResetDefaults')}
                        </DropdownMenuItem>
                    </>
                )}
            </DropdownMenuContent>
        </DropdownMenu>
    );
}

function TargetText({ target }: { target: SearchTarget }) {
    return (
        <span className="flex flex-col">
            <span>{target.label}</span>
            {target.hint && <span className="text-xs leading-4 text-muted">{target.hint}</span>}
        </span>
    );
}
