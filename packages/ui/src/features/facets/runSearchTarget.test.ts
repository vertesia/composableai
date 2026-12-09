import { describe, expect, it } from 'vitest';
import { runSearchTarget } from './runSearchTarget';

const interactions = [
    { _id: 'a', name: 'sys:AnalyzeVideo' },
    { _id: 'b', name: 'sys:AnalyzeImage' },
    { _id: 'c', name: 'Analyze' },
    { _id: null, name: 'ignored' },
];

describe('runSearchTarget', () => {
    it('goes to a run by its id, whatever its case', () => {
        expect(runSearchTarget(' 6B180B9C65FFC95A98231663 ', interactions)).toEqual({
            kind: 'run',
            id: '6b180b9c65ffc95a98231663',
        });
    });

    it('offers the interactions whose name holds the text, by the name the runs show', () => {
        expect(runSearchTarget('analyzei', interactions)).toEqual({
            kind: 'interactions',
            choices: [{ id: 'b', label: 'AnalyzeImage' }],
        });
        expect(runSearchTarget('video', interactions)).toEqual({
            kind: 'interactions',
            choices: [{ id: 'a', label: 'AnalyzeVideo' }],
        });
    });

    it('keeps only the interaction named exactly so, when there is one', () => {
        expect(runSearchTarget('analyze', interactions)).toEqual({
            kind: 'interactions',
            choices: [{ id: 'c', label: 'Analyze' }],
        });
        expect(runSearchTarget('sys:AnalyzeVideo', interactions)).toEqual({
            kind: 'interactions',
            choices: [{ id: 'a', label: 'AnalyzeVideo' }],
        });
    });

    it('leads nowhere for an empty text or a name no interaction holds', () => {
        expect(runSearchTarget('  ', interactions)).toEqual({ kind: 'none' });
        expect(runSearchTarget('summary', interactions)).toEqual({ kind: 'none' });
    });
});
