interface ObjectLoadingCardsProps {
    /** How many placeholder cards. */
    cards: number;
}

/**
 * Placeholder cards while a grid of objects loads, shaped like an `ObjectCard`: the cover, then the id, title and
 * type lines. Same frame and spacing as the real cards, so nothing moves when they arrive.
 */
export function ObjectLoadingCards({ cards }: ObjectLoadingCardsProps) {
    return Array.from({ length: cards }, (_, index) => (
        // Placeholder cards have no identity but their position.
        <div key={index} aria-hidden="true" className="flex flex-col gap-2 rounded-lg border border-border p-2">
            <div className="aspect-video w-full animate-pulse rounded-md bg-muted" />
            <div className="flex flex-col gap-1.5 px-1 pb-1">
                <div className="h-3 w-2/3 animate-pulse rounded-xs bg-muted" />
                <div className="h-4 w-full animate-pulse rounded-xs bg-muted" />
                <div className="h-3 w-1/2 animate-pulse rounded-xs bg-muted" />
            </div>
        </div>
    ));
}
