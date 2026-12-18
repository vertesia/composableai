import { Button, ButtonSizeProvider } from '@vertesia/ui/core';
import { useUITranslation } from '@vertesia/ui/i18n';
import { X } from 'lucide-react';
import type { ReactNode } from 'react';
import { usePanel } from './PanelContext.js';

interface PanelHeaderProps {
    /** What the panel shows, as a label (an icon and a kind: "Video", "Bird Photo"). Not a heading. */
    children: ReactNode;
    /** Icon buttons before the close button (open the full page…). */
    actions?: ReactNode;
}

/**
 * The top bar of a `PagePanel`: on the left what it shows, on the right its actions and the close button.
 * Stays in place while `PanelBody` scrolls. The panel's title is a `PanelTitle` in the body.
 *
 * Its buttons are ghost icon buttons of the library's medium size, made square by their own class.
 */
export function PanelHeader({ children, actions }: PanelHeaderProps) {
    const { t } = useUITranslation();
    const panel = usePanel();
    return (
        <header data-slot="panel-header" className="flex shrink-0 items-center gap-4 border-b px-4 py-3">
            <div className="flex min-w-0 flex-1 items-center gap-2 truncate text-sm font-medium">{children}</div>
            <div className="flex shrink-0 items-center gap-2">
                <ButtonSizeProvider size="md">
                    {actions}
                    {panel && (
                        <Button
                            variant="ghost"
                            title={t('layout.closePanel')}
                            className="aspect-square px-0"
                            onClick={panel.onClose}
                        >
                            <X />
                        </Button>
                    )}
                </ButtonSizeProvider>
            </div>
        </header>
    );
}
