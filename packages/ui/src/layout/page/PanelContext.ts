import { createContext, useContext } from 'react';

interface PanelContextValue {
    onClose: () => void;
}

/** Shared by `PagePanel` with its parts, so `PanelHeader` gets the close action without a prop. */
export const PanelContext = createContext<PanelContextValue | undefined>(undefined);

export function usePanel(): PanelContextValue | undefined {
    return useContext(PanelContext);
}
