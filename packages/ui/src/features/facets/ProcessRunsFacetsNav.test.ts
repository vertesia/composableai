// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { expect, it } from 'vitest';
import { i18nInstance } from '../../i18n/instance.js';
import { useProcessRunsFilterGroups } from './ProcessRunsFacetsNav';

it('names the kinds of run in the language of the page, for the same values', async () => {
    const facets = { run_type: ['programmatic', 'supervised', 'other'].map((_id) => ({ _id, count: 1 })) };
    const { result } = renderHook(() => useProcessRunsFilterGroups(facets));
    const labels = () => result.current.find(({ name }) => name === 'run_type')?.options;
    expect(labels()?.map(({ label }) => label)).toEqual(['programmatic (1)', 'supervised (1)', 'other (1)']);
    try {
        await act(() => i18nInstance.changeLanguage('de'));
        expect(labels()).toEqual([
            { label: 'programmatisch (1)', value: 'programmatic' },
            { label: 'überwacht (1)', value: 'supervised' },
            { label: 'other (1)', value: 'other' },
        ]);
    } finally {
        await act(() => i18nInstance.changeLanguage('en'));
    }
});
