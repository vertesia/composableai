import { cleanup, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
    EditableBoolean,
    EditableChoices,
    EditableTags,
    EditableValue,
    PageBody,
    PageBreadcrumbs,
    PageCanvas,
    PageHeader,
    PageLayout,
    PagePanel,
    PageTabs,
    PageTitle,
    PanelBody,
    PanelHeader,
    PanelSection,
    PanelTitle,
    PropertyItem,
    PropertyLinks,
    PropertyList,
} from '../layout/page/index.js';
import { axe } from './axe-helper.js';
import { renderWithProviders } from './test-utils.js';

vi.mock('@vertesia/ui/router', () => ({
    NavLink: ({ href, children }: { href: string; children: ReactNode }) => <a href={href}>{children}</a>,
    usePageTitle: vi.fn(),
    useNavigate: () => vi.fn(),
}));

afterEach(() => {
    cleanup();
});

const save = () => Promise.resolve();

/** The page layout family: the frame of a page, its header, its side panel and its property lists. */
describe('@vertesia/ui accessibility (axe): page layout', () => {
    it('a page with breadcrumbs, an editable title, a body and a panel has no violations', async () => {
        const { container } = renderWithProviders(
            <PageLayout>
                <PageHeader actions={<button type="button">Upload</button>}>
                    <PageBreadcrumbs
                        homeHref="/home"
                        items={[{ label: 'Objects', href: '/objects' }, { label: 'Penna' }]}
                    />
                    <PageTitle onRename={save}>Penna</PageTitle>
                </PageHeader>
                <PageBody>
                    <p>The list</p>
                </PageBody>
                <PagePanel onClose={() => undefined}>
                    <PanelHeader>
                        <PanelTitle onRename={save}>report.pdf</PanelTitle>
                    </PanelHeader>
                    <PanelBody>
                        <PanelSection title="Details" defaultOpen>
                            <p>Details</p>
                        </PanelSection>
                    </PanelBody>
                </PagePanel>
            </PageLayout>,
        );
        expect(await axe(container)).toHaveNoViolations();
        // Editable titles keep the title as the heading's name; "Rename" is the button's description.
        expect(screen.getByRole('heading', { level: 1, name: 'Penna' })).toBeTruthy();
        expect(screen.getByRole('heading', { level: 2, name: 'report.pdf' })).toBeTruthy();
        expect(screen.getByRole('button', { name: 'Penna', description: 'Rename' })).toBeTruthy();
        expect(screen.getByRole('button', { name: 'report.pdf', description: 'Rename' })).toBeTruthy();
    });

    it("the panel's resize handle is a focusable separator with its range", () => {
        renderWithProviders(
            <PagePanel onClose={() => undefined}>
                <PanelBody>
                    <p>Preview</p>
                </PanelBody>
            </PagePanel>,
        );
        const handle = screen.getByRole('separator', { name: 'Resize panel' });
        expect(handle.getAttribute('tabindex')).toBe('0');
        expect(handle.getAttribute('aria-valuemin')).toBe('400');
        expect(Number(handle.getAttribute('aria-valuemax'))).toBeGreaterThanOrEqual(400);
    });

    it('a property list with editable values has no violations', async () => {
        const { container } = renderWithProviders(
            <PropertyList columns>
                <PropertyItem label="Weight">
                    <EditableValue value="12" label="Weight" onSave={save}>
                        12 kg
                    </EditableValue>
                </PropertyItem>
                <PropertyItem label="Verified">
                    <EditableBoolean value={false} label="Verified" onSave={save} />
                </PropertyItem>
                <PropertyItem label="Keywords">
                    <EditableTags value={['bird']} label="Keywords" onSave={save} />
                </PropertyItem>
                <PropertyItem label="Collections" onEdit={() => {}}>
                    <PropertyLinks links={[{ value: 'c1', label: 'Birds', href: '/collections/c1' }]} />
                </PropertyItem>
                <PropertyItem label="Allowed types" last>
                    <EditableChoices
                        value={['t1']}
                        options={[
                            { value: 't1', label: 'Invoice' },
                            { value: 't2', label: 'Contract' },
                        ]}
                        label="Allowed types"
                        onSave={save}
                    />
                </PropertyItem>
            </PropertyList>,
        );
        expect(await axe(container)).toHaveNoViolations();
    });

    it('a page with a canvas (content with its own gutters) has no violations', async () => {
        const { container } = renderWithProviders(
            <PageLayout>
                <PageHeader>
                    <PageTitle>report.pdf</PageTitle>
                </PageHeader>
                <PageCanvas>
                    <div>
                        <p>Content</p>
                        <aside aria-label="Details">Details</aside>
                    </div>
                </PageCanvas>
            </PageLayout>,
        );
        expect(await axe(container)).toHaveNoViolations();
        expect(container.querySelector('[data-slot=page-body]')).not.toBeNull();
    });

    it('page tabs have no violations', async () => {
        const { container } = renderWithProviders(
            <PageTabs
                tabs={[
                    { name: 'objects', label: 'Objects', content: <p>Objects</p> },
                    { name: 'collections', label: 'Collections', content: <p>Collections</p> },
                ]}
            />,
        );
        expect(await axe(container)).toHaveNoViolations();
    });
});
