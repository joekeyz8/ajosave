import { renderHook, act } from '@testing-library/react';
import { Capacitor } from '@capacitor/core';
import { PushNotifications } from '@capacitor/push-notifications';
import { usePushNotifications } from '../usePushNotifications';

jest.mock('@capacitor/core', () => ({
  Capacitor: {
    isNativePlatform: jest.fn(),
  },
}));

jest.mock('@capacitor/push-notifications', () => ({
  PushNotifications: {
    requestPermissions: jest.fn(),
    register: jest.fn(),
    addListener: jest.fn(),
    removeAllListeners: jest.fn(),
  },
}));

const mockIsNativePlatform = Capacitor.isNativePlatform as jest.Mock;
const mockRequestPermissions = PushNotifications.requestPermissions as jest.Mock;
const mockRegister = PushNotifications.register as jest.Mock;
const mockAddListener = PushNotifications.addListener as jest.Mock;
const mockRemoveAllListeners = PushNotifications.removeAllListeners as jest.Mock;

describe('usePushNotifications', () => {
  const originalConsoleError = console.error;

  beforeEach(() => {
    jest.clearAllMocks();
    mockIsNativePlatform.mockReturnValue(false);
    mockRequestPermissions.mockResolvedValue({ receive: 'granted' });
    mockRegister.mockResolvedValue(undefined);
    mockAddListener.mockImplementation(() => Promise.resolve({ remove: jest.fn() }));
    mockRemoveAllListeners.mockResolvedValue(undefined);
    console.error = jest.fn();
  });

  afterEach(() => {
    console.error = originalConsoleError;
  });

  it('is a no-op on web (Capacitor.isNativePlatform returns false)', async () => {
    mockIsNativePlatform.mockReturnValue(false);
    const onToken = jest.fn();

    const { unmount } = renderHook(() => usePushNotifications({ onToken }));

    await act(async () => {
      await Promise.resolve();
    });

    expect(mockRequestPermissions).not.toHaveBeenCalled();
    expect(mockRegister).not.toHaveBeenCalled();
    expect(mockAddListener).not.toHaveBeenCalled();
    expect(onToken).not.toHaveBeenCalled();

    unmount();

    expect(mockRemoveAllListeners).not.toHaveBeenCalled();
  });

  it('requests permissions, registers, adds listeners and invokes onToken on native success', async () => {
    mockIsNativePlatform.mockReturnValue(true);
    const onToken = jest.fn();
    const removeTokenListener = jest.fn();
    const removeErrorListener = jest.fn();
    const removeReceivedListener = jest.fn();

    const listeners: Record<string, (payload: any) => void> = {};

    mockAddListener.mockImplementation((event: string, callback: (payload: any) => void) => {
      listeners[event] = callback;
      if (event === 'registration') {
        return Promise.resolve({ remove: removeTokenListener });
      }
      if (event === 'registrationError') {
        return Promise.resolve({ remove: removeErrorListener });
      }
      return Promise.resolve({ remove: removeReceivedListener });
    });

    const { unmount } = renderHook(() => usePushNotifications({ onToken }));

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(mockRequestPermissions).toHaveBeenCalledTimes(1);
    expect(mockRegister).toHaveBeenCalledTimes(1);
    expect(mockAddListener).toHaveBeenCalledWith('registration', expect.any(Function));
    expect(mockAddListener).toHaveBeenCalledWith('registrationError', expect.any(Function));
    expect(mockAddListener).toHaveBeenCalledWith('pushNotificationReceived', expect.any(Function));

    await act(async () => {
      listeners.registration?.({ value: 'test-token' });
    });

    expect(onToken).toHaveBeenCalledWith('test-token');

    unmount();

    expect(mockRemoveAllListeners).toHaveBeenCalledTimes(1);
  });

  it('does not register when permission is denied', async () => {
    mockIsNativePlatform.mockReturnValue(true);
    mockRequestPermissions.mockResolvedValue({ receive: 'denied' });
    const onToken = jest.fn();

    const { unmount } = renderHook(() => usePushNotifications({ onToken }));

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(mockRequestPermissions).toHaveBeenCalledTimes(1);
    expect(mockRegister).not.toHaveBeenCalled();
    expect(mockAddListener).not.toHaveBeenCalled();
    expect(onToken).not.toHaveBeenCalled();

    unmount();

    expect(mockRemoveAllListeners).not.toHaveBeenCalled();
  });

  it('handles registration error without throwing', async () => {
    mockIsNativePlatform.mockReturnValue(true);
    const onToken = jest.fn();
    const listeners: Record<string, (payload: any) => void> = {};

    mockAddListener.mockImplementation((event: string, callback: (payload: any) => void) => {
      listeners[event] = callback;
      return Promise.resolve({ remove: jest.fn() });
    });

    const { unmount } = renderHook(() => usePushNotifications({ onToken }));

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    await act(async () => {
      listeners.registrationError?.({ error: 'registration failed' });
    });

    expect(onToken).not.toHaveBeenCalled();

    unmount();

    expect(mockRemoveAllListeners).toHaveBeenCalledTimes(1);
  });

  it('removes all listeners on unmount', async () => {
    mockIsNativePlatform.mockReturnValue(true);
    const onToken = jest.fn();

    const { unmount } = renderHook(() => usePushNotifications({ onToken }));

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(mockAddListener).toHaveBeenCalled();

    unmount();

    expect(mockRemoveAllListeners).toHaveBeenCalledTimes(1);
  });
});