import { renderHook, act } from '@testing-library/react';
import { usePagination } from '../usePagination';

describe('usePagination', () => {
  const items = Array.from({ length: 25 }, (_, i) => i + 1);

  describe('initial state', () => {
    it('starts on page 1 with the default page size', () => {
      const { result } = renderHook(() => usePagination(items));

      expect(result.current.currentPage).toBe(1);
      expect(result.current.pageSize).toBe(10);
      expect(result.current.totalPages).toBe(3);
      expect(result.current.totalItems).toBe(25);
      expect(result.current.paginatedItems).toEqual(items.slice(0, 10));
    });

    it('respects a custom initial page size', () => {
      const { result } = renderHook(() =>
        usePagination(items, { initialPageSize: 5 })
      );

      expect(result.current.pageSize).toBe(5);
      expect(result.current.totalPages).toBe(5);
      expect(result.current.paginatedItems).toEqual(items.slice(0, 5));
    });

    it('handles an empty list', () => {
      const { result } = renderHook(() => usePagination([]));

      expect(result.current.currentPage).toBe(1);
      expect(result.current.totalPages).toBe(1);
      expect(result.current.totalItems).toBe(0);
      expect(result.current.paginatedItems).toEqual([]);
    });

    it('handles a list smaller than the page size', () => {
      const small = [1, 2, 3];
      const { result } = renderHook(() => usePagination(small));

      expect(result.current.totalPages).toBe(1);
      expect(result.current.paginatedItems).toEqual(small);
    });
  });

  describe('navigation', () => {
    it('goToPage moves to the requested page', () => {
      const { result } = renderHook(() => usePagination(items));

      act(() => {
        result.current.goToPage(2);
      });

      expect(result.current.currentPage).toBe(2);
      expect(result.current.paginatedItems).toEqual(items.slice(10, 20));
    });

    it('goToPage clamps values below 1', () => {
      const { result } = renderHook(() => usePagination(items));

      act(() => {
        result.current.goToPage(0);
      });
      expect(result.current.currentPage).toBe(1);

      act(() => {
        result.current.goToPage(-5);
      });
      expect(result.current.currentPage).toBe(1);
    });

    it('goToPage clamps values above totalPages', () => {
      const { result } = renderHook(() => usePagination(items));

      act(() => {
        result.current.goToPage(99);
      });

      expect(result.current.currentPage).toBe(3);
      expect(result.current.paginatedItems).toEqual(items.slice(20, 25));
    });

    it('nextPage advances one page and stops at the last page', () => {
      const { result } = renderHook(() => usePagination(items));

      act(() => {
        result.current.nextPage();
      });
      expect(result.current.currentPage).toBe(2);

      act(() => {
        result.current.nextPage();
      });
      expect(result.current.currentPage).toBe(3);

      act(() => {
        result.current.nextPage();
      });
      expect(result.current.currentPage).toBe(3);
    });

    it('prevPage goes back one page and stops at page 1', () => {
      const { result } = renderHook(() => usePagination(items));

      act(() => {
        result.current.goToPage(3);
      });
      expect(result.current.currentPage).toBe(3);

      act(() => {
        result.current.prevPage();
      });
      expect(result.current.currentPage).toBe(2);

      act(() => {
        result.current.prevPage();
      });
      expect(result.current.currentPage).toBe(1);

      act(() => {
        result.current.prevPage();
      });
      expect(result.current.currentPage).toBe(1);
    });

    it('exposes hasNextPage and hasPrevPage flags', () => {
      const { result } = renderHook(() => usePagination(items));

      expect(result.current.hasNextPage).toBe(true);
      expect(result.current.hasPrevPage).toBe(false);

      act(() => {
        result.current.goToPage(3);
      });

      expect(result.current.hasNextPage).toBe(false);
      expect(result.current.hasPrevPage).toBe(true);
    });
  });

  describe('setPageSize', () => {
    it('updates the page size and recalculates total pages', () => {
      const { result } = renderHook(() => usePagination(items));

      act(() => {
        result.current.setPageSize(5);
      });

      expect(result.current.pageSize).toBe(5);
      expect(result.current.totalPages).toBe(5);
      expect(result.current.paginatedItems).toEqual(items.slice(0, 5));
    });

    it('resets the current page to 1', () => {
      const { result } = renderHook(() => usePagination(items));

      act(() => {
        result.current.goToPage(3);
      });
      expect(result.current.currentPage).toBe(3);

      act(() => {
        result.current.setPageSize(5);
      });

      expect(result.current.currentPage).toBe(1);
      expect(result.current.paginatedItems).toEqual(items.slice(0, 5));
    });
  });

  describe('when items change', () => {
    it('updates the paginated slice when items are replaced', () => {
      const { result, rerender } = renderHook(
        ({ data }) => usePagination(data),
        { initialProps: { data: items } }
      );

      expect(result.current.paginatedItems).toEqual(items.slice(0, 10));

      const nextItems = Array.from({ length: 12 }, (_, i) => i + 100);
      rerender({ data: nextItems });

      expect(result.current.totalItems).toBe(12);
      expect(result.current.totalPages).toBe(2);
      expect(result.current.paginatedItems).toEqual(nextItems.slice(0, 10));
    });

    it('clamps the current page when the list shrinks', () => {
      const { result, rerender } = renderHook(
        ({ data }) => usePagination(data),
        { initialProps: { data: items } }
      );

      act(() => {
        result.current.goToPage(3);
      });
      expect(result.current.currentPage).toBe(3);

      const shorter = items.slice(0, 10);
      rerender({ data: shorter });

      expect(result.current.totalPages).toBe(1);
      expect(result.current.currentPage).toBe(1);
      expect(result.current.paginatedItems).toEqual(shorter);
    });

    it('handles items becoming empty', () => {
      const { result, rerender } = renderHook(
        ({ data }) => usePagination(data),
        { initialProps: { data: items } }
      );

      act(() => {
        result.current.goToPage(2);
      });

      rerender({ data: [] });

      expect(result.current.totalItems).toBe(0);
      expect(result.current.totalPages).toBe(1);
      expect(result.current.currentPage).toBe(1);
      expect(result.current.paginatedItems).toEqual([]);
    });
  });
});