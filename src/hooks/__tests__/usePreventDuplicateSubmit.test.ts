import { renderHook, act } from '@testing-library/react';
import { usePreventDuplicateSubmit } from '../usePreventDuplicateSubmit';

describe('usePreventDuplicateSubmit', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.clearAllMocks();
  });

  it('initializes with a generated idempotency key and not submitting', () => {
    const { result } = renderHook(() => usePreventDuplicateSubmit());

    expect(result.current.isSubmitting).toBe(false);
    expect(typeof result.current.idempotencyKey).toBe('string');
    expect(result.current.idempotencyKey.length).toBeGreaterThan(0);
  });

  it('generates a unique idempotency key per hook instance', () => {
    const { result: first } = renderHook(() => usePreventDuplicateSubmit());
    const { result: second } = renderHook(() => usePreventDuplicateSubmit());

    expect(first.current.idempotencyKey).not.toBe(second.current.idempotencyKey);
  });

  it('calls submitFn once, rotates the key, and invokes onSuccess on success', async () => {
    const submitFn = jest.fn().mockResolvedValue('ok');
    const onSuccess = jest.fn();
    const onError = jest.fn();

    const { result } = renderHook(() =>
      usePreventDuplicateSubmit({ submitFn, onSuccess, onError })
    );

    const initialKey = result.current.idempotencyKey;

    await act(async () => {
      await result.current.submit();
    });

    expect(submitFn).toHaveBeenCalledTimes(1);
    expect(onSuccess).toHaveBeenCalledTimes(1);
    expect(onSuccess).toHaveBeenCalledWith('ok');
    expect(onError).not.toHaveBeenCalled();
    expect(result.current.isSubmitting).toBe(false);
    expect(result.current.idempotencyKey).not.toBe(initialKey);
  });

  it('blocks duplicate submissions while a submission is in flight', async () => {
    let resolveSubmit: (value: unknown) => void = () => {};
    const submitFn = jest.fn(
      () =>
        new Promise((resolve) => {
          resolveSubmit = resolve;
        })
    );

    const { result } = renderHook(() => usePreventDuplicateSubmit({ submitFn }));

    let firstCall: Promise<unknown>;
    act(() => {
      firstCall = result.current.submit();
    });

    expect(result.current.isSubmitting).toBe(true);

    await act(async () => {
      await result.current.submit();
    });

    expect(submitFn).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveSubmit('done');
      await firstCall;
    });

    expect(result.current.isSubmitting).toBe(false);
  });

  it('blocks duplicate submissions during the cooldown period', async () => {
    const submitFn = jest.fn().mockResolvedValue('ok');

    const { result } = renderHook(() =>
      usePreventDuplicateSubmit({ submitFn, cooldownMs: 1000 })
    );

    await act(async () => {
      await result.current.submit();
    });

    expect(submitFn).toHaveBeenCalledTimes(1);

    await act(async () => {
      await result.current.submit();
    });

    expect(submitFn).toHaveBeenCalledTimes(1);

    await act(async () => {
      jest.advanceTimersByTime(1000);
    });

    await act(async () => {
      await result.current.submit();
    });

    expect(submitFn).toHaveBeenCalledTimes(2);
  });

  it('removes the key and invokes onError on failure so retry is allowed', async () => {
    const error = new Error('boom');
    const submitFn = jest.fn().mockRejectedValue(error);
    const onSuccess = jest.fn();
    const onError = jest.fn();

    const { result } = renderHook(() =>
      usePreventDuplicateSubmit({ submitFn, onSuccess, onError })
    );

    const initialKey = result.current.idempotencyKey;

    await act(async () => {
      await result.current.submit();
    });

    expect(submitFn).toHaveBeenCalledTimes(1);
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError).toHaveBeenCalledWith(error);
    expect(onSuccess).not.toHaveBeenCalled();
    expect(result.current.isSubmitting).toBe(false);
    expect(result.current.idempotencyKey).not.toBe(initialKey);

    submitFn.mockResolvedValueOnce('retried');

    await act(async () => {
      await result.current.submit();
    });

    expect(submitFn).toHaveBeenCalledTimes(2);
    expect(onSuccess).toHaveBeenCalledWith('retried');
  });

  it('cleans up timers on unmount', async () => {
    const submitFn = jest.fn().mockResolvedValue('ok');

    const { result, unmount } = renderHook(() =>
      usePreventDuplicateSubmit({ submitFn, cooldownMs: 1000 })
    );

    await act(async () => {
      await result.current.submit();
    });

    expect(submitFn).toHaveBeenCalledTimes(1);

    unmount();

    expect(jest.getTimerCount()).toBe(0);
  });
});