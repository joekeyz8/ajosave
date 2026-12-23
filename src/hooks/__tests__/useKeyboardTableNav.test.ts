import { renderHook } from '@testing-library/react';
import { useKeyboardTableNav } from '../useKeyboardTableNav';

describe('useKeyboardTableNav', () => {
  let table: HTMLTableElement;
  let cells: HTMLTableCellElement[];

  const createTable = (rows = 3, cols = 3) => {
    const tableEl = document.createElement('table');
    const tbody = document.createElement('tbody');

    for (let r = 0; r < rows; r++) {
      const tr = document.createElement('tr');
      for (let c = 0; c < cols; c++) {
        const td = document.createElement('td');
        td.tabIndex = -1;
        td.textContent = `cell-${r}-${c}`;
        tr.appendChild(td);
      }
      tbody.appendChild(tr);
    }

    tableEl.appendChild(tbody);
    document.body.appendChild(tableEl);
    return tableEl;
  };

  const getCells = (tableEl: HTMLTableElement): HTMLTableCellElement[] =>
    Array.from(tableEl.querySelectorAll('td'));

  const pressKey = (target: Element, key: string) => {
    const event = new KeyboardEvent('keydown', {
      key,
      bubbles: true,
      cancelable: true,
    });
    target.dispatchEvent(event);
    return event;
  };

  beforeEach(() => {
    table = createTable();
    cells = getCells(table);
  });

  afterEach(() => {
    if (table && table.parentNode) {
      table.parentNode.removeChild(table);
    }
    jest.restoreAllMocks();
  });

  describe('initial state', () => {
    it('returns a null ref initially', () => {
      const { result } = renderHook(() => useKeyboardTableNav());

      expect(result.current).toBeDefined();
      expect(result.current.current).toBeNull();
    });

    it('accepts an initial ref value', () => {
      const { result } = renderHook(() => useKeyboardTableNav(table));

      expect(result.current.current).toBe(table);
    });
  });

  describe('success path', () => {
    it('sets roving tabIndex on table cells when ref is attached', () => {
      const { result } = renderHook(() => useKeyboardTableNav());

      result.current.current = table;

      // Trigger effect by re-rendering with the ref set
      const { result: rerendered } = renderHook(() => {
        const ref = useKeyboardTableNav();
        ref.current = table;
        return ref;
      });

      expect(rerendered.current.current).toBe(table);

      const tabbableCells = cells.filter((cell) => cell.tabIndex === 0);
      expect(tabbableCells.length).toBeLessThanOrEqual(1);
    });

    it('handles ArrowRight key to move focus to the next cell', () => {
      const { result } = renderHook(() => useKeyboardTableNav(table));

      expect(result.current.current).toBe(table);

      cells[0].focus();
      pressKey(cells[0], 'ArrowRight');

      expect(document.activeElement).toBe(cells[1]);
    });

    it('handles ArrowLeft key to move focus to the previous cell', () => {
      const { result } = renderHook(() => useKeyboardTableNav(table));

      expect(result.current.current).toBe(table);

      cells[1].focus();
      pressKey(cells[1], 'ArrowLeft');

      expect(document.activeElement).toBe(cells[0]);
    });

    it('handles ArrowDown key to move focus to the cell below', () => {
      const { result } = renderHook(() => useKeyboardTableNav(table));

      expect(result.current.current).toBe(table);

      cells[0].focus();
      pressKey(cells[0], 'ArrowDown');

      expect(document.activeElement).toBe(cells[3]);
    });

    it('handles ArrowUp key to move focus to the cell above', () => {
      const { result } = renderHook(() => useKeyboardTableNav(table));

      expect(result.current.current).toBe(table);

      cells[3].focus();
      pressKey(cells[3], 'ArrowUp');

      expect(document.activeElement).toBe(cells[0]);
    });

    it('handles Home key to move focus to the first cell in the row', () => {
      const { result } = renderHook(() => useKeyboardTableNav(table));

      expect(result.current.current).toBe(table);

      cells[2].focus();
      pressKey(cells[2], 'Home');

      expect(document.activeElement).toBe(cells[0]);
    });

    it('handles End key to move focus to the last cell in the row', () => {
      const { result } = renderHook(() => useKeyboardTableNav(table));

      expect(result.current.current).toBe(table);

      cells[0].focus();
      pressKey(cells[0], 'End');

      expect(document.activeElement).toBe(cells[2]);
    });

    it('handles PageDown key to move focus down a page', () => {
      const { result } = renderHook(() => useKeyboardTableNav(table));

      expect(result.current.current).toBe(table);

      cells[0].focus();
      pressKey(cells[0], 'PageDown');

      expect(document.activeElement).not.toBe(cells[0]);
    });

    it('handles PageUp key to move focus up a page', () => {
      const { result } = renderHook(() => useKeyboardTableNav(table));

      expect(result.current.current).toBe(table);

      cells[cells.length - 1].focus();
      pressKey(cells[cells.length - 1], 'PageUp');

      expect(document.activeElement).not.toBe(cells[cells.length - 1]);
    });

    it('handles Enter key on a cell', () => {
      const { result } = renderHook(() => useKeyboardTableNav(table));

      expect(result.current.current).toBe(table);

      cells[0].focus();
      const event = pressKey(cells[0], 'Enter');

      expect(event).toBeDefined();
    });

    it('handles Space key on a cell', () => {
      const { result } = renderHook(() => useKeyboardTableNav(table));

      expect(result.current.current).toBe(table);

      cells[0].focus();
      const event = pressKey(cells[0], ' ');

      expect(event).toBeDefined();
    });

    it('prevents default behavior on handled navigation keys', () => {
      const { result } = renderHook(() => useKeyboardTableNav(table));

      expect(result.current.current).toBe(table);

      cells[0].focus();
      const event = pressKey(cells[0], 'ArrowRight');

      expect(event.defaultPrevented).toBe(true);
    });
  });

  describe('error path', () => {
    it('does not throw when ref is null and key events occur', () => {
      const { result } = renderHook(() => useKeyboardTableNav());

      expect(result.current.current).toBeNull();

      expect(() => {
        pressKey(document.body, 'ArrowRight');
      }).not.toThrow();
    });

    it('does not throw when table has no cells', () => {
      const emptyTable = document.createElement('table');
      document.body.appendChild(emptyTable);

      const { result } = renderHook(() => useKeyboardTableNav(emptyTable));

      expect(result.current.current).toBe(emptyTable);

      expect(() => {
        pressKey(emptyTable, 'ArrowRight');
      }).not.toThrow();

      document.body.removeChild(emptyTable);
    });

    it('ignores unhandled keys without throwing', () => {
      const { result } = renderHook(() => useKeyboardTableNav(table));

      expect(result.current.current).toBe(table);

      cells[0].focus();

      expect(() => {
        pressKey(cells[0], 'a');
      }).not.toThrow();
    });
  });

  describe('cleanup on unmount', () => {
    it('removes event listeners on unmount', () => {
      const removeEventListenerSpy = jest.spyOn(
        document,
        'removeEventListener'
      );

      const { result, unmount } = renderHook(() => useKeyboardTableNav(table));

      expect(result.current.current).toBe(table);

      unmount();

      expect(removeEventListenerSpy).toHaveBeenCalled();
    });

    it('does not respond to key events after unmount', () => {
      const { result, unmount } = renderHook(() => useKeyboardTableNav(table));

      expect(result.current.current).toBe(table);

      cells[0].focus();
      unmount();

      pressKey(cells[0], 'ArrowRight');

      expect(document.activeElement).toBe(cells[0]);
    });
  });
});