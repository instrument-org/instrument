/**
 * What the browser panel puts over a page, the first that holds: a load
 * that failed, a sheet (a sign-in, a certificate, a screen to share), the
 * question over a page that stopped answering, or the page's own dialog
 * (alert, confirm, prompt, leave). None where the page shows as it is. The
 * one rule for whether a notice covers a page: the panel parks the page by
 * it or draws it over the page (`isParkedUnder` in `browser-panel.tsx`), and
 * a tab's press puts up only a page it leaves bare (`page-press.ts`), since
 * the notice comes with the render.
 */
export type PageCover = "asking" | "dialog" | "hang" | "loadError";

export function pageCoverOf({
  dialog,
  hang,
  isAsking,
  loadError,
}: {
  dialog: boolean;
  hang: boolean;
  isAsking: boolean;
  loadError: boolean;
}): PageCover | undefined {
  if (loadError) {
    return "loadError";
  }
  if (isAsking) {
    return "asking";
  }
  if (hang) {
    return "hang";
  }
  return dialog ? "dialog" : undefined;
}
