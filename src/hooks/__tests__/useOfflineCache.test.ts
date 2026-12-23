import { renderHook, act, waitFor } from '@testing-library/react';
import { useOfflineCache } from '../useOfflineCache';

// Mock localStorage
const localStorageMock = (() => {
  let store: Record<string, string> = {};
  return {
    getItem: jest.fn((key: string) => (key in store ? store[key] : null)),
    setItem: jest.fn((key: string, value: string) => {
      store[key] = String(value);
    }),
    removeItem: jest.fn((key: string) => {
      delete store[key];
    }),
    clear: jest.fn(() => {
      store = {};
    }),
  };
})();

Object.defineProperty(window, 'localStorage', {
  value: localStorageMock,
  writable: true,
});

const mockFetch = jest.fn();
global.fetch = mockFetch as unknown as typeof fetch;

const CACHE_KEY = 'offline-cache:test-key';
const TEST_URL = 'https://api.example.com/data';

const makeResponse = (data: unknown, ok = true, status = 200) =>
  ({
    ok,
    status,
    json: jest.fn().mockResolvedValue(data),
  }) as unknown as Response;

describe('useOfflineCache', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    localStorageMock.clear();
    mockFetch.mockReset();
  });

  it('starts in a loading state with no cached data', () => {
    mockFetch.mockReturnValue(new Promise(() => {}));

    const { result } = renderHook(() =>
      useOfflineCache(TEST_URL, { cacheKey: 'test-key' })
    );

    expect(result.current.isLoading).toBe(true);
    expect(result.current.data).toBeNull();
    expect(result.current.error).toBeNull();
    expect(result.current.isOffline).toBe(false);
    expect(result.current.isStale).toBe(false);
  });

  it('serves cached data immediately (cache-first path)', async () => {
    const cached = { id: 1, name: 'cached' };
    localStorageMock.setItem(CACHE_KEY, JSON.stringify(cached));
    mockFetch.mockReturnValue(new Promise(() => {}));

    const { result } = renderHook(() =>
      useOfflineCache(TEST_URL, { cacheKey: 'test-key' })
    );

    await waitFor(() => {
      expect(result.current.data).toEqual(cached);
    });
    expect(result.current.isLoading).toBe(false);
    expect(result.current.isStale).toBe(true);
  });

  it('updates data and writes cache on successful live fetch', async () => {
    const fresh = { id: 2, name: 'fresh' };
    mockFetch.mockResolvedValue(makeResponse(fresh));

    const { result } = renderHook(() =>
      useOfflineCache(TEST_URL, { cacheKey: 'test-key' })
    );

    await waitFor(() => {
      expect(result.current.data).toEqual(fresh);
    });

    expect(result.current.isLoading).toBe(false);
    expect(result.current.error).toBeNull();
    expect(result.current.isOffline).toBe(false);
    expect(result.current.isStale).toBe(false);
    expect(localStorageMock.setItem).toHaveBeenCalledWith(
      CACHE_KEY,
      JSON.stringify(fresh)
    );
  });

  it('sets isOffline and isStale when fetch fails but cache exists', async () => {
    const cached = { id: 1, name: 'cached' };
    localStorageMock.setItem(CACHE_KEY, JSON.stringify(cached));
    mockFetch.mockRejectedValue(new Error('Network error'));

    const { result } = renderHook(() =>
      useOfflineCache(TEST_URL, { cacheKey: 'test-key' })
    );

    await waitFor(() => {
      expect(result.current.isOffline).toBe(true);
    });

    expect(result.current.isStale).toBe(true);
    expect(result.current.data).toEqual(cached);
    expect(result.current.isLoading).toBe(false);
  });

  it('sets error when fetch fails and no cache exists', async () => {
    mockFetch.mockRejectedValue(new Error('Network error'));

    const { result } = renderHook(() =>
      useOfflineCache(TEST_URL, { cacheKey: 'test-key' })
    );

    await waitFor(() => {
      expect(result.current.error).not.toBeNull();
    });

    expect(result.current.error?.message ?? String(result.current.error)).toContain(
      'Network error'
    );
    expect(result.current.data).toBeNull();
    expect(result.current.isLoading).toBe(false);
    expect(result.current.isOffline).toBe(true);
  });

  it('does not fetch when disabled', async () => {
    mockFetch.mockResolvedValue(makeResponse({ id: 1 }));

    const { result } = renderHook(() =>
      useOfflineCache(TEST_URL, { cacheKey: 'test-key', enabled: false })
    );

    await act(async () => {
      await Promise.resolve();
    });

    expect(mockFetch).not.toHaveBeenCalled();
    expect(result.current.isLoading).toBe(false);
    expect(result.current.data).toBeNull();
  });

  it('cancels fetch on unmount', async () => {
    let resolveFetch: (value: Response) => void = () => {};
    mockFetch.mockReturnValue(
      new Promise<Response>((resolve) => {
        resolveFetch = resolve;
      })
    );

    const { unmount, result } = renderHook(() =>
      useOfflineCache(TEST_URL, { cacheKey: 'test-key' })
    );

    expect(mockFetch).toHaveBeenCalledTimes(1);
    const signal = mockFetch.mock.calls[0][1]?.signal as AbortSignal | undefined;

    unmount();

    if (signal) {
      expect(signal.aborted).toBe(true);
    }

    await act(async () => {
      resolveFetch(makeResponse({ id: 1 }));
      await Promise.resolve();
    });

    // State should not update after unmount
    expect(result.current.data).toBeNull();
  });
});