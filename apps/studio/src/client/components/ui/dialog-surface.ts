/**
 * The card every dialog is drawn on, shared by `DialogContent`,
 * `AlertDialogContent` and the cards the in-app browser puts over a page.
 *
 * Its edge is one hairline, the border, drawn inside the card over its own
 * fill so nothing behind shows through it. The shadow is `shadow-dialog`,
 * which has no ring: a ringed shadow (`shadow-lg`, `shadow-float-lg`) beside
 * the border would draw a second line around it.
 */
export const dialogSurface = "border bg-background shadow-dialog";
