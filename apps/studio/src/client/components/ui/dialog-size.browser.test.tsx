import { renderInBrowser } from "@/tests/render-browser";
import { afterEach, describe, expect, it } from "vitest";
import { page } from "vitest/browser";

import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogTitle,
} from "./alert-dialog";
import { Dialog, DialogContent, DialogTitle } from "./dialog";

// Wider and taller than the window the test sets: a dialog asking for more
// room than it can have.
const OVERSIZED = "60rem";

afterEach(async () => {
  await page.viewport(1280, 900);
});

function rectOf(screen: { container: Element }, slot: string) {
  const content = screen.container.ownerDocument.querySelector(
    `[data-slot='${slot}']`,
  );
  if (!content) {
    throw new Error(`no [data-slot='${slot}'] in the document`);
  }
  return content.getBoundingClientRect();
}

describe("dialog sizing", () => {
  it("keeps an oversized dialog on screen", async () => {
    await page.viewport(640, 450);
    const screen = await renderInBrowser(
      <Dialog open>
        <DialogContent
          aria-describedby={undefined}
          maxHeight={OVERSIZED}
          maxWidth={OVERSIZED}
        >
          <DialogTitle>Oversized</DialogTitle>
          <div style={{ height: 4000 }} />
        </DialogContent>
      </Dialog>,
    );

    const rect = rectOf(screen, "dialog-content");
    expect({
      fitsHeight: Math.round(rect.height) <= globalThis.innerHeight,
      fitsWidth: Math.round(rect.width) <= globalThis.innerWidth,
    }).toEqual({ fitsHeight: true, fitsWidth: true });
  });

  it("keeps an oversized alert dialog on screen", async () => {
    await page.viewport(640, 450);
    const screen = await renderInBrowser(
      <AlertDialog open>
        <AlertDialogContent
          aria-describedby={undefined}
          maxHeight={OVERSIZED}
          maxWidth={OVERSIZED}
        >
          <AlertDialogTitle>Oversized</AlertDialogTitle>
          <div style={{ height: 4000 }} />
        </AlertDialogContent>
      </AlertDialog>,
    );

    const rect = rectOf(screen, "alert-dialog-content");
    expect({
      fitsHeight: Math.round(rect.height) <= globalThis.innerHeight,
      fitsWidth: Math.round(rect.width) <= globalThis.innerWidth,
    }).toEqual({ fitsHeight: true, fitsWidth: true });
  });

  // A line that truncates (a long path, say) has a min-content width as long as
  // its whole text, so a dialog laid out on an `auto` column widens to it and
  // clips everything past its own edge, the buttons included.
  it.each([
    ["dialog-content", Dialog, DialogContent, DialogTitle],
    ["alert-dialog-content", AlertDialog, AlertDialogContent, AlertDialogTitle],
  ] as const)(
    "keeps a truncating line inside %s",
    async (slot, Root, Content, Title) => {
      const screen = await renderInBrowser(
        <Root open>
          <Content aria-describedby={undefined} maxWidth="20rem">
            <Title>Narrow</Title>
            <div className="space-y-1">
              <div className="flex min-w-0">
                <span className="truncate">{"Folder/".repeat(40)}</span>
              </div>
            </div>
          </Content>
        </Root>,
      );
      const content = screen.container.ownerDocument.querySelector(
        `[data-slot='${slot}']`,
      );
      expect(content?.scrollWidth).toBe(content?.clientWidth);
    },
  );
});
