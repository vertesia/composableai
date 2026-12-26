// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ContentTypeIntakePolicy } from '@vertesia/common';
import { I18nProvider } from '@vertesia/ui/i18n';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { IntakePolicyForm, type IntakePolicyFormSection } from './IntakePolicyForm.js';

vi.mock('@vertesia/ui/core', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@vertesia/ui/core')>();
    return {
        ...actual,
        SelectBox: ({
            options,
            value,
            onChange,
            optionLabel,
            disabled,
            ...props
        }: {
            options: (string | { value: string; label: string })[];
            value?: string | { value: string };
            onChange: (value: unknown) => void;
            optionLabel?: (value: unknown) => string;
            disabled?: boolean;
            id?: string;
            'aria-label'?: string;
        }) => {
            const key = (item: string | { value: string } | undefined) =>
                typeof item === 'string' ? item : (item?.value ?? '');
            return (
                <select
                    id={props.id}
                    aria-label={props['aria-label']}
                    value={key(value)}
                    disabled={disabled}
                    onChange={(event) => onChange(options.find((item) => key(item) === event.target.value))}
                >
                    {options.map((item) => (
                        <option key={key(item)} value={key(item)}>
                            {optionLabel?.(item) ?? key(item)}
                        </option>
                    ))}
                </select>
            );
        },
    };
});
vi.mock('../../environment/SelectEnvironment.js', () => ({
    SelectEnvironment: ({
        disabled,
        selectedEnvId,
        onChange,
    }: {
        disabled?: boolean;
        selectedEnvId?: string;
        onChange: (env?: { id: string }) => void;
    }) => (
        <input
            aria-label="Environment"
            value={selectedEnvId ?? ''}
            disabled={disabled}
            onChange={(e) => onChange(e.target.value ? { id: e.target.value } : undefined)}
        />
    ),
    SelectModel: ({
        disabled,
        selectedModelId,
        onChange,
    }: {
        disabled?: boolean;
        selectedModelId?: string;
        onChange: (model?: { id: string }) => void;
    }) => (
        <input
            aria-label="Model"
            value={selectedModelId ?? ''}
            disabled={disabled}
            onChange={(e) => onChange(e.target.value ? { id: e.target.value } : undefined)}
        />
    ),
}));

vi.mock('./IntakeModelOptions.js', () => ({ IntakeModelOptions: () => <div>Model options</div> }));

afterEach(cleanup);
const profile = {
    id: 'a'.repeat(24),
    name: 'Economy media',
    project: 'project-id',
    environment: 'b'.repeat(24),
    model: 'model',
    created_at: '2026-10-31',
    updated_at: '2026-10-31',
};

function Form({
    section = 'output',
    initial = {},
    readonly = false,
    error = false,
}: {
    section?: IntakePolicyFormSection;
    initial?: ContentTypeIntakePolicy;
    readonly?: boolean;
    error?: boolean;
}) {
    const [policy, setPolicy] = useState(initial);
    return (
        <I18nProvider lng="en">
            <IntakePolicyForm
                section={section}
                policy={policy}
                onChange={setPolicy}
                readonly={readonly}
                profileOptions={{ items: [profile], error }}
                interactionOptions={{
                    items: [
                        {
                            type: 'stored',
                            id: 'stored-1',
                            name: 'Analyzer',
                            title: 'Database analyzer',
                            version: 2,
                            published: true,
                            tags: ['stable'],
                        },
                        { type: 'sys', id: 'sys:AnalyzeAudio', name: 'AnalyzeAudio', title: 'Code analyzer', tags: [] },
                    ],
                }}
            />
            <output data-testid="policy">{JSON.stringify(policy)}</output>
        </I18nProvider>
    );
}

describe('Opton-first intake policy form', () => {
    it('configures Opton tier, sovereign mode, and IDP grounding toggle in the processing tab', async () => {
        const user = userEvent.setup();
        render(<Form section="processing" />);

        await user.selectOptions(screen.getByRole('combobox', { name: 'Opton tier' }), 'plus');
        await user.selectOptions(screen.getByRole('combobox', { name: 'Sovereign mode' }), 'enabled');
        await user.selectOptions(screen.getByRole('combobox', { name: 'Grounding & confidence' }), 'enabled');

        expect(JSON.parse(screen.getByTestId('policy').textContent ?? '{}')).toEqual({
            opton: { tier: 'plus', sovereign: true },
            extraction: { grounding: { enabled: true } },
        });
    });

    it('keeps advanced conversion profile & ad-hoc routing inside the collapsible Advanced drawer', async () => {
        const user = userEvent.setup();
        render(<Form section="processing" />);

        expect(screen.queryByRole('combobox', { name: 'Conversion model: Inference profile' })).toBeNull();
        await user.click(screen.getByRole('button', { name: /Advanced settings/i }));

        const select = screen.getByRole('combobox', { name: 'Conversion model: Inference profile' });
        await user.selectOptions(select, profile.id);
        expect(screen.queryByLabelText('Environment')).toBeNull();
        await user.selectOptions(select, '__bypass__');
        expect(
            JSON.parse(screen.getByTestId('policy').textContent ?? '{}').text_conversion.config.inference_profile,
        ).toBeNull();

        const environment = screen.getByLabelText('Environment') as HTMLInputElement;
        const model = screen.getByLabelText('Model') as HTMLInputElement;
        expect(environment.disabled).toBe(false);
        expect(model.disabled).toBe(true);
        await user.type(environment, 'custom-env');
        expect(model.disabled).toBe(false);
        await user.type(model, 'custom-model');
        expect(JSON.parse(screen.getByTestId('policy').textContent ?? '{}').text_conversion.config).toEqual({
            inference_profile: null,
            environment: 'custom-env',
            model: 'custom-model',
        });

        await user.selectOptions(select, '__inherit__');
        expect(JSON.parse(screen.getByTestId('policy').textContent ?? '{}')).toEqual({});
    });

    it('writes audio/video media profiles and preserves legacy image override when present', async () => {
        const user = userEvent.setup();
        render(<Form section="output" initial={{ media_analysis: { image: { interaction: 'Extractor@stable' } } }} />);
        for (const label of ['Audio analysis', 'Video analysis', 'Image analysis']) {
            await user.selectOptions(screen.getByRole('combobox', { name: `${label}: Inference profile` }), profile.id);
        }
        expect(JSON.parse(screen.getByTestId('policy').textContent ?? '{}')).toEqual({
            media_analysis: {
                image: { interaction: 'Extractor@stable', config: { inference_profile: profile.id } },
                audio: { config: { inference_profile: profile.id } },
                video: { config: { inference_profile: profile.id } },
            },
        });
    });

    it('preserves unavailable profile references and disables controls when readonly', () => {
        const existing = 'c'.repeat(24);
        render(
            <Form
                section="output"
                readonly
                error
                initial={{ media_analysis: { audio: { config: { inference_profile: existing } } } }}
            />,
        );
        expect(
            (screen.getByRole('combobox', { name: 'Audio analysis: Inference profile' }) as HTMLSelectElement).value,
        ).toBe(existing);
        expect(
            (screen.getByRole('combobox', { name: 'Audio analysis: Inference profile' }) as HTMLSelectElement).disabled,
        ).toBe(true);
        expect(screen.getAllByText(/Profiles could not be loaded/)).toHaveLength(2);
    });

    it('selects code and versioned database interactions for audio/video analysis', async () => {
        const user = userEvent.setup();
        render(<Form section="output" />);
        const select = screen.getByRole('combobox', { name: 'Audio analysis: Interaction' });
        await user.selectOptions(select, 'sys:AnalyzeAudio');
        expect(JSON.parse(screen.getByTestId('policy').textContent ?? '{}').media_analysis.audio.interaction).toBe(
            'sys:AnalyzeAudio',
        );
        await user.selectOptions(select, 'Analyzer@2');
        expect(JSON.parse(screen.getByTestId('policy').textContent ?? '{}').media_analysis.audio.interaction).toBe(
            'Analyzer@2',
        );
    });
});
