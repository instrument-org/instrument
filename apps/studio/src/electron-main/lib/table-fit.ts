/** How much larger a table narrower than its sheet is set, so it reads at a tile's size. */
const TABLE_ZOOM_MAX = 1.75;

/**
 * Run in a sheet once its table is laid out, to fit the table to the sheet's
 * width: the columns that run past the right edge are taken away, so the
 * picture ends at a whole column, and what is left is set larger to reach the
 * edge, up to {@link TABLE_ZOOM_MAX}, past which its columns are widened to
 * fill the rest. Resolves, once a frame has been drawn fitted, with how far
 * down the sheet the table ends, in layout px.
 */
export const FIT_TABLE_SCRIPT = `(() => {
  const table = document.querySelector("table");
  const first = table && table.rows[0];
  if (!first) return;
  const width = document.documentElement.clientWidth;
  const cells = Array.from(first.cells);
  let kept = cells.length;
  while (kept > 1 && cells[kept - 1].getBoundingClientRect().right > width + 0.5) kept -= 1;
  for (const row of table.rows) while (row.cells.length > kept) row.cells[kept].remove();
  const zoom = Math.min(${TABLE_ZOOM_MAX}, width / table.getBoundingClientRect().width);
  table.style.zoom = String(zoom);
  table.style.width = width / zoom + "px";
  const bottom = Math.ceil(table.getBoundingClientRect().bottom);
  return new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(bottom))));
})()`;
