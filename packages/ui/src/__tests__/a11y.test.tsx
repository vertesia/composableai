import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { FormItem } from '../core/components/FormItem.js';
import { Button, CopyButton } from '../core/components/shadcn/button.js';
import { Checkbox } from '../core/components/shadcn/checkbox.js';
import { Input } from '../core/components/shadcn/input.js';
import { Label } from '../core/components/shadcn/label.js';
import { Modal, ModalBody, ModalTitle } from '../core/components/shadcn/modal/dialog.js';
import { RadioGroup } from '../core/components/shadcn/radioGroup.js';
import { SelectBox } from '../core/components/shadcn/selectBox.js';
import { Switch } from '../core/components/shadcn/switch.js';
import { SortableTableHeaderCell, Table, TableHeaderCell, TBody, THead } from '../core/components/table/index.js';
import { axe } from './axe-helper.js';
import { renderWithProviders } from './test-utils.js';

describe('@vertesia/ui accessibility (axe)', () => {
    it('Button (text + icon-only with aria-label) has no violations', async () => {
        const { container } = renderWithProviders(
            <div>
                <Button onClick={() => undefined}>Save</Button>
                <Button onClick={() => undefined} variant="ghost" aria-label="Close dialog">
                    <span aria-hidden="true">×</span>
                </Button>
            </div>,
        );
        expect(await axe(container)).toHaveNoViolations();
    });

    it('Button resolves custom color overrides without conflicting variant colors', () => {
        const { container } = renderWithProviders(
            <div>
                <Button>Save</Button>
                <Button className="bg-info text-info">Custom action</Button>
                <Button variant="outline">Cancel</Button>
            </div>,
        );
        const [primary, custom, outline] = container.querySelectorAll('button');
        // The primary variant is the solid brand pair: `bg-primary` is the dark blue surface and
        // `text-primary` resolves `--primary-foreground` (white) on top of it. Both halves use the
        // bare token name -- `text-primary-foreground` is the pre-rename spelling and must not return.
        expect(primary.classList.contains('bg-primary')).toBe(true);
        expect(primary.classList.contains('text-primary')).toBe(true);
        expect(primary.classList.contains('text-primary-foreground')).toBe(false);
        // A className color override replaces the variant's pair outright, leaving no primary remnant.
        expect(custom.classList.contains('bg-info')).toBe(true);
        expect(custom.classList.contains('text-info')).toBe(true);
        expect(custom.classList.contains('bg-primary')).toBe(false);
        expect(custom.classList.contains('text-primary')).toBe(false);
        // The outline variant sets a surface but no semantic ink, so it inherits the page foreground.
        expect(outline.classList.contains('bg-background')).toBe(true);
        expect(outline.classList.contains('text-primary')).toBe(false);
    });

    it('Button defaults to type="button" but does not inject type when asChild', async () => {
        const { container } = renderWithProviders(
            <div>
                <Button onClick={() => undefined}>Default</Button>
                <Button asChild>
                    <a href="#somewhere">Slotted link</a>
                </Button>
            </div>,
        );
        const buttons = container.querySelectorAll('button');
        expect(buttons.length).toBe(1);
        expect(buttons[0].getAttribute('type')).toBe('button');
        const anchor = container.querySelector('a');
        expect(anchor?.hasAttribute('type')).toBe(false);
    });

    it('Button.alt is forwarded to aria-label during deprecation window', async () => {
        const { container } = renderWithProviders(
            <Button onClick={() => undefined} alt="Save changes">
                <span aria-hidden="true">✓</span>
            </Button>,
        );
        const button = container.querySelector('button');
        expect(button?.getAttribute('aria-label')).toBe('Save changes');
        expect(await axe(container)).toHaveNoViolations();
    });

    it('Button.title is forwarded to aria-label so icon-only buttons are labelled', async () => {
        const { container } = renderWithProviders(
            <Button onClick={() => undefined} title="Refresh">
                <span aria-hidden="true">↻</span>
            </Button>,
        );
        const button = container.querySelector('button');
        expect(button?.getAttribute('aria-label')).toBe('Refresh');
        // The native title attribute is intentionally not forwarded — it would stack a second
        // browser tooltip on top of the VTooltip that `title` already renders.
        expect(button?.hasAttribute('title')).toBe(false);
        expect(await axe(container)).toHaveNoViolations();
    });

    it('Button.title does NOT override the name of a button that shows text', async () => {
        // WCAG 2.5.3 Label in Name: the accessible name must contain the visible label, so a
        // tooltip must never replace it. Regression test for the Playwright failure where
        // getByRole('button', { name: 'Installed' }) stopped matching.
        const { container } = renderWithProviders(
            <Button onClick={() => undefined} title="Show only installed apps">
                Installed
            </Button>,
        );
        const button = container.querySelector('button');
        expect(button?.hasAttribute('aria-label')).toBe(false);
        expect(button?.textContent).toBe('Installed');
        expect(await axe(container)).toHaveNoViolations();
    });

    it('Button.title does not override a nested text label either', async () => {
        const { container } = renderWithProviders(
            <Button onClick={() => undefined} title="Open the definition editor">
                <span aria-hidden="true">📄</span>
                <span>Definition</span>
            </Button>,
        );
        expect(container.querySelector('button')?.hasAttribute('aria-label')).toBe(false);
    });

    it('Button.alt keeps overriding the name of a text button (legacy behavior)', async () => {
        // Unlike `title`, the deprecated `alt` overrides the accessible name even when text is
        // present. Call sites such as <Button alt="Launch a new agent."><Rocket/> Run</Button>
        // depend on this, so the WCAG 2.5.3 guard must NOT apply to `alt`.
        const { container } = renderWithProviders(
            <Button onClick={() => undefined} alt="Launch a new agent.">
                Run
            </Button>,
        );
        expect(container.querySelector('button')?.getAttribute('aria-label')).toBe('Launch a new agent.');
    });

    it('Button.tooltipPlacement does not leak onto the DOM element', async () => {
        const { container } = renderWithProviders(
            <Button onClick={() => undefined} title="Zoom in" tooltipPlacement="bottom">
                <span aria-hidden="true">+</span>
            </Button>,
        );
        const button = container.querySelector('button');
        expect(button?.getAttribute('aria-label')).toBe('Zoom in');
        expect(button?.hasAttribute('tooltipPlacement')).toBe(false);
        expect(button?.hasAttribute('tooltipplacement')).toBe(false);
        expect(await axe(container)).toHaveNoViolations();
    });

    it('an explicit aria-label wins over Button.title', async () => {
        const { container } = renderWithProviders(
            <Button onClick={() => undefined} title="Refresh" aria-label="Reload the results">
                <span aria-hidden="true">↻</span>
            </Button>,
        );
        expect(container.querySelector('button')?.getAttribute('aria-label')).toBe('Reload the results');
    });

    it('CopyButton has an accessible name via internal aria-label', async () => {
        const { container } = renderWithProviders(<CopyButton content="example value" />);
        const button = container.querySelector('button');
        expect(button?.getAttribute('aria-label')).toBeTruthy();
        expect(await axe(container)).toHaveNoViolations();
    });

    it('Input wrapped in FormItem has a labelled control', async () => {
        const { container } = renderWithProviders(
            <FormItem label="Email" childrenId="a11y-test-email">
                <Input id="a11y-test-email" value="" onChange={() => undefined} clearable={false} />
            </FormItem>,
        );
        expect(await axe(container)).toHaveNoViolations();
    });

    it('Input with invalid prop sets aria-invalid', async () => {
        const { container } = renderWithProviders(
            <div>
                <Label htmlFor="a11y-test-invalid-input">Username</Label>
                <Input id="a11y-test-invalid-input" value="x" onChange={() => undefined} clearable={false} invalid />
            </div>,
        );
        const input = container.querySelector('input');
        expect(input?.getAttribute('aria-invalid')).toBe('true');
        expect(await axe(container)).toHaveNoViolations();
    });

    it('FormItem label targets a child that brings its own id', async () => {
        const { container } = renderWithProviders(
            <FormItem label="Compress export" direction="row-reverse">
                <Checkbox id="a11y-test-own-id" />
            </FormItem>,
        );
        expect(container.querySelector('label')?.getAttribute('for')).toBe('a11y-test-own-id');
        expect(await axe(container)).toHaveNoViolations();
    });

    it('FormItem wires helpText to its child via aria-describedby', async () => {
        const { container } = renderWithProviders(
            <FormItem label="Email" helpText="We will never share your email.">
                <Input value="" onChange={() => undefined} clearable={false} />
            </FormItem>,
        );
        const input = container.querySelector('input');
        const describedBy = input?.getAttribute('aria-describedby');
        expect(describedBy).toBeTruthy();
        const helpEl = describedBy ? document.getElementById(describedBy) : null;
        expect(helpEl?.textContent).toBe('We will never share your email.');
        expect(await axe(container)).toHaveNoViolations();
    });

    it('FormItem wires error to its child via aria-describedby + aria-invalid', async () => {
        const { container } = renderWithProviders(
            <FormItem label="Email" error="Must be a valid email address.">
                <Input value="not-an-email" onChange={() => undefined} clearable={false} />
            </FormItem>,
        );
        const input = container.querySelector('input');
        expect(input?.getAttribute('aria-invalid')).toBe('true');
        const describedBy = input?.getAttribute('aria-describedby');
        expect(describedBy).toBeTruthy();
        const errEl = describedBy ? document.getElementById(describedBy) : null;
        expect(errEl?.textContent).toBe('Must be a valid email address.');
        expect(await axe(container)).toHaveNoViolations();
    });

    it('FormItem concatenates helpText + error ids into aria-describedby', async () => {
        const { container } = renderWithProviders(
            <FormItem label="Password" helpText="At least 12 characters." error="Too short.">
                <Input value="x" onChange={() => undefined} clearable={false} />
            </FormItem>,
        );
        const input = container.querySelector('input');
        const describedBy = input?.getAttribute('aria-describedby');
        expect(describedBy?.split(' ').length).toBe(2);
    });

    it('FormItem composes with SelectBox (auto-wires id + aria-describedby + aria-invalid on the trigger)', async () => {
        function Harness() {
            const [val, setVal] = useState<string | undefined>(undefined);
            return (
                <FormItem label="Country" helpText="Pick where you live." error="Required.">
                    <SelectBox options={['France', 'Germany', 'Spain']} value={val} onChange={setVal} />
                </FormItem>
            );
        }
        const { container } = renderWithProviders(<Harness />);
        const trigger = container.querySelector('button[aria-haspopup="dialog"]');
        expect(trigger).toBeTruthy();
        // FormItem clones SelectBox and passes id; SelectBox forwards it to the trigger.
        expect(trigger?.getAttribute('id')).toBeTruthy();
        // The visible <label htmlFor=…> in FormItem points at the trigger's id.
        const labelHtmlFor = container.querySelector('label')?.getAttribute('for');
        expect(labelHtmlFor).toBe(trigger?.getAttribute('id'));
        // aria-describedby on the trigger contains the id of the value, then the helpText + error ids.
        const describedBy = trigger?.getAttribute('aria-describedby');
        expect(describedBy).toBeTruthy();
        expect(describedBy?.split(' ').length).toBe(3);
        // Error sets aria-invalid="true" on the trigger.
        expect(trigger?.getAttribute('aria-invalid')).toBe('true');
        expect(await axe(container)).toHaveNoViolations();
    });

    it('FormItem does NOT set htmlFor when the child cannot be wired and no childrenId is given', async () => {
        // Two children: auto-wiring is skipped (warned in dev). The label must not
        // claim to control anything — htmlFor would point at an id no element owns.
        const { container } = renderWithProviders(
            <FormItem label="Custom">
                <Input value="" onChange={() => undefined} clearable={false} />
                <span>extra</span>
            </FormItem>,
        );
        const label = container.querySelector('label');
        expect(label?.hasAttribute('for')).toBe(false);
    });

    it('FormItem does NOT auto-wire a Fragment child (Fragment ignores cloned props)', async () => {
        const { container } = renderWithProviders(
            <FormItem label="Fragment example">
                {/* biome-ignore lint/complexity/noUselessFragments: this is the SUT — the test verifies FormItem short-circuits when the child is a Fragment. */}
                <>
                    <Input value="" onChange={() => undefined} clearable={false} />
                </>
            </FormItem>,
        );
        const label = container.querySelector('label');
        // The fragment short-circuits wiring; htmlFor must not be set.
        expect(label?.hasAttribute('for')).toBe(false);
        // The input inside the fragment must not have received an injected id.
        const input = container.querySelector('input');
        expect(input?.id ?? '').toBe('');
    });

    it('Label paired with Input (htmlFor) has no violations', async () => {
        const { container } = renderWithProviders(
            <div>
                <Label htmlFor="a11y-test-name">Full name</Label>
                <Input id="a11y-test-name" value="" onChange={() => undefined} clearable={false} />
            </div>,
        );
        expect(await axe(container)).toHaveNoViolations();
    });

    it('Checkbox with Label (aria-labelledby) has no violations', async () => {
        const { container } = renderWithProviders(
            <div className="flex items-center gap-2">
                <Checkbox id="a11y-test-tos" aria-labelledby="a11y-test-tos-label" />
                <Label htmlFor="a11y-test-tos" id="a11y-test-tos-label">
                    I accept the terms
                </Label>
            </div>,
        );
        expect(await axe(container)).toHaveNoViolations();
    });

    it('Switch with aria-labelledby pointing to a Label has no violations', async () => {
        function Harness() {
            const [value, setValue] = useState(false);
            return (
                <div className="flex items-center gap-2">
                    <Switch
                        id="a11y-test-notifications"
                        aria-labelledby="a11y-test-notifications-label"
                        value={value}
                        onChange={setValue}
                    />
                    <Label htmlFor="a11y-test-notifications" id="a11y-test-notifications-label">
                        Enable notifications
                    </Label>
                </div>
            );
        }
        const { container } = renderWithProviders(<Harness />);
        expect(await axe(container)).toHaveNoViolations();
    });

    it('RadioGroup with options has no violations', async () => {
        function Harness() {
            const options = [
                { id: 'small', label: 'Small' },
                { id: 'medium', label: 'Medium' },
                { id: 'large', label: 'Large' },
            ];
            const [selected, setSelected] = useState(options[0]);
            return <RadioGroup options={options} selected={selected} onSelect={setSelected} />;
        }
        const { container } = renderWithProviders(<Harness />);
        expect(await axe(container)).toHaveNoViolations();
    });

    it('Modal (open, no close button) has no violations on document.body', async () => {
        function Harness() {
            const [open] = useState(true);
            return (
                <Modal isOpen={open} onClose={() => undefined} noCloseButton>
                    <ModalTitle>Confirm delete</ModalTitle>
                    <ModalBody>Are you sure you want to delete this item? This action cannot be undone.</ModalBody>
                </Modal>
            );
        }
        const { baseElement } = renderWithProviders(<Harness />);
        // Radix portals the dialog into document.body, not the render container.
        // noCloseButton avoids the Button.alt -> aria-label gap (deferred to Section 3).
        // Radix focus guards are intentionally focusable, visually hidden sentinels. Newer
        // axe-core versions flag their tabindex + aria-hidden combination even though they
        // are infrastructure outside the dialog's accessible content.
        expect(await axe(baseElement, { exclude: ['[data-radix-focus-guard]'] })).toHaveNoViolations();
    });

    it('Table with column headers and sortable button has no violations', async () => {
        const { container } = renderWithProviders(
            <table>
                <thead>
                    <tr>
                        <th scope="col" aria-sort="ascending">
                            <button type="button">Name</button>
                        </th>
                        <th scope="col">Email</th>
                    </tr>
                </thead>
                <tbody>
                    <tr>
                        <td>Ada Lovelace</td>
                        <td>ada@example.com</td>
                    </tr>
                </tbody>
            </table>,
        );
        expect(await axe(container)).toHaveNoViolations();
    });

    it('TableHeaderCell defaults to scope="col"', async () => {
        const { container } = renderWithProviders(
            <Table>
                <THead>
                    <tr>
                        <TableHeaderCell>Name</TableHeaderCell>
                        <TableHeaderCell scope="col">Email</TableHeaderCell>
                    </tr>
                </THead>
                <TBody columns={2}>
                    <tr>
                        <td>Ada</td>
                        <td>ada@example.com</td>
                    </tr>
                </TBody>
            </Table>,
        );
        const headers = container.querySelectorAll('th');
        expect(headers.length).toBe(2);
        expect(headers[0].getAttribute('scope')).toBe('col');
        expect(headers[1].getAttribute('scope')).toBe('col');
        expect(await axe(container)).toHaveNoViolations();
    });

    it('SelectBox trigger is a button with aria-haspopup="dialog" and aria-expanded', async () => {
        function Harness() {
            const [val, setVal] = useState<string | undefined>(undefined);
            return (
                <SelectBox
                    label="Country"
                    options={['France', 'Germany', 'Spain']}
                    value={val}
                    onChange={setVal}
                    placeholder="Select a country"
                />
            );
        }
        const { container, getByRole } = renderWithProviders(<Harness />);
        const trigger = container.querySelector('button');
        expect(trigger?.getAttribute('type')).toBe('button');
        expect(trigger?.getAttribute('aria-haspopup')).toBe('dialog');
        expect(trigger?.getAttribute('aria-expanded')).toBe('false');
        expect(trigger?.getAttribute('aria-controls')).toBeTruthy();
        // The name is what the trigger shows: the label, then the value or the placeholder.
        expect(getByRole('button', { name: /^Country\s*Select a country$/ })).toBe(trigger);
        expect(await axe(container)).toHaveNoViolations();
    });

    it('SelectBox with explicit aria-label (no visual label) has no violations', async () => {
        function Harness() {
            const [val, setVal] = useState<string | undefined>(undefined);
            return (
                <SelectBox
                    aria-label="Country picker"
                    options={['France', 'Germany']}
                    value={val}
                    onChange={setVal}
                    placeholder="Pick one"
                />
            );
        }
        const { container } = renderWithProviders(<Harness />);
        const trigger = container.querySelector('button');
        expect(trigger?.getAttribute('aria-label')).toBe('Country picker');
        expect(await axe(container)).toHaveNoViolations();
    });

    it('SelectBox clear button is a sibling of the trigger (no nested buttons)', async () => {
        function Harness() {
            const [val, setVal] = useState<string | undefined>('France');
            return (
                <SelectBox
                    aria-label="Country"
                    options={['France', 'Germany']}
                    value={val}
                    onChange={setVal}
                    isClearable
                />
            );
        }
        const { container } = renderWithProviders(<Harness />);
        // Two buttons in the trigger area: the trigger itself and the clear control.
        const buttons = container.querySelectorAll('button');
        expect(buttons.length).toBe(2);
        // Crucially, neither button is nested inside the other.
        for (const b of buttons) {
            expect(b.querySelector('button')).toBeNull();
        }
        expect(await axe(container)).toHaveNoViolations();
    });

    it('SortableTableHeaderCell renders a button and sets aria-sort on the <th>', async () => {
        function Harness() {
            const [dir, setDir] = useState<'ascending' | 'descending'>('ascending');
            return (
                <Table>
                    <THead>
                        <tr>
                            <SortableTableHeaderCell
                                sortDirection={dir}
                                onSort={() => setDir((d) => (d === 'ascending' ? 'descending' : 'ascending'))}
                            >
                                Name
                            </SortableTableHeaderCell>
                        </tr>
                    </THead>
                    <TBody columns={1}>
                        <tr>
                            <td>Ada</td>
                        </tr>
                    </TBody>
                </Table>
            );
        }
        const { container } = renderWithProviders(<Harness />);
        const th = container.querySelector('th');
        expect(th?.getAttribute('aria-sort')).toBe('ascending');
        expect(th?.getAttribute('scope')).toBe('col');
        const btn = th?.querySelector('button');
        expect(btn?.getAttribute('type')).toBe('button');
        expect(btn?.textContent).toContain('Name');
        expect(await axe(container)).toHaveNoViolations();
    });
});
