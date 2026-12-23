import { renderHook, act, waitFor } from '@testing-library/react';
import { useCirclesQuery } from '../useCirclesQuery';

// Mock useQueryInvalidation
const mockInvalidateQueries = jest.fn();

jest.mock('../useQueryInvalidation', () => ({
  useQueryInvalidation: () => ({
    invalidateQueries: mockInvalidateQueries,
  }),
}));

// Mock fetch globally
const mockFetch = jest.fn();
global.fetch = mockFetch as unknown as typeof fetch;

const mockCircles = [
  { id: '1', name: 'Circle One', description: 'First circle' },
  { id: '2', name: 'Circle Two', description: 'Second circle' },
];

describe('useCirclesQuery', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockFetch.mockReset();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('starts in a loading state with empty circles and no error', () => {
    // Keep the fetch pending so we can observe the initial state
    mockFetch.mockReturnValue(new Promise(() => {}));

    const { result } = renderHook(() => useCirclesQuery());

    expect(result.current.loading).toBe(true);
    expect(result.current.circles).toEqual([]);
    expect(result.current.error).toBeNull();
  });

  it('populates circles on a successful fetch', async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => mockCircles,
    });

    const { result } = renderHook(() => useCirclesQuery());

    await waitFor(() => {
      expect(result.current.loading).toBe(false);
    });

    expect(result.current.circles).toEqual(mockCircles);
    expect(result.current.error).toBeNull();
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it('sets an error message when the fetch fails', async () => {
    mockFetch.mockRejectedValue(new Error('Network failure'));

    const { result } = renderHook(() => useCirclesQuery());

    await waitFor(() => {
      expect(result.current.loading).toBe(false);
    });

    expect(result.current.error).toBe('Network failure');
    expect(result.current.circles).toEqual([]);
  });

  it('sets an error message when the response is not ok', async () => {
    mockFetch.mockResolvedValue({
      ok: false,
      status: 500,
      json: async () => ({ message: 'Server error' }),
    });

    const { result } = renderHook(() => useCirclesQuery());

    await waitFor(() => {
      expect(result.current.loading).toBe(false);
    });

    expect(result.current.error).toBeTruthy();
    expect(result.current.circles).toEqual([]);
  });

  it('refetches circles when refresh is called', async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => mockCircles,
    });

    const { result } = renderHook(() => useCirclesQuery());

    await waitFor(() => {
      expect(result.current.loading).toBe(false);
    });

    expect(mockFetch).toHaveBeenCalledTimes(1);

    const updatedCircles = [
      ...mockCircles,
      { id: '3', name: 'Circle Three', description: 'Third circle' },
    ];
    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => updatedCircles,
    });

    await act(async () => {
      await result.current.refresh();
    });

    await waitFor(() => {
      expect(result.current.circles).toEqual(updatedCircles);
    });

    expect(mockFetch).toHaveBeenCalledTimes(2);
    expect(result.current.loading).toBe(false);
  });

  it('invalidates queries after a successful fetch', async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => mockCircles,
    });

    const { result } = renderHook(() => useCirclesQuery());

    await waitFor(() => {
      expect(result.current.loading).toBe(false);
    });

    expect(mockInvalidateQueries).toHaveBeenCalled();
  });

  it('cancels an in-flight fetch on unmount', async () => {
    let resolveFetch: (value: unknown) => void = () => {};
    mockFetch.mockReturnValue(
      new Promise((resolve) => {
        resolveFetch = resolve;
      })
    );

    const { result, unmount } = renderHook(() => useCirclesQuery());

    expect(result.current.loading).toBe(true);

    unmount();

    // Resolve the fetch after unmount; it should not cause state updates
    await act(async () => {
      resolveFetch({
        ok: true,
        json: async () => mockCircles,
      });
      await Promise.resolve();
    });

    // No errors thrown and fetch was initiated once
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });
});