import { renderHook, act } from '@testing-library/react';
import { useSessionRefresh } from '../useSessionRefresh';

// Mock next-auth/react
const mockSignOut = jest.fn();
const mockUseSession = jest.fn();

jest.mock('next-auth/react', () => ({
  useSession: () => mockUseSession(),
  signOut: (...args: unknown[]) => mockSignOut(...args),
}));

// Mock the refresh token helper if the hook imports one
jest.mock('@/lib/auth/refreshToken', () => ({
  refreshAccessToken: jest.fn(),
}));

import { refreshAccessToken } from '@/lib/auth/refreshToken';

const mockedRefreshAccessToken = refreshAccessToken as jest.MockedFunction<
  typeof refreshAccessToken
>;

describe('useSessionRefresh', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    mockSignOut.mockResolvedValue(undefined);
  });

  afterEach(() => {
    jest.runOnlyPendingTimers();
    jest.useRealTimers();
  });

  it('returns null expiry when there is no session', () => {
    mockUseSession.mockReturnValue({
      data: null,
      status: 'unauthenticated',
      update: jest.fn(),
    });

    const { result } = renderHook(() => useSessionRefresh());

    expect(result.current.timeUntilExpiry).toBeNull();
    expect(mockSignOut).not.toHaveBeenCalled();
  });

  it('schedules a refresh timer and updates timeUntilExpiry on success', async () => {
    const expiresAt = new Date(Date.now() + 60 * 60 * 1000).toISOString();
    const update = jest.fn().mockResolvedValue(undefined);

    mockUseSession.mockReturnValue({
      data: {
        user: { id: 'user-1', email: 'test@example.com' },
        expires: expiresAt,
        accessToken: 'test-access-token',
        refreshToken: 'test-refresh-token',
      },
      status: 'authenticated',
      update,
    });

    mockedRefreshAccessToken.mockResolvedValue({
      accessToken: 'new-access-token',
      refreshToken: 'new-refresh-token',
      expiresAt: new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString(),
    } as never);

    const { result } = renderHook(() => useSessionRefresh());

    expect(result.current.timeUntilExpiry).not.toBeNull();
    expect(result.current.timeUntilExpiry).toBeGreaterThan(0);

    // Advance time to trigger the scheduled refresh
    await act(async () => {
      jest.advanceTimersByTime(55 * 60 * 1000);
      await Promise.resolve();
    });

    expect(mockedRefreshAccessToken).toHaveBeenCalled();
    expect(mockSignOut).not.toHaveBeenCalled();
  });

  it('calls signOut when RefreshTokenExpired error is thrown', async () => {
    const expiresAt = new Date(Date.now() + 60 * 60 * 1000).toISOString();

    mockUseSession.mockReturnValue({
      data: {
        user: { id: 'user-1', email: 'test@example.com' },
        expires: expiresAt,
        accessToken: 'test-access-token',
        refreshToken: 'test-refresh-token',
      },
      status: 'authenticated',
      update: jest.fn(),
    });

    const expiredError = new Error('RefreshTokenExpired');
    expiredError.name = 'RefreshTokenExpired';
    mockedRefreshAccessToken.mockRejectedValue(expiredError);

    renderHook(() => useSessionRefresh());

    await act(async () => {
      jest.advanceTimersByTime(55 * 60 * 1000);
      await Promise.resolve();
    });

    expect(mockedRefreshAccessToken).toHaveBeenCalled();
    expect(mockSignOut).toHaveBeenCalled();
  });

  it('clears timeout and interval on unmount', () => {
    const expiresAt = new Date(Date.now() + 60 * 60 * 1000).toISOString();

    mockUseSession.mockReturnValue({
      data: {
        user: { id: 'user-1', email: 'test@example.com' },
        expires: expiresAt,
        accessToken: 'test-access-token',
        refreshToken: 'test-refresh-token',
      },
      status: 'authenticated',
      update: jest.fn(),
    });

    const clearTimeoutSpy = jest.spyOn(global, 'clearTimeout');
    const clearIntervalSpy = jest.spyOn(global, 'clearInterval');

    const { unmount } = renderHook(() => useSessionRefresh());

    unmount();

    expect(clearTimeoutSpy).toHaveBeenCalled();
    expect(clearIntervalSpy).toHaveBeenCalled();

    clearTimeoutSpy.mockRestore();
    clearIntervalSpy.mockRestore();
  });
});