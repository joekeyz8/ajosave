import { renderHook, act } from '@testing-library/react';
import { useRealtimeReconnect } from '../useRealtimeReconnect';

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

describe('useRealtimeReconnect', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    localStorageMock.clear();
    jest.clearAllMocks();
  });

  afterEach(() => {
    jest.runOnlyPendingTimers();
    jest.useRealTimers();
  });

  it('starts in idle state with zero attempts', () => {
    const { result } = renderHook(() => useRealtimeReconnect());

    expect(result.current.status).toBe('idle');
    expect(result.current.attempts).toBe(0);
    expect(result.current.isConnected).toBe(false);
    expect(result.current.retryInSeconds).toBeNull();
  });

  it('sets connected state and persists lastConnectedAt on success', () => {
    const { result } = renderHook(() => useRealtimeReconnect());

    act(() => {
      result.current.setConnected(true);
    });

    expect(result.current.isConnected).toBe(true);
    expect(result.current.status).toBe('connected');
    expect(result.current.attempts).toBe(0);

    const stored = localStorageMock.getItem('realtime:lastConnectedAt');
    expect(stored).not.toBeNull();
    expect(Number.isNaN(Date.parse(stored as string))).toBe(false);
  });

  it('schedules reconnect with exponential backoff on disconnect', () => {
    const { result } = renderHook(() => useRealtimeReconnect());

    act(() => {
      result.current.setConnected(true);
    });
    expect(result.current.isConnected).toBe(true);

    act(() => {
      result.current.setConnected(false);
    });

    expect(result.current.isConnected).toBe(false);
    expect(result.current.status).toBe('reconnecting');
    expect(result.current.attempts).toBe(1);
    expect(result.current.retryInSeconds).toBeGreaterThan(0);

    const firstDelay = result.current.retryInSeconds as number;

    // Advance past the first retry window to trigger the next attempt
    act(() => {
      jest.advanceTimersByTime(firstDelay * 1000);
    });

    expect(result.current.attempts).toBe(2);
    expect(result.current.retryInSeconds).toBeGreaterThan(firstDelay);
  });

  it('sets failed status when max attempts are reached', () => {
    const { result } = renderHook(() =>
      useRealtimeReconnect({ maxAttempts: 3 })
    );

    act(() => {
      result.current.setConnected(true);
    });

    act(() => {
      result.current.setConnected(false);
    });

    // Drive through all retry attempts
    for (let i = 0; i < 10 && result.current.status !== 'failed'; i++) {
      const delay = result.current.retryInSeconds ?? 1;
      act(() => {
        jest.advanceTimersByTime(delay * 1000);
      });
    }

    expect(result.current.status).toBe('failed');
    expect(result.current.attempts).toBeGreaterThanOrEqual(3);
    expect(result.current.retryInSeconds).toBeNull();
  });

  it('resets attempts on manualReconnect', () => {
    const { result } = renderHook(() => useRealtimeReconnect());

    act(() => {
      result.current.setConnected(true);
    });
    act(() => {
      result.current.setConnected(false);
    });

    expect(result.current.attempts).toBe(1);

    act(() => {
      result.current.manualReconnect();
    });

    expect(result.current.attempts).toBe(0);
    expect(result.current.status).toBe('reconnecting');
    expect(result.current.retryInSeconds).toBeGreaterThan(0);
  });

  it('clears timers on unmount', () => {
    const clearTimeoutSpy = jest.spyOn(global, 'clearTimeout');

    const { result, unmount } = renderHook(() => useRealtimeReconnect());

    act(() => {
      result.current.setConnected(true);
    });
    act(() => {
      result.current.setConnected(false);
    });

    expect(result.current.retryInSeconds).not.toBeNull();

    unmount();

    expect(clearTimeoutSpy).toHaveBeenCalled();
    expect(jest.getTimerCount()).toBe(0);

    clearTimeoutSpy.mockRestore();
  });
});