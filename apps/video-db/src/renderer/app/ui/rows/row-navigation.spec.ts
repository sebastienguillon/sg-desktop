import { GRID, gridLayout } from './grid-layout';
import type { Position } from './row-navigation';
import { moveTarget } from './row-navigation';

describe('moveTarget', () => {
  /** Ten items, four to a row: 0-3, 4-7, 8-9; two rows to a screen. */
  const grid = (current: number): Position => ({ current, count: 10, columns: 4, page: 2 });
  const list = (current: number): Position => ({ current, count: 10, columns: 1, page: 3 });

  it('moves along a list one row at a time, and a screen at a time', () => {
    expect(moveTarget('ArrowDown', list(4))).toBe(5);
    expect(moveTarget('ArrowUp', list(4))).toBe(3);
    expect(moveTarget('PageDown', list(4))).toBe(7);
    expect(moveTarget('PageUp', list(4))).toBe(1);
    expect(moveTarget('Home', list(4))).toBe(0);
    expect(moveTarget('End', list(4))).toBe(9);
  });

  it('stays in a list at its ends, and leaves Left and Right alone', () => {
    expect(moveTarget('ArrowUp', list(0))).toBe(0);
    expect(moveTarget('ArrowDown', list(9))).toBe(9);
    expect(moveTarget('PageUp', list(1))).toBe(0);
    expect(moveTarget('PageDown', list(8))).toBe(9);
    expect(moveTarget('ArrowLeft', list(4))).toBeNull();
    expect(moveTarget('ArrowRight', list(4))).toBeNull();
  });

  it('moves in a grid along the rows with Left and Right, and in the column with Up and Down', () => {
    expect(moveTarget('ArrowRight', grid(5))).toBe(6);
    expect(moveTarget('ArrowRight', grid(3))).toBe(4);
    expect(moveTarget('ArrowLeft', grid(4))).toBe(3);
    expect(moveTarget('ArrowDown', grid(1))).toBe(5);
    expect(moveTarget('ArrowUp', grid(5))).toBe(1);
    expect(moveTarget('PageDown', grid(1))).toBe(9);
    expect(moveTarget('PageUp', grid(9))).toBe(1);
  });

  it('does not leave a grid, and goes down to the last item from a row with none below', () => {
    expect(moveTarget('ArrowUp', grid(2))).toBe(2);
    expect(moveTarget('ArrowLeft', grid(0))).toBe(0);
    expect(moveTarget('ArrowRight', grid(9))).toBe(9);
    // Item 6 has no item below it, in the last row: the last item is.
    expect(moveTarget('ArrowDown', grid(6))).toBe(9);
    expect(moveTarget('ArrowDown', grid(9))).toBe(9);
    // A screen up from the second row keeps the column.
    expect(moveTarget('PageUp', grid(6))).toBe(2);
    // A screen down from the first row: the last row has no fourth column.
    expect(moveTarget('PageDown', grid(3))).toBe(9);
  });

  it('starts from the first item when the keyboard is on none', () => {
    expect(moveTarget('ArrowDown', grid(-1))).toBe(0);
    expect(moveTarget('ArrowRight', grid(-1))).toBe(0);
    expect(moveTarget('End', grid(-1))).toBe(9);
  });

  it('does nothing with other keys, or with no item', () => {
    expect(moveTarget('Enter', grid(3))).toBeNull();
    expect(moveTarget('a', grid(3))).toBeNull();
    expect(moveTarget('ArrowDown', { current: -1, count: 0, columns: 4, page: 2 })).toBeNull();
  });
});

describe('gridLayout', () => {
  it('fits as many columns as there is room for, and stretches them to fill the width', () => {
    const layout = gridLayout(1000);
    // 976 px between the sides: six tiles of 148 px and their gaps make 928, seven 1084.
    expect(layout.columns).toBe(6);
    // Tiles of 156 px; posters of 144 px by 216.
    expect(layout.posterHeight).toBe(216);
    expect(layout.rowHeight).toBe(2 * GRID.tilePadding + 216 + GRID.caption + GRID.rowGap);
  });

  it('keeps one column of the narrowest tile when there is no room', () => {
    expect(gridLayout(0)).toEqual({
      columns: 1,
      posterHeight: 204,
      rowHeight: 2 * GRID.tilePadding + 204 + GRID.caption + GRID.rowGap,
    });
  });

  it('gives whole pixels, so that rows add up', () => {
    for (const width of [333, 517, 901, 1283, 1999]) {
      const { posterHeight, rowHeight } = gridLayout(width);
      expect(Number.isInteger(posterHeight)).toBe(true);
      expect(Number.isInteger(rowHeight)).toBe(true);
    }
  });
});
