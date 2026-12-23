import { renderHook, act, waitFor } from '@testing-library/react';
import { useFreighterWallet } from '../useFreighterWallet';

// Mock @stellar/freighter-api
const mockIsConnected = jest.fn();
const mockGetPublicKey = jest.fn();
const mockGetNetwork = jest.fn();
const mockSetAllowed = jest.fn();

jest.mock('@stellar/freighter-api', () => ({
  isConnected: (...args: unknown[]) => mockIsConnected(...args),
  getPublicKey: (...args: unknown[]) => mockGetPublicKey(...args),
  getNetwork: (...args: unknown[]) => mockGetNetwork(...args),
  setAllowed: (...args: unknown[]) => mockSetAllowed(...args),
}));

describe('useFreighterWallet', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.runOnlyPendingTimers();
    jest.useRealTimers();
  });

  describe('initial state', () => {
    it('starts in not_installed status with no public key', () => {
      const { result } = renderHook(() => useFreighterWallet());

      expect(result.current.status).toBe('not_installed');
      expect(result.current.publicKey).toBeNull();
      expect(result.current.error).toBeNull();
    });

    it('exposes a connect function', () => {
      const { result } = renderHook(() => useFreighterWallet());

      expect(typeof result.current.connect).toBe('function');
    });
  });

  describe('success path', () => {
    it('connects and sets connected status and public key', async () => {
      mockIsConnected.mockResolvedValue({ isConnected: true });
      mockSetAllowed.mockResolvedValue({ isAllowed: true });
      mockGetPublicKey.mockResolvedValue({ publicKey: 'GABC123PUBLICKEY' });
      mockGetNetwork.mockResolvedValue({ network: 'TESTNET' });

      const { result } = renderHook(() => useFreighterWallet());

      await act(async () => {
        await result.current.connect();
      });

      await waitFor(() => {
        expect(result.current.status).toBe('connected');
      });

      expect(result.current.publicKey).toBe('GABC123PUBLICKEY');
      expect(result.current.error).toBeNull();
    });
  });

  describe('error paths', () => {
    it('handles timeout error', async () => {
      mockIsConnected.mockImplementation(
        () =>
          new Promise((resolve) => {
            setTimeout(() => resolve({ isConnected: true }), 10000);
          }),
      );

      const { result } = renderHook(() => useFreighterWallet());

      const connectPromise = act(async () => {
        await result.current.connect();
      });

      // Advance past the hook's timeout threshold
      await act(async () => {
        jest.advanceTimersByTime(10000);
      });

      await connectPromise;

      await waitFor(() => {
        expect(result.current.status).toBe('error');
      });

      expect(result.current.error).toMatch(/timeout|timed out/i);
      expect(result.current.publicKey).toBeNull();
    });

    it('handles wrong network error', async () => {
      mockIsConnected.mockResolvedValue({ isConnected: true });
      mockSetAllowed.mockResolvedValue({ isAllowed: true });
      mockGetPublicKey.mockResolvedValue({ publicKey: 'GABC123PUBLICKEY' });
      mockGetNetwork.mockResolvedValue({ network: 'PUBLIC' });

      const { result } = renderHook(() => useFreighterWallet());

      await act(async () => {
        await result.current.connect();
      });

      await waitFor(() => {
        expect(result.current.status).toBe('error');
      });

      expect(result.current.error).toMatch(/network/i);
    });

    it('handles unexpected error', async () => {
      mockIsConnected.mockRejectedValue(new Error('Unexpected failure'));

      const { result } = renderHook(() => useFreighterWallet());

      await act(async () => {
        await result.current.connect();
      });

      await waitFor(() => {
        expect(result.current.status).toBe('error');
      });

      expect(result.current.error).toMatch(/unexpected failure/i);
      expect(result.current.publicKey).toBeNull();
    });
  });

  describe('disconnect', () => {
    it('resets state on disconnect', async () => {
      mockIsConnected.mockResolvedValue({ isConnected: true });
      mockSetAllowed.mockResolvedValue({ isAllowed: true });
      mockGetPublicKey.mockResolvedValue({ publicKey: 'GABC123PUBLICKEY' });
      mockGetNetwork.mockResolvedValue({ network: 'TESTNET' });

      const { result } = renderHook(() => useFreighterWallet());

      await act(async () => {
        await result.current.connect();
      });

      await waitFor(() => {
        expect(result.current.status).toBe('connected');
      });

      act(() => {
        result.current.disconnect();
      });

      expect(result.current.status).toBe('not_installed');
      expect(result.current.publicKey).toBeNull();
      expect(result.current.error).toBeNull();
    });
  });

  describe('cleanup on unmount', () => {
    it('clears pending timeout on unmount', async () => {
      const clearTimeoutSpy = jest.spyOn(global, 'clearTimeout');

      mockIsConnected.mockImplementation(
        () =>
          new Promise((resolve) => {
            setTimeout(() => resolve({ isConnected: true }), 10000);
          }),
      );

      const { result, unmount } = renderHook(() => useFreighterWallet());

      act(() => {
        void result.current.connect();
      });

      unmount();

      expect(clearTimeoutSpy).toHaveBeenCalled();

      clearTimeoutSpy.mockRestore();
    });
  });
});