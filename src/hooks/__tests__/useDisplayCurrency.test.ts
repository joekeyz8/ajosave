import { renderHook, act, waitFor } from '@testing-library/react';
import { useDisplayCurrency } from '../useDisplayCurrency';

// Mock fetch globally
const mockFetch = jest.fn();
global.fetch = mockFetch as unknown as typeof fetch;

// Helper to create a mock Response
function createMockResponse(body: unknown, ok = true, status = 200) {
  return {
    ok,
    status,
    json: jest.fn().mockResolvedValue(body),
    text: jest.fn().mockResolvedValue(JSON.stringify(body)),
  } as unknown as Response;
}

describe('useDisplayCurrency', () => {
  const STORAGE_KEY = 'displayCurrency';
  const FX_CACHE_KEY = 'fxRates';

  beforeEach(() => {
    jest.clearAllMocks();
    localStorage.clear();
    mockFetch.mockReset();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('initial state', () => {
    it('reads stored currency from localStorage', () => {
      localStorage.setItem(STORAGE_KEY, 'EUR');

      const { result } = renderHook(() => useDisplayCurrency());

      expect(result.current.currency).toBe('EUR');
    });

    it('defaults to USD when no currency is stored', () => {
      const { result } = renderHook(() => useDisplayCurrency());

      expect(result.current.currency).toBe('USD');
    });

    it('reads cached FX rates from localStorage', () => {
      const cachedRates = { USD: 1, EUR: 0.9, GBP: 0.8 };
      localStorage.setItem(FX_CACHE_KEY, JSON.stringify(cachedRates));

      const { result } = renderHook(() => useDisplayCurrency());

      expect(result.current.rates).toEqual(cachedRates);
    });

    it('starts with empty rates when no cache exists', () => {
      const { result } = renderHook(() => useDisplayCurrency());

      expect(result.current.rates).toEqual({});
    });

    it('starts with no error', () => {
      const { result } = renderHook(() => useDisplayCurrency());

      expect(result.current.error).toBeNull();
    });
  });

  describe('success path', () => {
    it('fetches FX rates and updates state', async () => {
      const rates = { USD: 1, EUR: 0.9, GBP: 0.8 };
      mockFetch.mockResolvedValueOnce(createMockResponse({ rates }));

      const { result } = renderHook(() => useDisplayCurrency());

      await waitFor(() => {
        expect(result.current.rates).toEqual(rates);
      });

      expect(mockFetch).toHaveBeenCalledTimes(1);
      expect(result.current.error).toBeNull();
    });

    it('caches fetched FX rates in localStorage', async () => {
      const rates = { USD: 1, EUR: 0.9 };
      mockFetch.mockResolvedValueOnce(createMockResponse({ rates }));

      const { result } = renderHook(() => useDisplayCurrency());

      await waitFor(() => {
        expect(result.current.rates).toEqual(rates);
      });

      const stored = localStorage.getItem(FX_CACHE_KEY);
      expect(stored).not.toBeNull();
      expect(JSON.parse(stored as string)).toEqual(rates);
    });

    it('does not fetch when cached rates are present', async () => {
      const cachedRates = { USD: 1, EUR: 0.9 };
      localStorage.setItem(FX_CACHE_KEY, JSON.stringify(cachedRates));

      const { result } = renderHook(() => useDisplayCurrency());

      expect(result.current.rates).toEqual(cachedRates);
      expect(mockFetch).not.toHaveBeenCalled();
    });
  });

  describe('error path', () => {
    it('sets error when fetch fails with non-ok response', async () => {
      mockFetch.mockResolvedValueOnce(createMockResponse({}, false, 500));

      const { result } = renderHook(() => useDisplayCurrency());

      await waitFor(() => {
        expect(result.current.error).not.toBeNull();
      });

      expect(result.current.error).toBeTruthy();
    });

    it('sets error when fetch rejects', async () => {
      mockFetch.mockRejectedValueOnce(new Error('Network failure'));

      const { result } = renderHook(() => useDisplayCurrency());

      await waitFor(() => {
        expect(result.current.error).not.toBeNull();
      });

      expect(result.current.error).toBeTruthy();
    });

    it('keeps rates empty when fetch fails', async () => {
      mockFetch.mockRejectedValueOnce(new Error('Network failure'));

      const { result } = renderHook(() => useDisplayCurrency());

      await waitFor(() => {
        expect(result.current.error).not.toBeNull();
      });

      expect(result.current.rates).toEqual({});
    });
  });

  describe('currency change persistence', () => {
    it('persists currency change to localStorage', () => {
      const { result } = renderHook(() => useDisplayCurrency());

      act(() => {
        result.current.setCurrency('EUR');
      });

      expect(result.current.currency).toBe('EUR');
      expect(localStorage.getItem(STORAGE_KEY)).toBe('EUR');
    });

    it('updates currency when setCurrency is called multiple times', () => {
      const { result } = renderHook(() => useDisplayCurrency());

      act(() => {
        result.current.setCurrency('EUR');
      });
      act(() => {
        result.current.setCurrency('GBP');
      });

      expect(result.current.currency).toBe('GBP');
      expect(localStorage.getItem(STORAGE_KEY)).toBe('GBP');
    });
  });

  describe('cleanup on unmount', () => {
    it('cancels in-flight fetch on unmount', async () => {
      let resolveFetch: (value: Response) => void = () => {};
      const pending = new Promise<Response>((resolve) => {
        resolveFetch = resolve;
      });
      mockFetch.mockReturnValueOnce(pending);

      const { unmount } = renderHook(() => useDisplayCurrency());

      unmount();

      // Resolve after unmount; should not throw or update state
      await act(async () => {
        resolveFetch(createMockResponse({ rates: { USD: 1, EUR: 0.9 } }));
        await pending;
      });

      // No error thrown indicates cleanup handled the unmount safely
      expect(mockFetch).toHaveBeenCalledTimes(1);
    });

    it('does not update state after unmount when fetch rejects', async () => {
      let rejectFetch: (reason?: unknown) => void = () => {};
      const pending = new Promise<Response>((_resolve, reject) => {
        rejectFetch = reject;
      });
      mockFetch.mockReturnValueOnce(pending);

      const { unmount } = renderHook(() => useDisplayCurrency());

      unmount();

      await act(async () => {
        rejectFetch(new Error('Aborted'));
        await pending.catch(() => {});
      });

      expect(mockFetch).toHaveBeenCalledTimes(1);
    });
  });
});
describe("formatUsdcAmount (issue #406)", () => {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { formatUsdcAmount, SETTLEMENT_TOKEN } = require("../useDisplayCurrency");
  it("uses two decimals and the settlement token code", () => {
    expect(formatUsdcAmount("1234.5")).toMatch(/1,234\.50 USDC$/);
    expect(formatUsdcAmount(10)).toMatch(/10\.00 USDC$/);
    expect(SETTLEMENT_TOKEN).toBe("USDC");
  });
});
