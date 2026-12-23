import { renderHook, act, waitFor } from '@testing-library/react';
import { useWalletMismatch } from '../useWalletMismatch';
import * as freighterApi from '@stellar/freighter-api';

jest.mock('@stellar/freighter-api', () => ({
  getPublicKey: jest.fn(),
}));

const mockedGetPublicKey = freighterApi.getPublicKey as jest.Mock;

describe('useWalletMismatch', () => {
  const walletAddress = 'GABC1234567890ABCDEFGHIJKLMNOPQRSTUVWXYZ1234567890ABCDEF';
  const otherAddress = 'GXYZ9876543210ZYXWVUTSRQPONMLKJIHGFEDCBA9876543210ZYXWVUTSRQ';

  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    mockedGetPublicKey.mockResolvedValue({ publicKey: walletAddress });
  });

  afterEach(() => {
    jest.runOnlyPendingTimers();
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('starts with no mismatch', () => {
    const { result } = renderHook(() =>
      useWalletMismatch({ walletAddress, network: 'TESTNET' })
    );

    expect(result.current.mismatchType).toBeNull();
    expect(result.current.isMismatch).toBe(false);
  });

  it('reports no mismatch when address and network match', async () => {
    const { result } = renderHook(() =>
      useWalletMismatch({ walletAddress, network: 'TESTNET' })
    );

    await act(async () => {
      await Promise.resolve();
    });

    expect(mockedGetPublicKey).toHaveBeenCalled();
    expect(result.current.mismatchType).toBeNull();
    expect(result.current.isMismatch).toBe(false);
  });

  it('sets mismatchType to address when the connected address differs', async () => {
    mockedGetPublicKey.mockResolvedValue({ publicKey: otherAddress });

    const { result } = renderHook(() =>
      useWalletMismatch({ walletAddress, network: 'TESTNET' })
    );

    await waitFor(() => {
      expect(result.current.mismatchType).toBe('address');
    });

    expect(result.current.isMismatch).toBe(true);
  });

  it('handles errors from getPublicKey gracefully', async () => {
    mockedGetPublicKey.mockRejectedValue(new Error('Freighter unavailable'));

    const { result } = renderHook(() =>
      useWalletMismatch({ walletAddress, network: 'TESTNET' })
    );

    await act(async () => {
      await Promise.resolve();
    });

    expect(result.current.mismatchType).toBeNull();
    expect(result.current.isMismatch).toBe(false);
  });

  it('allows dismissing a detected mismatch', async () => {
    mockedGetPublicKey.mockResolvedValue({ publicKey: otherAddress });

    const { result } = renderHook(() =>
      useWalletMismatch({ walletAddress, network: 'TESTNET' })
    );

    await waitFor(() => {
      expect(result.current.mismatchType).toBe('address');
    });

    act(() => {
      result.current.dismiss();
    });

    expect(result.current.mismatchType).toBeNull();
    expect(result.current.isMismatch).toBe(false);
  });

  it('clears the polling interval and visibility listener on unmount', async () => {
    const clearIntervalSpy = jest.spyOn(global, 'clearInterval');
    const removeEventListenerSpy = jest.spyOn(document, 'removeEventListener');

    const { unmount } = renderHook(() =>
      useWalletMismatch({ walletAddress, network: 'TESTNET' })
    );

    await act(async () => {
      await Promise.resolve();
    });

    unmount();

    expect(clearIntervalSpy).toHaveBeenCalled();
    expect(removeEventListenerSpy).toHaveBeenCalledWith(
      'visibilitychange',
      expect.any(Function)
    );
  });
});