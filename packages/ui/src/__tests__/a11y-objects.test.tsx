import { fireEvent, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { SegmentedControl, SegmentedOption } from '../core/components/SegmentedControl.js';
import { FilterProvider } from '../core/components/shadcn/filters/filterBar.js';
import { FilterTextButton } from '../core/components/shadcn/filters/filterTextButton.js';
import { FilterTrigger } from '../core/components/shadcn/filters/filterTrigger.js';
import { Pill } from '../core/components/shadcn/pill.js';
import { ObjectStatusBadge } from '../features/store/objects/components/ObjectStatusBadge.js';
import { CopyableId } from '../layout/list/CopyableId.js';
import { axe } from './axe-helper.js';
import { renderWithProviders } from './test-utils.js';

/** The parts of the Content Objects redesign: lists, preview and object page. */
describe('@vertesia/ui accessibility (axe): objects', () => {
    it('Pill, in both sizes, has no violations and keeps its sizes apart', async () => {
        const { container } = renderWithProviders(
            <div>
                <Pill>bird</Pill>
                <Pill size="md" variant="success">
                    Completed
                </Pill>
            </div>,
        );
        expect(await axe(container)).toHaveNoViolations();
        expect(screen.getByText('bird').getAttribute('data-size')).toBe('sm');
        expect(screen.getByText('Completed').getAttribute('data-size')).toBe('md');
    });

    it('ObjectStatusBadge shows the translated status, and an unknown one as is', async () => {
        const { container } = renderWithProviders(
            <div>
                <ObjectStatusBadge status="completed" />
                <ObjectStatusBadge status="newer-status" />
            </div>,
        );
        expect(await axe(container)).toHaveNoViolations();
        expect(screen.getByText('Completed')).toBeTruthy();
        expect(screen.getByText('newer-status')).toBeTruthy();
    });

    it('SegmentedControl is a named radio group whose options say which one is chosen', async () => {
        const onJson = vi.fn();
        const { container } = renderWithProviders(
            <SegmentedControl label="Format" size="sm">
                <SegmentedOption checked title="Show the preview" onClick={() => undefined}>
                    Preview
                </SegmentedOption>
                <SegmentedOption checked={false} title="Show the JSON" onClick={onJson}>
                    JSON
                </SegmentedOption>
            </SegmentedControl>,
        );
        expect(await axe(container)).toHaveNoViolations();
        expect(screen.getByRole('radiogroup', { name: 'Format' }).getAttribute('data-size')).toBe('sm');
        expect(screen.getByRole('radio', { name: 'Show the preview' }).getAttribute('aria-checked')).toBe('true');
        fireEvent.click(screen.getByRole('radio', { name: 'Show the JSON' }));
        expect(onJson).toHaveBeenCalledTimes(1);
    });

    it('CopyableId names its copy button with the id', async () => {
        const { container } = renderWithProviders(<CopyableId id="6af775ba7851fad18bb60975" />);
        expect(await axe(container)).toHaveNoViolations();
        expect(screen.getByRole('button', { name: /6af775ba7851fad18bb60975/ })).toBeTruthy();
    });

    it('FilterTrigger says what is selected in its name', async () => {
        const { container } = renderWithProviders(<FilterTrigger selection="completed">Status</FilterTrigger>);
        expect(await axe(container)).toHaveNoViolations();
        expect(screen.getByRole('button', { name: 'Status: completed' })).toBeTruthy();
    });

    it('FilterTextButton opens a named field', async () => {
        const { baseElement } = renderWithProviders(
            <FilterProvider
                filters={[]}
                setFilters={vi.fn()}
                filterGroups={[{ name: 'name', placeholder: 'Name', type: 'text', options: [] }]}
                inModal
            >
                <FilterTextButton name="name" />
            </FilterProvider>,
        );
        fireEvent.click(screen.getByRole('button', { name: 'Name' }));
        expect(screen.getByRole('textbox', { name: 'Name' })).toBeTruthy();
        expect(await axe(baseElement)).toHaveNoViolations();
    });
});
