import { renderHook, act } from '@testing-library/react';
import { useConfetti } from '../useConfetti';

describe('useConfetti', () => {
  const originalMatchMedia = window.matchMedia;
  const originalRequestAnimationFrame = window.requestAnimationFrame;
  const originalCancelAnimationFrame = window.cancelAnimationFrame;

  let mockContext: Record<string, jest.Mock>;
  let rafCallbacks: Array<FrameRequestCallback>;
  let rafId: number;
  let cancelAnimationFrameMock: jest.Mock;

  const createMockCanvas = () => {
    const canvas = document.createElement('canvas');
    canvas.width = 300;
    canvas.height = 150;
    mockContext = {
      clearRect: jest.fn(),
      fillRect: jest.fn(),
      beginPath: jest.fn(),
      arc: jest.fn(),
      fill: jest.fn(),
      save: jest.fn(),
      restore: jest.fn(),
      translate: jest.fn(),
      rotate: jest.fn(),
      scale: jest.fn(),
      moveTo: jest.fn(),
      lineTo: jest.fn(),
      stroke: jest.fn(),
      closePath: jest.fn(),
      fillStyle: '',
      globalAlpha: 1,
    } as unknown as Record<string, jest.Mock>;
    jest.spyOn(canvas, 'getContext').mockReturnValue(
      mockContext as unknown as CanvasRenderingContext2D
    );
    return canvas;
  };

  const mockMatchMedia = (reducedMotion: boolean) => {
    window.matchMedia = jest.fn().mockImplementation((query: string) => ({
      matches: reducedMotion && query === '(prefers-reduced-motion: reduce)',
      media: query,
      onchange: null,
      addListener: jest.fn(),
      removeListener: jest.fn(),
      addEventListener: jest.fn(),
      removeEventListener: jest.fn(),
      dispatchEvent: jest.fn(),
    }));
  };

  beforeEach(() => {
    rafCallbacks = [];
    rafId = 0;
    cancelAnimationFrameMock = jest.fn();

    window.requestAnimationFrame = jest.fn((cb: FrameRequestCallback) => {
      rafCallbacks.push(cb);
      rafId += 1;
      return rafId;
    });

    window.cancelAnimationFrame = cancelAnimationFrameMock;

    mockMatchMedia(false);
  });

  afterEach(() => {
    window.matchMedia = originalMatchMedia;
    window.requestAnimationFrame = originalRequestAnimationFrame;
    window.cancelAnimationFrame = originalCancelAnimationFrame;
    jest.restoreAllMocks();
  });

  it('returns initial state with a null canvas ref', () => {
    const { result } = renderHook(() => useConfetti());

    expect(result.current.canvasRef).toBeDefined();
    expect(result.current.canvasRef.current).toBeNull();
  });

  it('starts animation when canvas is present and reduced motion is not preferred', () => {
    const canvas = createMockCanvas();
    const { result } = renderHook(() => useConfetti());

    act(() => {
      result.current.canvasRef.current = canvas;
    });

    act(() => {
      result.current.fire();
    });

    expect(window.requestAnimationFrame).toHaveBeenCalled();
    expect(rafCallbacks.length).toBeGreaterThan(0);

    // Run a frame to ensure the animation loop draws to the canvas
    act(() => {
      const cb = rafCallbacks.shift();
      if (cb) cb(16);
    });

    expect(mockContext.clearRect).toHaveBeenCalled();
  });

  it('does not animate when reduced motion is preferred', () => {
    mockMatchMedia(true);
    const canvas = createMockCanvas();
    const { result } = renderHook(() => useConfetti());

    act(() => {
      result.current.canvasRef.current = canvas;
    });

    act(() => {
      result.current.fire();
    });

    expect(window.requestAnimationFrame).not.toHaveBeenCalled();
    expect(mockContext.clearRect).not.toHaveBeenCalled();
  });

  it('cancels the animation frame on unmount', () => {
    const canvas = createMockCanvas();
    const { result, unmount } = renderHook(() => useConfetti());

    act(() => {
      result.current.canvasRef.current = canvas;
    });

    act(() => {
      result.current.fire();
    });

    expect(window.requestAnimationFrame).toHaveBeenCalled();

    unmount();

    expect(cancelAnimationFrameMock).toHaveBeenCalled();
  });

  it('does not throw when firing without a canvas', () => {
    const { result } = renderHook(() => useConfetti());

    expect(() => {
      act(() => {
        result.current.fire();
      });
    }).not.toThrow();

    expect(window.requestAnimationFrame).not.toHaveBeenCalled();
  });
});