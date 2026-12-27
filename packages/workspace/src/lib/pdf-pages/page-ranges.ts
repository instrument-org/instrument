export interface PageRange {
  first: number;
  last: number;
}

/** The pages of a document `ranges` name, each once, in order. */
export function pagesIn(ranges: PageRange[], pageCount: number): number[] {
  const pages = new Set<number>();
  for (const { first, last } of ranges) {
    for (let page = first; page <= Math.min(last, pageCount); page++) {
      pages.add(page);
    }
  }
  return [...pages].toSorted((a, b) => a - b);
}
