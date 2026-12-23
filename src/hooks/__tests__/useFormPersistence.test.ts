import { renderHook, act } from '@testing-library/react';
import { useFormPersistence } from '../useFormPersistence';

// Mock react-hook-form's UseFormReturn shape
interface MockFormValues {
  name: string;
  email: string;
}

const createMockForm = (initialValues: MockFormValues = { name: '', email: '' }) => {
  let values = { ...initialValues };
  const setValue = jest.fn((field: keyof MockFormValues, value: string) => {
    values = { ...values, [field]: value };
  });
  const reset = jest.fn((newValues?: MockFormValues) => {
    if (newValues) {
      values = { ...newValues };
    }
  });
  const getValues = jest.fn(() => values);
  const watch = jest.fn(() => values);

  return {
    control: {} as never,
    getValues,
    setValue,
    reset,
    watch,
    formState: { errors: {}, isDirty: false, isValid: true },
  };
};

describe('useFormPersistence', () => {
  const storageKey = 'test-form-key';

  beforeEach(() => {
    sessionStorage.clear();
    jest.clearAllMocks();
  });

  afterEach(() => {
    sessionStorage.clear();
  });

  it('initializes with hasDraft false when no draft exists', () => {
    const form = createMockForm();

    const { result } = renderHook(() =>
      useFormPersistence({
        form,
        storageKey,
      })
    );

    expect(result.current.hasDraft).toBe(false);
    expect(typeof result.current.restoreDraft).toBe('function');
    expect(typeof result.current.clearPersistedForm).toBe('function');
  });

  it('persists form values to sessionStorage on change', () => {
    const form = createMockForm();

    const { result } = renderHook(() =>
      useFormPersistence({
        form,
        storageKey,
      })
    );

    act(() => {
      form.setValue('name', 'Jane Doe');
      form.setValue('email', 'jane@example.com');
      result.current.persistForm?.();
    });

    const stored = sessionStorage.getItem(storageKey);
    expect(stored).not.toBeNull();
    const parsed = JSON.parse(stored as string);
    expect(parsed).toEqual({ name: 'Jane Doe', email: 'jane@example.com' });
  });

  it('restores persisted values automatically when autoRestore is true', () => {
    const persisted = { name: 'Auto Restore', email: 'auto@example.com' };
    sessionStorage.setItem(storageKey, JSON.stringify(persisted));

    const form = createMockForm();

    const { result } = renderHook(() =>
      useFormPersistence({
        form,
        storageKey,
        autoRestore: true,
      })
    );

    expect(form.reset).toHaveBeenCalledWith(persisted);
    expect(result.current.hasDraft).toBe(true);
  });

  it('exposes hasDraft and restoreDraft when autoRestore is false', () => {
    const persisted = { name: 'Deferred', email: 'deferred@example.com' };
    sessionStorage.setItem(storageKey, JSON.stringify(persisted));

    const form = createMockForm();

    const { result } = renderHook(() =>
      useFormPersistence({
        form,
        storageKey,
        autoRestore: false,
      })
    );

    expect(result.current.hasDraft).toBe(true);
    expect(form.reset).not.toHaveBeenCalled();

    act(() => {
      result.current.restoreDraft();
    });

    expect(form.reset).toHaveBeenCalledWith(persisted);
  });

  it('clears persisted form data from sessionStorage', () => {
    sessionStorage.setItem(storageKey, JSON.stringify({ name: 'To Clear' }));

    const form = createMockForm();

    const { result } = renderHook(() =>
      useFormPersistence({
        form,
        storageKey,
        autoRestore: false,
      })
    );

    expect(result.current.hasDraft).toBe(true);

    act(() => {
      result.current.clearPersistedForm();
    });

    expect(sessionStorage.getItem(storageKey)).toBeNull();
    expect(result.current.hasDraft).toBe(false);
  });

  it('handles corrupted sessionStorage data gracefully', () => {
    sessionStorage.setItem(storageKey, '{not valid json');

    const form = createMockForm();

    const { result } = renderHook(() =>
      useFormPersistence({
        form,
        storageKey,
        autoRestore: true,
      })
    );

    expect(result.current.hasDraft).toBe(false);
    expect(form.reset).not.toHaveBeenCalled();
  });

  it('cleans up on unmount without throwing', () => {
    const form = createMockForm();

    const { unmount } = renderHook(() =>
      useFormPersistence({
        form,
        storageKey,
      })
    );

    expect(() => unmount()).not.toThrow();
  });
});