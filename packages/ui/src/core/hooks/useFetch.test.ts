import { act, renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { useFetch } from './useFetch';

describe('useFetch recovery', () => {
    it('clears a previous error when refetching and after success', async () => {
        const fetcher = vi
            .fn<() => Promise<string>>()
            .mockRejectedValueOnce(new Error('Unavailable'))
            .mockResolvedValueOnce('recovered');
        const { result } = renderHook(() => useFetch(fetcher, []));
        await waitFor(() => expect(result.current.error?.message).toBe('Unavailable'));
        await act(async () => {
            await result.current.refetch();
        });
        expect(result.current.error).toBeUndefined();
        expect(result.current.data).toBe('recovered');
        expect(result.current.isLoading).toBe(false);
    });

    it('keeps the answer of the last request when an older one comes after it', async () => {
        const answers: ((value: string) => void)[] = [];
        const fetcher = () => new Promise<string>((resolve) => answers.push(resolve));
        const { result } = renderHook(() => useFetch(fetcher, []));
        act(() => void result.current.refetch());
        await act(async () => answers[1]('new'));
        await act(async () => answers[0]('old'));
        expect(result.current.data).toBe('new');
        expect(result.current.isLoading).toBe(false);
    });

    it('shows each answer that comes in order, also while a later request is on its way', async () => {
        const answers: ((value: string) => void)[] = [];
        const fetcher = () => new Promise<string>((resolve) => answers.push(resolve));
        const { result } = renderHook(() => useFetch(fetcher, []));
        act(() => void result.current.refetch());
        await act(async () => answers[0]('first'));
        expect(result.current.data).toBe('first');
        await act(async () => answers[1]('second'));
        expect(result.current.data).toBe('second');
    });
});
