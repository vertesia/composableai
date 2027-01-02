import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
    MAX_MISSING_WORKFLOW_CHECKS,
    NOT_STARTED_POLL_MS,
    useOfficePdfConversion,
    usePdfProcessingStatus,
} from './useContentPanelHooks';

// The session's client is stable across renders, as in the app; a fresh object per render would restart the poll.
const { getRendition, getStatus, session } = vi.hoisted(() => {
    const getRendition = vi.fn();
    const getStatus = vi.fn();
    const analyze = () => ({ getStatus });
    return { getRendition, getStatus, session: { client: { objects: { getRendition, analyze } } } };
});

vi.mock('@vertesia/ui/session', () => ({
    useUserSession: () => session,
}));

describe('useOfficePdfConversion', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        getRendition.mockReset();
    });

    afterEach(() => {
        vi.useRealTimers();
        vi.restoreAllMocks();
    });

    it('clears the transient error once the PDF is found', async () => {
        getRendition
            .mockRejectedValueOnce(Object.assign(new Error('unavailable'), { status: 503 }))
            .mockResolvedValueOnce({ status: 'found', renditions: ['https://example.test/doc.pdf'] });
        const { result } = renderHook(() => useOfficePdfConversion('obj-1', true));

        act(() => result.current.triggerConversion());
        await act(async () => {
            await vi.advanceTimersByTimeAsync(0);
        });
        expect(result.current.error).toBeTruthy();
        expect(result.current.isConverting).toBe(true);

        await act(async () => {
            await vi.advanceTimersByTimeAsync(5_000);
        });
        expect(result.current.pdfUrl).toBe('https://example.test/doc.pdf');
        expect(result.current.error).toBeUndefined();
        expect(result.current.isConverting).toBe(false);
    });

    it('tells the host that the PDF is made, and shows it once the host is ready', async () => {
        getRendition.mockResolvedValue({ status: 'found', renditions: ['https://example.test/doc.pdf'] });
        let ready = () => {};
        const onMade = vi.fn(() => new Promise<void>((resolve) => (ready = resolve)));
        const { result } = renderHook(() => useOfficePdfConversion('obj-1', true, onMade));
        act(() => result.current.triggerConversion());
        await act(async () => {
            await vi.advanceTimersByTimeAsync(0);
        });
        expect(onMade).toHaveBeenCalledOnce();
        expect(result.current.pdfUrl).toBeUndefined();
        await act(async () => ready());
        expect(result.current.pdfUrl).toBe('https://example.test/doc.pdf');
        expect(result.current.isConverting).toBe(false);
    });
});

describe('usePdfProcessingStatus', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        getStatus.mockReset();
    });

    afterEach(() => {
        vi.useRealTimers();
        vi.restoreAllMocks();
    });

    it('reports a workflow that has not appeared as not started, then looks for it less often', async () => {
        getStatus.mockRejectedValue(Object.assign(new Error('not found'), { status: 404 }));
        const { result } = renderHook(() => usePdfProcessingStatus('obj-1', true));

        await act(async () => {
            await vi.advanceTimersByTimeAsync(10_000 * (MAX_MISSING_WORKFLOW_CHECKS - 2));
        });
        expect(result.current.notStarted).toBe(false);

        // The first check runs at once, so the last allowed one is due one interval later.
        expect(getStatus).toHaveBeenCalledTimes(MAX_MISSING_WORKFLOW_CHECKS - 1);
        await act(async () => {
            await vi.advanceTimersByTimeAsync(10_000);
        });
        expect(result.current.notStarted).toBe(true);
        expect(getStatus).toHaveBeenCalledTimes(MAX_MISSING_WORKFLOW_CHECKS);

        // It keeps looking, once a minute instead of every 10 seconds.
        await act(async () => {
            await vi.advanceTimersByTimeAsync(NOT_STARTED_POLL_MS - 1_000);
        });
        expect(getStatus).toHaveBeenCalledTimes(MAX_MISSING_WORKFLOW_CHECKS);
        await act(async () => {
            await vi.advanceTimersByTimeAsync(1_000);
        });
        expect(getStatus).toHaveBeenCalledTimes(MAX_MISSING_WORKFLOW_CHECKS + 1);
    });

    it('clears the not-started state when a late workflow appears', async () => {
        const notFound = Object.assign(new Error('not found'), { status: 404 });
        for (let i = 0; i < MAX_MISSING_WORKFLOW_CHECKS; i++) getStatus.mockRejectedValueOnce(notFound);
        getStatus.mockResolvedValue({ status: 'RUNNING' });
        const { result } = renderHook(() => usePdfProcessingStatus('obj-1', true));

        await act(async () => {
            await vi.advanceTimersByTimeAsync(10_000 * (MAX_MISSING_WORKFLOW_CHECKS - 1));
        });
        expect(result.current.notStarted).toBe(true);

        await act(async () => {
            await vi.advanceTimersByTimeAsync(NOT_STARTED_POLL_MS);
        });
        expect(result.current.notStarted).toBe(false);
        expect(result.current.status).toBe('RUNNING');
    });

    it('starts counting again once the workflow answers', async () => {
        const notFound = Object.assign(new Error('not found'), { status: 404 });
        for (let i = 0; i < MAX_MISSING_WORKFLOW_CHECKS - 1; i++) getStatus.mockRejectedValueOnce(notFound);
        getStatus.mockResolvedValueOnce({ status: 'RUNNING' });
        getStatus.mockRejectedValue(notFound);
        const { result } = renderHook(() => usePdfProcessingStatus('obj-1', true));

        await act(async () => {
            await vi.advanceTimersByTimeAsync(10_000 * (MAX_MISSING_WORKFLOW_CHECKS + 2));
        });
        expect(result.current.notStarted).toBe(false);
    });
});
