import { renderHook, act } from '@testing-library/react';
import { useRealtimeUpdates } from '../useRealtimeUpdates';

// Mock socket.io-client
const mockSocket = {
  connected: false,
  on: jest.fn(),
  off: jest.fn(),
  emit: jest.fn(),
  disconnect: jest.fn(),
  connect: jest.fn(),
};

jest.mock('socket.io-client', () => ({
  io: jest.fn(() => mockSocket),
}));

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { io } = require('socket.io-client');

describe('useRealtimeUpdates', () => {
  const defaultOptions = {
    circleId: 'circle-123',
    userId: 'user-456',
    onUpdate: jest.fn(),
    onError: jest.fn(),
  };

  beforeEach(() => {
    jest.clearAllMocks();
    mockSocket.connected = false;
    mockSocket.on.mockImplementation(() => mockSocket);
    mockSocket.off.mockImplementation(() => mockSocket);
    mockSocket.emit.mockImplementation(() => mockSocket);
    mockSocket.disconnect.mockImplementation(() => mockSocket);
    mockSocket.connect.mockImplementation(() => mockSocket);
  });

  describe('initial state', () => {
    it('starts in a disconnected state', () => {
      const { result } = renderHook(() => useRealtimeUpdates(defaultOptions));

      expect(result.current.isConnected).toBe(false);
      expect(result.current.error).toBeNull();
    });

    it('exposes expected API surface', () => {
      const { result } = renderHook(() => useRealtimeUpdates(defaultOptions));

      expect(typeof result.current.isConnected).toBe('boolean');
      expect(result.current.error).toBeNull();
    });
  });

  describe('success path', () => {
    it('creates a socket connection on mount', () => {
      renderHook(() => useRealtimeUpdates(defaultOptions));

      expect(io).toHaveBeenCalledTimes(1);
    });

    it('subscribes to circle and user channels when connected', () => {
      const { result } = renderHook(() => useRealtimeUpdates(defaultOptions));

      const connectHandler = mockSocket.on.mock.calls.find(
        ([event]: [string]) => event === 'connect'
      )?.[1];

      expect(connectHandler).toBeDefined();

      act(() => {
        mockSocket.connected = true;
        connectHandler();
      });

      expect(mockSocket.emit).toHaveBeenCalledWith(
        'subscribe',
        expect.objectContaining({ circleId: defaultOptions.circleId })
      );
      expect(mockSocket.emit).toHaveBeenCalledWith(
        'subscribe',
        expect.objectContaining({ userId: defaultOptions.userId })
      );
      expect(result.current.isConnected).toBe(true);
    });

    it('invokes the onUpdate callback when an update event is received', () => {
      const onUpdate = jest.fn();
      renderHook(() => useRealtimeUpdates({ ...defaultOptions, onUpdate }));

      const updateHandler = mockSocket.on.mock.calls.find(
        ([event]: [string]) => event === 'update'
      )?.[1];

      expect(updateHandler).toBeDefined();

      const payload = { id: 'item-1', status: 'updated' };

      act(() => {
        updateHandler(payload);
      });

      expect(onUpdate).toHaveBeenCalledWith(payload);
    });

    it('clears error state when connection succeeds', () => {
      const { result } = renderHook(() => useRealtimeUpdates(defaultOptions));

      const errorHandler = mockSocket.on.mock.calls.find(
        ([event]: [string]) => event === 'connect_error'
      )?.[1];
      const connectHandler = mockSocket.on.mock.calls.find(
        ([event]: [string]) => event === 'connect'
      )?.[1];

      act(() => {
        errorHandler?.(new Error('connection failed'));
      });

      expect(result.current.error).toBeTruthy();

      act(() => {
        mockSocket.connected = true;
        connectHandler?.();
      });

      expect(result.current.error).toBeNull();
      expect(result.current.isConnected).toBe(true);
    });
  });

  describe('error path', () => {
    it('sets an error message when the socket emits an error', () => {
      const { result } = renderHook(() => useRealtimeUpdates(defaultOptions));

      const errorHandler = mockSocket.on.mock.calls.find(
        ([event]: [string]) => event === 'connect_error'
      )?.[1];

      expect(errorHandler).toBeDefined();

      act(() => {
        errorHandler(new Error('socket failure'));
      });

      expect(result.current.error).toBeTruthy();
      expect(result.current.isConnected).toBe(false);
    });

    it('invokes the onError callback when an error occurs', () => {
      const onError = jest.fn();
      renderHook(() => useRealtimeUpdates({ ...defaultOptions, onError }));

      const errorHandler = mockSocket.on.mock.calls.find(
        ([event]: [string]) => event === 'connect_error'
      )?.[1];

      const error = new Error('socket failure');

      act(() => {
        errorHandler(error);
      });

      expect(onError).toHaveBeenCalledWith(error);
    });

    it('handles disconnect events by marking the connection as lost', () => {
      const { result } = renderHook(() => useRealtimeUpdates(defaultOptions));

      const connectHandler = mockSocket.on.mock.calls.find(
        ([event]: [string]) => event === 'connect'
      )?.[1];
      const disconnectHandler = mockSocket.on.mock.calls.find(
        ([event]: [string]) => event === 'disconnect'
      )?.[1];

      act(() => {
        mockSocket.connected = true;
        connectHandler?.();
      });

      expect(result.current.isConnected).toBe(true);

      act(() => {
        mockSocket.connected = false;
        disconnectHandler?.('transport close');
      });

      expect(result.current.isConnected).toBe(false);
    });
  });

  describe('cleanup on unmount', () => {
    it('emits unsubscribe and disconnects the socket on unmount', () => {
      const { unmount } = renderHook(() => useRealtimeUpdates(defaultOptions));

      unmount();

      expect(mockSocket.emit).toHaveBeenCalledWith(
        'unsubscribe',
        expect.objectContaining({ circleId: defaultOptions.circleId })
      );
      expect(mockSocket.emit).toHaveBeenCalledWith(
        'unsubscribe',
        expect.objectContaining({ userId: defaultOptions.userId })
      );
      expect(mockSocket.disconnect).toHaveBeenCalled();
    });

    it('removes registered event listeners on unmount', () => {
      const { unmount } = renderHook(() => useRealtimeUpdates(defaultOptions));

      unmount();

      expect(mockSocket.off).toHaveBeenCalled();
    });
  });
});
describe("isAuthError (issue #405)", () => {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { isAuthError } = require("../useRealtimeUpdates");
  it("detects 401 / expired-token errors", () => {
    expect(isAuthError({ message: "Unauthorized" })).toBe(true);
    expect(isAuthError({ message: "xhr poll error", data: { status: 401 } })).toBe(true);
    expect(isAuthError({ message: "jwt expired" })).toBe(true);
    expect(isAuthError({ message: "timeout" })).toBe(false);
  });
});
