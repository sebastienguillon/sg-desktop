/**
 * The measures of a grid of posters: as many columns as fit, each at least `MIN_TILE` wide, and
 * stretched to fill the width. A row has one height for all its tiles, which the virtual scroll
 * counts on; the poster keeps the 2:3 shape of film posters.
 */
export interface GridLayout {
  readonly columns: number;
  /** Of the poster, in whole pixels: rows add up without drift. */
  readonly posterHeight: number;
  /** Of a row of tiles, with the space below it. */
  readonly rowHeight: number;
}

/** These must agree with the stylesheet of the grid. */
export const GRID = {
  /** Space on the left and the right of the rows. */
  side: 12,
  /** Between two tiles of a row. */
  columnGap: 8,
  /** Between two rows. */
  rowGap: 8,
  /** Inside a tile, around its poster and caption: where the tile shows it is selected. */
  tilePadding: 6,
  /** Below the poster: the title on up to two lines, then the year. */
  caption: 56,
  /** The narrowest a tile may be. */
  minTile: 148,
} as const;

export function gridLayout(width: number): GridLayout {
  const inner = width - 2 * GRID.side;
  const columns = Math.max(
    1,
    Math.floor((inner + GRID.columnGap) / (GRID.minTile + GRID.columnGap)),
  );
  const tile = Math.max(GRID.minTile, (inner - (columns - 1) * GRID.columnGap) / columns);
  const posterHeight = Math.round((tile - 2 * GRID.tilePadding) * 1.5);
  return {
    columns,
    posterHeight,
    rowHeight: GRID.tilePadding * 2 + posterHeight + GRID.caption + GRID.rowGap,
  };
}
