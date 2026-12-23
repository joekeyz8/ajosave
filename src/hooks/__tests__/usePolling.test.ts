import { renderHook, act, waitFor } from '@testing-library/react';
import { usePolling } from '../usePolling';

describe('usePolling', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.clearAllTimers();
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('returns initial state before any fetch completes', () => {
    const fetchFn = jest.fn(() => new Promise(() => {}));

    const { result } = renderHook(() =>
      usePolling(fetchFn, { interval: 1000, immediate: false })
    );

    expect(result.current.data).toBeUndefined();
    expect(result.current.error).toBeNull();
    expect(result.current.loading).toBe(false);
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('fetches immediately on mount and sets data on success', async () => {
    const fetchFn = jest.fn().mockResolvedValue({ value: 42 });
    const onSuccess = jest.fn();

    const { result } = renderHook(() =>
      usePolling(fetchFn, { interval: 1000, onSuccess })
    );

    await act(async () => {
      await Promise.resolve();
    });

    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(result.current.data).toEqual({ value: 42 });
    expect(result.current.error).toBeNull();
    expect(result.current.loading).toBe(false);
    expect(onSuccess).toHaveBeenCalledWith({ value: 42 });
  });

  it('sets error and invokes onError when fetchFn rejects', async () => {
    const error = new Error('boom');
    const fetchFn = jest.fn().mockRejectedValue(error);
    const onError = jest.fn();

    const { result } = renderHook(() =>
      usePolling(fetchFn, { interval: 1000, onError })
    );

    await act(async () => {
      await Promise.resolve();
    });

    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(result.current.error).toBe(error);
    expect(result.current.data).toBeUndefined();
    expect(result.current.loading).toBe(false);
    expect(onError).toHaveBeenCalledWith(error);
  });

  it('does not fetch when disabled option is true', async () => {
    const fetchFn = jest.fn().mockResolvedValue('data');

    const { result } = renderHook(() =>
      usePolling(fetchFn, { interval: 1000, enabled: false })
    );

    await act(async () => {
      jest.advanceTimersByTime(5000);
      await Promise.resolve();
    });

    expect(fetchFn).not.toHaveBeenCalled();
    expect(result.current.data).toBeUndefined();
    expect(result.current.error).toBeNull();
  });

  it('polls repeatedly at the configured interval', async () => {
    let call = 0;
    const fetchFn = jest.fn().mockImplementation(() => {
      call += 1;
      return Promise.resolve(call);
    });

    const { result } = renderHook(() =>
      usePolling(fetchFn, { interval: 1000 })
    );

    await act(async () => {
      await Promise.resolve();
    });
    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(result.current.data).toBe(1);

    await act(async () => {
      jest.advanceTimersByTime(1000);
      await Promise.resolve();
    });
    expect(fetchFn).toHaveBeenCalledTimes(2);
    expect(result.current.data).toBe(2);

    await act(async () => {
      jest.advanceTimersByTime(1000);
      await Promise.resolve();
    });
    expect(fetchFn).toHaveBeenCalledTimes(3);
    expect(result.current.data).toBe(3);
  });

  it('clears the interval on unmount', async () => {
    const fetchFn = jest.fn().mockResolvedValue('data');

    const { unmount } = renderHook(() =>
      usePolling(fetchFn, { interval: 1000 })
    );

    await act(async () => {
      await Promise.resolve();
    });
    expect(fetchFn).toHaveBeenCalledTimes(1);

    unmount();

    await act(async () => {
      jest.advanceTimersByTime(5000);
      await Promise.resolve();
    });

    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(jest.getTimerCount()).toBe(0);
  });

  it('exposes a manual refresh function that triggers a fetch', async () => {
    const fetchFn = jest.fn().mockResolvedValue('refreshed');

    const { result } = renderHook(() =>
      usePolling(fetchFn, { interval: 10000, immediate: false })
    );

    expect(fetchFn).not.toHaveBeenCalled();

    await act(async () => {
      await result.current.refresh();
    });

    await waitFor(() => {
      expect(result.current.data).toBe('refreshed');
    });
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });
});