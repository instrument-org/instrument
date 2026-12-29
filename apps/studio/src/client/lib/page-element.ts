/**
 * Marks the element that stands for a popup's page in the window, whose page
 * main draws in a view over it (`popup-pool.ts`).
 */
export const POPUP_PAGE = "data-popup-page";

declare const page: unique symbol;

/** An element `isPageElement` answered yes to. Named apart so an element it answers no to is still one. */
type PageElement = HTMLElement & { readonly [page]: true };

/**
 * Whether an element is a web page in the window: a guest's `<webview>`, or
 * the element that stands for a popup's page. Either holds the keyboard for
 * its page as the window's focused element, and stands on the body outside
 * every tab.
 */
export function isPageElement(
  element: Element | null | undefined,
): element is PageElement {
  return (
    element instanceof HTMLElement &&
    (element.tagName === "WEBVIEW" || element.hasAttribute(POPUP_PAGE))
  );
}
