import type { ReactNode } from 'react';
import dayjs from '../../utils/dayjs.js';
import { VTooltip } from '../shadcn/tooltip';
import { DataTableCell } from './DataTableCell';

interface DataTableDateCellProps {
    /** The moment; an empty cell when absent. */
    date?: string | number | Date;
    /** How it reads in the cell; by default relative to now ("3 hours ago"). */
    text?: string;
    /**
     * Who made the change, after the date: a small avatar (`UserInfo` with `size="sm"`), its name on hover. A
     * column of changes takes the `change` width.
     */
    author?: ReactNode;
    /** Controls after the date (a quick filter). */
    children?: ReactNode;
}

/**
 * A cell of a `DataTable` holding a date: relative to now by default, the full date and time on hover, then the
 * avatar of who made the change when known, as on the object's page. A date is a secondary fact of a row: one size
 * down, on the row's first line.
 */
export function DataTableDateCell({ date, text, author, children }: DataTableDateCellProps) {
    if (date === undefined && !author) return <DataTableCell>{children}</DataTableCell>;
    const moment = date === undefined ? undefined : dayjs(date);
    return (
        <DataTableCell>
            <div className="flex items-center gap-2 text-xs leading-5">
                {moment && (
                    <VTooltip description={moment.format('LLL')}>
                        <span className="truncate">{text ?? moment.fromNow()}</span>
                    </VTooltip>
                )}
                {/* As on the object's page: "3 hours ago · (avatar)". */}
                {moment && author && (
                    <span className="text-muted" aria-hidden="true">
                        ·
                    </span>
                )}
                {/* The negative margins keep the avatar within the line, aligned with the other cells' first line. */}
                {author && <span className="-my-0.5 flex shrink-0">{author}</span>}
                {children}
            </div>
        </DataTableCell>
    );
}
