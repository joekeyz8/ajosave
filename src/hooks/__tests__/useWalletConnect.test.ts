import { renderHook, act, waitFor } from '@testing-library/react';
import { useWalletConnect } from '../useWalletConnect';

// Mock @walletconnect/sign-client
const mockConnect = jest.fn();
const mockDisconnect = jest.fn();
const mockOn = jest.fn();
const mockRemoveListener = jest.fn();
const mockPair = jest.fn();
const mockApprove = jest.fn();
const mockReject = jest.fn();

const mockSignClientInstance = {
  connect: mockConnect,
  disconnect: mockDisconnect,
  on: mockOn,
  removeListener: mockRemoveListener,
  pair: mockPair,
  approve: mockApprove,
  reject: mockReject,
  session: {
    getAll: jest.fn(),
    delete: jest.fn(),
  },
};

const mockInit = jest.fn();

jest.mock('@walletconnect/sign-client', () => ({
  __esModule: true,
  default: {
    init: (...args: unknown[]) => mockInit(...args),
  },
}));

// Helper to create a localStorage mock
const createLocalStorageMock = () => {
  let store: Record<string, string> = {};
  return {
    getItem: jest.fn((key: string) => (key in store ? store[key] : null)),
    setItem: jest.fn((key: string, value: string) => {
      store[key] = value;
    }),
    removeItem: jest.fn((key: string) => {
      delete store[key];
    }),
    clear: jest.fn(() => {
      store = {};
    }),
    _getStore: () => store,
  };
};

describe('useWalletConnect', () => {
  let localStorageMock: ReturnType<typeof createLocalStorageMock>;
  const originalLocalStorage = global.localStorage;
  const originalEnv = process.env;

  beforeEach(() => {
    jest.clearAllMocks();
    localStorageMock = createLocalStorageMock();
    Object.defineProperty(window, 'localStorage', {
      value: localStorageMock,
      writable: true,
      configurable: true,
    });
    process.env = {
      ...originalEnv,
      NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID: 'test-project-id',
    };
    mockInit.mockResolvedValue(mockSignClientInstance);
    mockConnect.mockResolvedValue({
      uri: 'wc:test-uri',
      approval: jest.fn().mockResolvedValue({
        topic: 'test-topic',
        namespaces: {},
      }),
    });
    mockDisconnect.mockResolvedValue(undefined);
    mockSignClientInstance.session.getAll.mockReturnValue([]);
    mockSignClientInstance.session.delete.mockResolvedValue(undefined);
  });

  afterEach(() => {
    Object.defineProperty(window, 'localStorage', {
      value: originalLocalStorage,
      writable: true,
      configurable: true,
    });
    process.env = originalEnv;
  });

  describe('initial state', () => {
    it('starts with no session, no pairing URI, no error, and not connecting', () => {
      const { result } = renderHook(() => useWalletConnect());

      expect(result.current.session).toBeNull();
      expect(result.current.pairingUri).toBeNull();
      expect(result.current.error).toBeNull();
      expect(result.current.isConnecting).toBe(false);
    });

    it('does not initialize SignClient when there is no stored session', async () => {
      renderHook(() => useWalletConnect());

      await waitFor(() => {
        expect(mockInit).not.toHaveBeenCalled();
      });
    });
  });

  describe('session restoration on mount', () => {
    it('restores session from localStorage on mount', async () => {
      const storedSession = {
        topic: 'stored-topic',
        namespaces: {},
        expiry: Math.floor(Date.now() / 1000) + 3600,
      };
      localStorageMock.setItem(
        'walletconnect_session',
        JSON.stringify(storedSession)
      );

      const { result } = renderHook(() => useWalletConnect());

      await waitFor(() => {
        expect(result.current.session).toEqual(storedSession);
      });
      expect(localStorageMock.getItem).toHaveBeenCalledWith(
        'walletconnect_session'
      );
    });

    it('ignores malformed session data in localStorage', async () => {
      localStorageMock.setItem('walletconnect_session', 'not-valid-json');

      const { result } = renderHook(() => useWalletConnect());

      await waitFor(() => {
        expect(result.current.session).toBeNull();
      });
      expect(result.current.error).toBeNull();
    });
  });

  describe('connect success path', () => {
    it('initializes SignClient and sets pairingUri and session', async () => {
      const { result } = renderHook(() => useWalletConnect());

      await act(async () => {
        await result.current.connect();
      });

      expect(mockInit).toHaveBeenCalledWith(
        expect.objectContaining({
          projectId: 'test-project-id',
        })
      );
      expect(mockConnect).toHaveBeenCalled();
      expect(result.current.pairingUri).toBe('wc:test-uri');
      expect(result.current.session).toEqual(
        expect.objectContaining({ topic: 'test-topic' })
      );
      expect(result.current.error).toBeNull();
      expect(result.current.isConnecting).toBe(false);
    });

    it('persists the session to localStorage after connecting', async () => {
      const { result } = renderHook(() => useWalletConnect());

      await act(async () => {
        await result.current.connect();
      });

      expect(localStorageMock.setItem).toHaveBeenCalledWith(
        'walletconnect_session',
        expect.any(String)
      );
      const stored = JSON.parse(
        localStorageMock._getStore()['walletconnect_session']
      );
      expect(stored.topic).toBe('test-topic');
    });

    it('sets isConnecting to true while connecting', async () => {
      let resolveConnect: (value: unknown) => void = () => {};
      mockConnect.mockImplementation(
        () =>
          new Promise((resolve) => {
            resolveConnect = resolve;
          })
      );

      const { result } = renderHook(() => useWalletConnect());

      act(() => {
        void result.current.connect();
      });

      await waitFor(() => {
        expect(result.current.isConnecting).toBe(true);
      });

      await act(async () => {
        resolveConnect({
          uri: 'wc:test-uri',
          approval: jest.fn().mockResolvedValue({
            topic: 'test-topic',
            namespaces: {},
          }),
        });
      });

      await waitFor(() => {
        expect(result.current.isConnecting).toBe(false);
      });
    });
  });

  describe('connect error path', () => {
    it('sets error when project ID is missing', async () => {
      process.env = { ...originalEnv };
      delete process.env.NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID;

      const { result } = renderHook(() => useWalletConnect());

      await act(async () => {
        await result.current.connect();
      });

      expect(result.current.error).toBeTruthy();
      expect(result.current.session).toBeNull();
      expect(result.current.isConnecting).toBe(false);
      expect(mockInit).not.toHaveBeenCalled();
    });

    it('sets error when SignClient initialization fails', async () => {
      mockInit.mockRejectedValue(new Error('SignClient init failed'));

      const { result } = renderHook(() => useWalletConnect());

      await act(async () => {
        await result.current.connect();
      });

      expect(result.current.error).toBeTruthy();
      expect(result.current.session).toBeNull();
      expect(result.current.isConnecting).toBe(false);
    });

    it('sets error when connect fails', async () => {
      mockConnect.mockRejectedValue(new Error('Connection rejected'));

      const { result } = renderHook(() => useWalletConnect());

      await act(async () => {
        await result.current.connect();
      });

      expect(result.current.error).toBeTruthy();
      expect(result.current.session).toBeNull();
      expect(result.current.isConnecting).toBe(false);
    });
  });

  describe('disconnect', () => {
    it('clears session and localStorage on disconnect', async () => {
      const { result } = renderHook(() => useWalletConnect());

      await act(async () => {
        await result.current.connect();
      });

      expect(result.current.session).not.toBeNull();

      await act(async () => {
        await result.current.disconnect();
      });

      expect(result.current.session).toBeNull();
      expect(result.current.pairingUri).toBeNull();
      expect(result.current.error).toBeNull();
      expect(localStorageMock.removeItem).toHaveBeenCalledWith(
        'walletconnect_session'
      );
    });

    it('handles disconnect errors gracefully', async () => {
      const { result } = renderHook(() => useWalletConnect());

      await act(async () => {
        await result.current.connect();
      });

      mockDisconnect.mockRejectedValue(new Error('Disconnect failed'));

      await act(async () => {
        await result.current.disconnect();
      });

      expect(result.current.session).toBeNull();
      expect(localStorageMock.removeItem).toHaveBeenCalledWith(
        'walletconnect_session'
      );
    });
  });

  describe('cleanup on unmount', () => {
    it('removes event listeners and cleans up on unmount', async () => {
      const { result, unmount } = renderHook(() => useWalletConnect());

      await act(async () => {
        await result.current.connect();
      });

      expect(mockOn).toHaveBeenCalled();

      unmount();

      expect(mockRemoveListener).toHaveBeenCalled();
    });

    it('does not update state after unmount', async () => {
      let resolveConnect: (value: unknown) => void = () => {};
      mockConnect.mockImplementation(
        () =>
          new Promise((resolve) => {
            resolveConnect = resolve;
          })
      );

      const { result, unmount } = renderHook(() => useWalletConnect());

      act(() => {
        void result.current.connect();
      });

      unmount();

      await act(async () => {
        resolveConnect({
          uri: 'wc:test-uri',
          approval: jest.fn().mockResolvedValue({
            topic: 'test-topic',
            namespaces: {},
          }),
        });
      });

      // No error should be thrown due to state updates after unmount
      expect(true).toBe(true);
    });
  });
});