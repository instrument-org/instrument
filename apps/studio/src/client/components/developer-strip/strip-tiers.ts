/**
 * When each part of the developer strip shows, by the strip's width. As it
 * narrows, parts give way in this order: the debug buttons, the word beside
 * the errors' count, the version, then the api. The build's name truncates in
 * whatever is left. `developer-strip.browser.test.tsx` sweeps the widths.
 */
export const STRIP_TIER = {
  api: "hidden @md:flex",
  debug: "hidden @3xl:flex",
  version: "hidden @xl:inline",
  words: "hidden @2xl:inline",
};
