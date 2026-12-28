import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import {
    DataTable,
    DataTableBody,
    DataTableCell,
    DataTableHead,
    DataTableHeader,
    DataTableMessageRow,
    DataTableRow,
    DataTableSelectCell,
    DataTableSelectHead,
    DataTableSortableHead,
} from './index';

describe('DataTable', () => {
    it('renders column headers for screen readers and cells in rows', () => {
        render(
            <DataTable>
                <DataTableHeader>
                    <DataTableRow>
                        <DataTableHead>Name</DataTableHead>
                    </DataTableRow>
                </DataTableHeader>
                <DataTableBody>
                    <DataTableRow selected>
                        <DataTableCell>parus-major.jpg</DataTableCell>
                    </DataTableRow>
                </DataTableBody>
            </DataTable>,
        );
        expect(screen.getByRole('columnheader', { name: 'Name' }).getAttribute('scope')).toBe('col');
        expect(screen.getByRole('cell', { name: 'parus-major.jpg' })).toBeTruthy();
        expect(screen.getAllByRole('row')[1].getAttribute('data-state')).toBe('selected');
    });

    it('scrolls sideways in its own frame, not the box around it', () => {
        const { container } = render(
            <DataTable>
                <DataTableBody>
                    <DataTableRow>
                        <DataTableCell>parus-major.jpg</DataTableCell>
                    </DataTableRow>
                </DataTableBody>
            </DataTable>,
        );
        const frame = container.firstElementChild;
        expect(frame?.getAttribute('data-slot')).toBe('data-table-frame');
        expect(frame?.className).toContain('overflow-x-auto');
        expect(frame?.firstElementChild?.getAttribute('data-slot')).toBe('data-table');
    });

    it('keeps the main column readable: the minimum width grows with the columns of set widths', () => {
        // jsdom lays nothing out: each set-width header is given its width by hand.
        const offsetWidth = vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function (
            this: HTMLElement,
        ) {
            return this.tagName === 'TH' && this.dataset.fill === undefined ? 300 : 0;
        });
        try {
            const { container } = render(
                <DataTable>
                    <DataTableHeader>
                        <DataTableRow>
                            <DataTableHead fill>Workflow</DataTableHead>
                            <DataTableHead width="status">Outcome</DataTableHead>
                            <DataTableHead>Type</DataTableHead>
                            <DataTableHead width="date">Started</DataTableHead>
                        </DataTableRow>
                    </DataTableHeader>
                </DataTable>,
            );
            const table = container.querySelector<HTMLElement>('[data-slot=data-table]');
            expect(table?.style.minWidth).toBe('max(54rem, 900px + 16rem)');
        } finally {
            offsetWidth.mockRestore();
        }
    });

    it.each([
        ['at its full share, sets no minimum of its own', 400, ''],
        ['squeezed below its share, grows the minimum width', 100, 'max(54rem, 600px + 16rem)'],
    ])('a main column of at most 40%%: %s', (_, mainWidth, minWidth) => {
        // jsdom lays nothing out: the table and its headers are given their widths by hand.
        const offsetWidth = vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function (
            this: HTMLElement,
        ) {
            if (this.tagName === 'TABLE') return 1000;
            return this.dataset.fill === undefined ? 300 : mainWidth;
        });
        try {
            const { container } = render(
                <DataTable>
                    <DataTableHeader>
                        <DataTableRow>
                            <DataTableHead fill percent={40}>
                                Name
                            </DataTableHead>
                            <DataTableHead>Model</DataTableHead>
                            <DataTableHead width="date">Updated</DataTableHead>
                        </DataTableRow>
                    </DataTableHeader>
                </DataTable>,
            );
            expect(screen.getByRole('columnheader', { name: 'Name' }).style.width).toBe('40%');
            expect(container.querySelector<HTMLElement>('[data-slot=data-table]')?.style.minWidth).toBe(minWidth);
        } finally {
            offsetWidth.mockRestore();
        }
    });

    it('passes the shift key of a click on a row box, without clicking the row', () => {
        const onRowClick = vi.fn();
        const onChange = vi.fn((event: React.ChangeEvent<HTMLInputElement>) => {
            expect((event.nativeEvent as MouseEvent).shiftKey).toBe(true);
        });
        render(
            <DataTable>
                <DataTableBody>
                    <DataTableRow onClick={onRowClick}>
                        <DataTableSelectCell label="Select parus-major.jpg" checked={false} onChange={onChange} />
                        <DataTableCell>parus-major.jpg</DataTableCell>
                    </DataTableRow>
                </DataTableBody>
            </DataTable>,
        );
        fireEvent.click(screen.getByRole('checkbox', { name: 'Select parus-major.jpg' }), { shiftKey: true });
        expect(onChange).toHaveBeenCalledTimes(1);
        expect(onRowClick).not.toHaveBeenCalled();
    });

    it('shows a partial selection on the select-all box, and spans messages over every column', () => {
        render(
            <DataTable>
                <DataTableHeader>
                    <DataTableRow>
                        <DataTableSelectHead label="Select all" checked={false} indeterminate onChange={vi.fn()} />
                        <DataTableHead>Name</DataTableHead>
                    </DataTableRow>
                </DataTableHeader>
                <DataTableBody>
                    <DataTableMessageRow columns={2}>No objects</DataTableMessageRow>
                </DataTableBody>
            </DataTable>,
        );
        expect((screen.getByRole('checkbox', { name: 'Select all' }) as HTMLInputElement).indeterminate).toBe(true);
        const cell = screen.getByRole('cell', { name: 'No objects' });
        expect(cell.getAttribute('colspan')).toBe('2');
        // The frame stops scrolling sideways while the table only shows a message (its class matches this slot).
        expect(cell.querySelector('[data-slot=data-table-message]')).not.toBeNull();
        expect(cell.closest('[data-slot=data-table-frame]')?.className).toContain('data-table-message');
    });

    it('sorts from a column header and announces the order, unless sorting is off', () => {
        const onSort = vi.fn();
        const { rerender } = render(
            <table>
                <thead>
                    <tr>
                        <DataTableSortableHead direction="descending" onSort={onSort}>
                            Updated
                        </DataTableSortableHead>
                    </tr>
                </thead>
            </table>,
        );
        expect(screen.getByRole('columnheader').getAttribute('aria-sort')).toBe('descending');
        fireEvent.click(screen.getByRole('button', { name: 'Updated' }));
        expect(onSort).toHaveBeenCalledTimes(1);

        rerender(
            <table>
                <thead>
                    <tr>
                        <DataTableSortableHead direction="none" onSort={onSort} disabledReason="Sorted by relevance">
                            Updated
                        </DataTableSortableHead>
                    </tr>
                </thead>
            </table>,
        );
        expect((screen.getByRole('button', { name: 'Updated' }) as HTMLButtonElement).disabled).toBe(true);
    });
});
