import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { parseResponseSchema } from '@vertesia/common';
import { describe, expect, it, vi } from 'vitest';
import { axe } from '../../__tests__/axe-helper.js';
import { renderWithProviders } from '../../__tests__/test-utils.js';
import { ResponseSchemaForm, type ResponseSchemaFormProps } from './ResponseSchemaForm.js';

const EVERY_KIND = {
    type: 'object',
    properties: {
        name: { type: 'string', title: 'Name', description: 'As on the <b>contract</b>', minLength: 2 },
        email: { type: 'string', title: 'Contact', format: 'email' },
        seats: { type: 'integer', title: 'Seats', minimum: 1, maximum: 50 },
        starts: { type: 'string', title: 'Start date', format: 'date' },
        region: { type: 'string', title: 'Region', oneOf: [{ const: 'eu', title: 'Europe' }] },
        features: {
            type: 'array',
            title: 'Features',
            description: 'Pick what you need',
            items: { type: 'string', enum: ['search', 'chat', 'export'] },
            minItems: 1,
        },
        notify: { type: 'boolean', title: 'Notify the team' },
    },
    required: ['name', 'region', 'features', 'notify'],
};

function renderForm(schema: Record<string, unknown>, props: Partial<ResponseSchemaFormProps> = {}) {
    const { fields } = parseResponseSchema(schema);
    if (!fields) throw new Error('Invalid schema in test');
    const onSubmit = vi.fn();
    const { container } = renderWithProviders(<ResponseSchemaForm fields={fields} onSubmit={onSubmit} {...props} />);
    return { container, onSubmit, user: userEvent.setup() };
}

const oneField = (field: Record<string, unknown>, required = false) => ({
    type: 'object',
    properties: { value: { title: 'Value', ...field } },
    ...(required ? { required: ['value'] } : {}),
});

/** The help and error texts a control is described by. */
const describedBy = (control: HTMLElement) =>
    (control.getAttribute('aria-describedby') ?? '')
        .split(' ')
        .map((id) => document.getElementById(id)?.textContent ?? '')
        .join(' ');

const submit = () => screen.getByRole('button', { name: 'Submit' });

describe('ResponseSchemaForm', () => {
    it('submits every kind of field as the value its schema describes', async () => {
        const { onSubmit, user } = renderForm(EVERY_KIND);

        await user.type(screen.getByLabelText(/^Name/), 'Ada');
        await user.type(screen.getByLabelText('Contact'), 'ada@example.com');
        await user.type(screen.getByLabelText('Seats'), '12');
        await user.type(screen.getByLabelText('Start date'), '2026-12-14');
        await user.selectOptions(screen.getByLabelText(/^Region/), 'Europe');
        const features = within(screen.getByRole('group', { name: /^Features/ }));
        await user.click(features.getByRole('checkbox', { name: 'chat' }));
        await user.click(features.getByRole('checkbox', { name: 'search' }));
        await user.click(screen.getByRole('checkbox', { name: 'Notify the team' }));
        await user.click(submit());

        expect(onSubmit).toHaveBeenCalledExactlyOnceWith({
            name: 'Ada',
            email: 'ada@example.com',
            seats: 12,
            starts: '2026-12-14',
            region: 'eu',
            features: ['search', 'chat'],
            notify: true,
        });
    });

    it('explains what is wrong under each field, moves focus to the first one and submits nothing', async () => {
        const { onSubmit, user } = renderForm(EVERY_KIND);
        await user.type(screen.getByLabelText('Seats'), '80');

        await user.click(submit());

        expect(onSubmit).not.toHaveBeenCalled();
        const name = screen.getByLabelText(/^Name/);
        expect(document.activeElement).toBe(name);
        expect(describedBy(name)).toContain('This field is required.');
        expect(name.getAttribute('aria-invalid')).toBe('true');
        expect(describedBy(screen.getByLabelText('Seats'))).toBe('Enter 50 or less.');
        expect(describedBy(screen.getByRole('group', { name: /^Features/ }))).toContain('This field is required.');

        await user.type(name, 'Ada');
        expect(name.getAttribute('aria-invalid')).toBeNull();
    });

    it('leaves out what an optional field was not given', async () => {
        const { onSubmit, user } = renderForm({
            type: 'object',
            properties: { note: { type: 'string' }, count: { type: 'number' }, urgent: { type: 'boolean' } },
        });
        await user.click(submit());
        expect(onSubmit).toHaveBeenCalledWith({});
    });

    it('reads an unticked checkbox that must be answered as no', async () => {
        const { onSubmit, user } = renderForm(oneField({ type: 'boolean' }, true));
        await user.click(submit());
        expect(onSubmit).toHaveBeenCalledWith({ value: false });
    });

    it.each([
        ['text', { type: 'string', default: 'blue' }, 'blue'],
        ['a number', { type: 'number', default: 0.5 }, 0.5],
        [
            'a date and time',
            { type: 'string', format: 'date-time', default: '2026-01-31T09:00:00Z' },
            '2026-01-31T09:00:00.000Z',
        ],
        ['options', { type: 'array', items: { enum: ['a', 'b'] }, default: ['b'] }, ['b']],
        ['a boolean', { type: 'boolean', default: true }, true],
    ])('starts from the default of %s', async (_label, field, value) => {
        const { onSubmit, user } = renderForm(oneField(field));
        await user.click(submit());
        expect(onSubmit).toHaveBeenCalledWith({ value });
    });

    // jsdom reads an unreadable number or date as empty but does not report it, as a browser does.
    it.each([
        ['a number', { type: 'number' }, 'Enter a number.'],
        ['a whole number', { type: 'integer' }, 'Enter a whole number.'],
        ['a date', { type: 'string', format: 'date' }, 'Enter a valid date.'],
    ])('refuses what is typed for %s and is not one, instead of leaving it out', async (_label, field, message) => {
        const { onSubmit, user } = renderForm(oneField(field));
        const input = screen.getByLabelText('Value');
        Object.defineProperty(input, 'validity', { value: { badInput: true } });

        await user.click(submit());

        expect(onSubmit).not.toHaveBeenCalled();
        expect(describedBy(input)).toContain(message);
        expect(document.activeElement).toBe(input);
    });

    it('refuses a date and time whose year has more than 4 digits', async () => {
        const { onSubmit, user } = renderForm(oneField({ type: 'string', format: 'date-time' }));
        const input = screen.getByLabelText('Value');
        fireEvent.change(input, { target: { value: '12026-01-31T09:00' } });

        await user.click(submit());

        expect(onSubmit).not.toHaveBeenCalled();
        expect(describedBy(input)).toContain('Enter a valid date.');
    });

    it('starts again from what was typed in an earlier form', async () => {
        const onDraftsChange = vi.fn();
        const { user } = renderForm(EVERY_KIND, { onDraftsChange });
        await user.type(screen.getByLabelText(/^Name/), 'Ada');
        await user.type(screen.getByLabelText('Seats'), '12');
        cleanup();

        renderForm(EVERY_KIND, { initialDrafts: onDraftsChange.mock.lastCall?.[0] });

        expect(screen.getByLabelText<HTMLInputElement>(/^Name/).value).toBe('Ada');
        expect(screen.getByLabelText<HTMLInputElement>('Seats').value).toBe('12');
    });

    it('shows descriptions as plain text', () => {
        renderForm(EVERY_KIND);
        expect(screen.getByText('As on the <b>contract</b>')).toBeTruthy();
    });

    it('offers to decline only where that is possible, without checking the form', async () => {
        const onDecline = vi.fn();
        const { onSubmit, user } = renderForm(EVERY_KIND, { onDecline });
        await user.click(screen.getByRole('button', { name: 'Decline to answer' }));
        expect(onDecline).toHaveBeenCalledTimes(1);
        expect(onSubmit).not.toHaveBeenCalled();
    });

    it('has no accessibility violation, before and after an invalid submission', async () => {
        const { container, user } = renderForm(EVERY_KIND, { onDecline: vi.fn() });
        expect(await axe(container)).toHaveNoViolations();
        await user.click(submit());
        expect(await axe(container)).toHaveNoViolations();
    });
});
