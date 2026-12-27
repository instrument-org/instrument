import { pageWordsOfFrames, READ_PAGE_WORDS } from "@/shared/page-words";
import { afterEach, expect, it } from "vitest";

afterEach(() => {
  document.body.innerHTML = "";
});

/** Where a message says the cursor is, in the document as it is now. */
function focusRead(): string | undefined {
  // oxlint-disable-next-line no-eval -- the script is a string a guest page runs, so the test runs it the same way
  const raw: unknown = (0, eval)(READ_PAGE_WORDS);
  return pageWordsOfFrames([
    { focused: true, main: true, origin: "https://example.com", raw },
  ]).focus;
}

function focusOn(html: string): HTMLElement {
  document.body.innerHTML = html;
  const el = document.body.firstElementChild;
  if (!(el instanceof HTMLElement)) {
    throw new Error("The page has nothing to focus");
  }
  el.focus();
  expect(document.activeElement).toBe(el);
  return el;
}

it("says nothing of a focused element that takes no typing", () => {
  focusOn('<h2 tabindex="-1">Order history</h2>');
  expect(focusRead()).toBeUndefined();
});

it("says nothing of a password field, or what is typed in it", () => {
  focusOn('<input type="password" aria-label="Password" value="hunter2">');
  expect(focusRead()).toBeUndefined();
});

it("says nothing of a password shown as text", () => {
  focusOn(
    '<input type="text" autocomplete="current-password" aria-label="Password" value="hunter2">',
  );
  expect(focusRead()).toBeUndefined();
});

it("describes a control inside an editor by its own type", () => {
  document.body.innerHTML =
    '<div contenteditable><p>Pack the tent</p><input type="checkbox"><input type="text" aria-label="Amount" value="12"></div>';
  const [checkbox, amount] = document.body.querySelectorAll("input");
  checkbox!.focus();
  expect(document.activeElement).toBe(checkbox);
  expect(focusRead()).toBeUndefined();
  amount!.focus();
  expect(focusRead()).toBe('the input "Amount", at the line “12”');
});

it("calls an empty text field empty", () => {
  focusOn('<textarea aria-label="Reply"></textarea>');
  expect(focusRead()).toBe('the textarea "Reply", which is empty');
});

it("quotes the caret's line of an editor, and does not call a filled one empty on a blank line", () => {
  const editor = focusOn(
    '<div contenteditable role="group" aria-label="Message"><p>Hi Sam,</p><p>See you Friday.</p><p><br></p></div>',
  );
  const [, second, blank] = editor.children;
  getSelection()?.collapse(second!.firstChild, 3);
  expect(focusRead()).toBe(
    'the group "Message", at the line “See you Friday.”',
  );
  getSelection()?.collapse(blank!, 0);
  expect(focusRead()).toBe('the group "Message"');
});
