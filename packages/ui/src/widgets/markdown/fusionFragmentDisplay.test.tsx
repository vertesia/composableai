// @vitest-environment jsdom

import { render, screen, waitFor } from '@testing-library/react';
import { FusionFragmentHandler, FusionFragmentProvider } from '@vertesia/fusion-ux';
import { I18nProvider } from '@vertesia/ui/i18n';
import { UserSession, UserSessionContext } from '@vertesia/ui/session';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ArtifactContentRenderer } from './ArtifactContentRenderer';
import { MarkdownRenderer } from './MarkdownRenderer';

vi.spyOn(console, 'log').mockImplementation(() => {});

afterEach(() => vi.unstubAllGlobals());

type Column = Record<string, unknown>;

function renderFragment(options: Column = {}, lng = 'en') {
    const columns = [
        { header: 'Rate', key: 'rate', format: 'percent', ...options },
        { header: 'Amount', key: 'amount', format: 'currency' },
        { header: 'Units', key: 'units', format: 'number' },
        { header: 'Day', key: 'day', format: 'date' },
    ];
    // Without an offset, the time is local: the day is the same in every time zone.
    const row = { rate: 0.5, amount: 1234567, units: 1234.5, day: '2026-01-15T12:00:00' };
    return render(
        <I18nProvider lng={lng}>
            <ArtifactContentRenderer
                renderType="fusion-fragment"
                path="fragment.json"
                content={{
                    template: {
                        sections: [
                            {
                                title: 'Card',
                                fields: columns.map(({ header, ...field }) => ({ label: header, ...field })),
                            },
                            { title: 'Rows', layout: 'table', dataKey: 'rows', columns },
                        ],
                    },
                    data: { ...row, rows: [row] },
                }}
            />
        </I18nProvider>,
    );
}

const cells = () => screen.getAllByRole('cell').map((cell) => cell.textContent?.replace(/[\u00a0\u202f]/g, ' '));

describe('fusion fragment values', () => {
    it('shows a fragment without the new options as before', () => {
        renderFragment();
        expect(cells()).toEqual(['50.0%', '$1,234,567', '1,234.5', 'Jan 15, 2026']);
        // The same value in the card and in the table.
        for (const text of cells()) expect(screen.getAllByText(text as string)).toHaveLength(2);
    });

    it('shows a message stored before the new options as before', async () => {
        const rates = [0.5, -0.185, 0, 1, 25.5, 1234.5];
        const artifact = {
            template: {
                sections: [
                    {
                        title: 'Rates',
                        layout: 'table',
                        dataKey: 'rows',
                        columns: [
                            { header: 'Rate', key: 'rate', format: 'percent' },
                            { header: 'Exact', key: 'rate', format: 'percent', decimals: 2 },
                        ],
                    },
                ],
            },
            data: { rows: rates.map((rate) => ({ rate })) },
            created_at: '2026-01-15T12:00:00.000Z',
            type: 'fusion-fragment',
        };
        vi.stubGlobal(
            'fetch',
            vi.fn(async () => new Response(JSON.stringify(artifact))),
        );
        const session = new UserSession({
            files: { getArtifactDownloadUrl: async () => ({ url: 'https://storage.example/fragment-1.json' }) },
        } as never);

        render(
            <I18nProvider lng="en">
                <UserSessionContext.Provider value={session}>
                    <MarkdownRenderer artifactRunId="run">
                        {'Rates:\n\n```expand:fusion-fragment\ndirect/fragment-1.json\n```'}
                    </MarkdownRenderer>
                </UserSessionContext.Provider>
            </I18nProvider>,
        );

        await waitFor(() =>
            expect(cells()).toEqual([
                ...['50.0%', '50.00%'],
                ...['-18.5%', '-18.50%'],
                ...['0.0%', '0.00%'],
                ...['1.0%', '1.00%'],
                ...['25.5%', '25.50%'],
                ...['1234.5%', '1234.50%'],
            ]),
        );
    });

    it('gives percentages one decimal when a template says null, in the card and in the table', () => {
        renderFragment({ decimals: null });
        expect(screen.getAllByText('50.0%')).toHaveLength(2);
    });

    it.each(['en_US', ''])('writes values in American English for the invalid locale "%s"', (locale) => {
        const data = { units: 1234.5, rows: [{ rate: 0.5 }] };
        const template = {
            sections: [
                { title: 'Card', fields: [{ label: 'Units', key: 'units', format: 'number' }] },
                {
                    title: 'Rows',
                    layout: 'table',
                    dataKey: 'rows',
                    columns: [{ header: 'Rate', key: 'rate', format: 'percent' }],
                },
            ],
        };
        render(
            <FusionFragmentProvider data={data} locale={locale}>
                <FusionFragmentHandler code={JSON.stringify(template)} />
            </FusionFragmentProvider>,
        );
        expect(screen.getByText('1,234.5')).toBeTruthy();
        expect(cells()).toEqual(['50.0%']);
    });

    it('shows a percentage below one with its scale, in the card and in the table', () => {
        renderFragment({ percentScale: 'percent' });
        expect(screen.getAllByText('0.5%')).toHaveLength(2);
    });

    it('writes numbers and dates in the language of the interface', async () => {
        renderFragment({}, 'fr');
        // The translations of a language are loaded when it is first used.
        await waitFor(() => expect(cells()).toEqual(['50,0%', '1 234 567 $US', '1 234,5', '15 janv. 2026']));
    });

    it('ties the cells of a table to their column header', () => {
        renderFragment();
        const headers = screen.getAllByRole('columnheader');
        expect(headers.map((header) => header.getAttribute('scope'))).toEqual(['col', 'col', 'col', 'col']);
    });
});
