import { renderHook, act, waitFor } from '@testing-library/react';
import { useExchangeRate } from '../useExchangeRate';

// Mock the hook's dependencies if any exist beyond fetch.
// The hook is expected to fetch an exchange rate and expose
// { rate, fetchedAt, loading, error } and poll on an interval.

describe('useExchangeRate', () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    jest.useFakeTimers();
    global.fetch = jest.fn();
  });

  afterEach(() => {
    jest.useRealTimers();
    global.fetch = originalFetch;
    jest.clearAllMocks();
  });

  const mockSuccessResponse = (rate: number, fetchedAt: string) => {
    (global.fetch as jest.Mock).mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ rate, fetchedAt }),
    });
  };

  it('starts in a loading state with no rate or error', () => {
    (global.fetch as jest.Mock).mockReturnValue(new Promise(() => {}));

    const { result } = renderHook(() => useExchangeRate());

    expect(result.current.loading).toBe(true);
    expect(result.current.rate).toBeNull();
    expect(result.current.error).toBeNull();
    expect(result.current.fetchedAt).toBeNull();
  });

  it('fetches the exchange rate and exposes rate and fetchedAt on success', async () => {
    const fetchedAt = '2024-01-01T00:00:00.000Z';
    mockSuccessResponse(1.25, fetchedAt);

    const { result } = renderHook(() => useExchangeRate());

    await waitFor(() => {
      expect(result.current.loading).toBe(false);
    });

    expect(result.current.rate).toBe(1.25);
    expect(result.current.fetchedAt).toBe(fetchedAt);
    expect(result.current.error).toBeNull();
    expect(global.fetch).toHaveBeenCalledTimes(1);
  });

  it('sets an error when the response is not successful', async () => {
    (global.fetch as jest.Mock).mockResolvedValue({
      ok: false,
      status: 500,
      json: async () => ({}),
    });

    const { result } = renderHook(() => useExchangeRate());

    await waitFor(() => {
      expect(result.current.loading).toBe(false);
    });

    expect(result.current.error).toBeTruthy();
    expect(result.current.rate).toBeNull();
  });

  it('sets an error when fetch rejects (network failure)', async () => {
    (global.fetch as jest.Mock).mockRejectedValue(new Error('Network error'));

    const { result } = renderHook(() => useExchangeRate());

    await waitFor(() => {
      expect(result.current.loading).toBe(false);
    });

    expect(result.current.error).toBeTruthy();
    expect(result.current.rate).toBeNull();
  });

  it('polls for updates on an interval', async () => {
    const firstFetchedAt = '2024-01-01T00:00:00.000Z';
    const secondFetchedAt = '2024-01-01T00:01:00.000Z';

    (global.fetch as jest.Mock)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ rate: 1.25, fetchedAt: firstFetchedAt }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ rate: 1.3, fetchedAt: secondFetchedAt }),
      });

    const { result } = renderHook(() => useExchangeRate());

    await waitFor(() => {
      expect(result.current.rate).toBe(1.25);
    });

    expect(global.fetch).toHaveBeenCalledTimes(1);

    // Advance timers to trigger the polling interval.
    await act(async () => {
      jest.advanceTimersByTime(60_000);
    });

    await waitFor(() => {
      expect(result.current.rate).toBe(1.3);
    });

    expect(result.current.fetchedAt).toBe(secondFetchedAt);
    expect(global.fetch).toHaveBeenCalledTimes(2);
  });

  it('clears the polling interval on unmount', async () => {
    mockSuccessResponse(1.25, '2024-01-01T00:00:00.000Z');

    const clearIntervalSpy = jest.spyOn(global, 'clearInterval');

    const { result, unmount } = renderHook(() => useExchangeRate());

    await waitFor(() => {
      expect(result.current.loading).toBe(false);
    });

    const callsBeforeUnmount = (global.fetch as jest.Mock).mock.calls.length;

    unmount();

    expect(clearIntervalSpy).toHaveBeenCalled();

    // Advancing timers after unmount should not trigger further fetches.
    await act(async () => {
      jest.advanceTimersByTime(120_000);
    });

    expect((global.fetch as jest.Mock).mock.calls.length).toBe(callsBeforeUnmount);

    clearIntervalSpy.mockRestore();
  });
});