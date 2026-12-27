import type { SearchMatchLocation } from '@vertesia/common';
import { Badge, VTooltip } from '@vertesia/ui/core';
import { Clock, FileText, Hash, Table2 } from 'lucide-react';

function formatSeconds(totalSec: number): string {
    const clamped = Math.max(0, Math.floor(totalSec));
    const hrs = Math.floor(clamped / 3600);
    const mins = Math.floor((clamped % 3600) / 60);
    const secs = clamped % 60;
    const pad = (n: number) => String(n).padStart(2, '0');
    return hrs > 0 ? `${hrs}:${pad(mins)}:${pad(secs)}` : `${pad(mins)}:${pad(secs)}`;
}

export function formatShortMatchLocation(loc: SearchMatchLocation): string {
    switch (loc.type) {
        case 'page':
            return `p. ${loc.number}`;
        case 'section':
            return `§${loc.number}`;
        case 'sheet':
            return loc.label ? loc.label : `Sheet ${loc.number}`;
        case 'timecode':
            if (loc.start_sec !== undefined && loc.end_sec !== undefined) {
                return `${formatSeconds(loc.start_sec)}–${formatSeconds(loc.end_sec)}`;
            }
            return loc.label ?? `#${loc.number}`;
    }
}

export function formatMatchLocationTooltip(loc: SearchMatchLocation): string {
    switch (loc.type) {
        case 'page':
            return loc.label ? `Page ${loc.number} — ${loc.label}` : `Page ${loc.number}`;
        case 'section': {
            const lines =
                loc.line_start !== undefined && loc.line_end !== undefined
                    ? ` (lines ${loc.line_start}–${loc.line_end})`
                    : '';
            return loc.label ? `Section ${loc.number} — ${loc.label}${lines}` : `Section ${loc.number}${lines}`;
        }
        case 'sheet':
            return loc.label ? `Sheet ${loc.number}: ${loc.label}` : `Sheet ${loc.number}`;
        case 'timecode': {
            const range =
                loc.start_sec !== undefined && loc.end_sec !== undefined
                    ? `${formatSeconds(loc.start_sec)}–${formatSeconds(loc.end_sec)}`
                    : (loc.label ?? `#${loc.number}`);
            return `Timecode ${range}`;
        }
    }
}

function LocationIcon({ type }: { type: SearchMatchLocation['type'] }) {
    switch (type) {
        case 'page':
            return <FileText className="size-3 shrink-0 opacity-75" />;
        case 'section':
            return <Hash className="size-3 shrink-0 opacity-75" />;
        case 'sheet':
            return <Table2 className="size-3 shrink-0 opacity-75" />;
        case 'timecode':
            return <Clock className="size-3 shrink-0 opacity-75" />;
    }
}

interface MatchedLocationsBadgesProps {
    locations?: readonly SearchMatchLocation[];
    maxVisible?: number;
    className?: string;
    /** When provided, badges become interactive jump buttons that open or focus the matched location. */
    onSelectLocation?: (location: SearchMatchLocation) => void;
}

/**
 * Compact, bookmark-only badges showing where a semantic sequence search matched inside a document
 * (pages, sections, worksheet tabs, or audio/video timecodes). Never renders text snippets.
 */
export function MatchedLocationsBadges({
    locations,
    maxVisible = 3,
    className,
    onSelectLocation,
}: MatchedLocationsBadgesProps) {
    if (!locations || locations.length === 0) return null;

    const visible = locations.slice(0, maxVisible);
    const overflow = locations.slice(maxVisible);

    return (
        <div className={`flex flex-wrap items-center gap-1 ${className ?? ''}`}>
            {visible.map((loc) => {
                const label = formatShortMatchLocation(loc);
                const tooltip = formatMatchLocationTooltip(loc);
                return (
                    <VTooltip
                        key={`${loc.type}:${loc.number}`}
                        description={tooltip}
                        size="xs"
                        asChild={!!onSelectLocation}
                    >
                        {onSelectLocation ? (
                            <button
                                type="button"
                                onClick={(e) => {
                                    e.stopPropagation();
                                    onSelectLocation(loc);
                                }}
                                aria-label={tooltip}
                                className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-border bg-muted/60 px-1.5 py-0 text-[11px] font-normal text-foreground max-w-[140px] transition-colors hover:bg-muted hover:border-primary/50"
                            >
                                <LocationIcon type={loc.type} />
                                <span className="truncate">{label}</span>
                            </button>
                        ) : (
                            <Badge
                                variant="default"
                                className="inline-flex items-center gap-1 px-1.5 py-0 text-[11px] font-normal max-w-[140px]"
                            >
                                <LocationIcon type={loc.type} />
                                <span className="truncate">{label}</span>
                            </Badge>
                        )}
                    </VTooltip>
                );
            })}
            {overflow.length > 0 && (
                <VTooltip description={overflow.map((loc) => formatMatchLocationTooltip(loc)).join(' · ')} size="xs">
                    <Badge variant="default" className="px-1.5 py-0 text-[11px] font-normal">
                        +{overflow.length}
                    </Badge>
                </VTooltip>
            )}
        </div>
    );
}
