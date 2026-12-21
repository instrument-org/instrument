import { forgetTab } from "@/client/lib/kept-by-tab";
import { renderInBrowser } from "@/tests/render-browser";
import { describe, expect, it, vi } from "vitest";

import { KeptScrolls } from "./kept-scrolls";

const DOCUMENT = "/files?file=%2Fhome%2Fnotes.md";

/** A group tab's screen with a document to scroll, drawn or put away as its tab is up or not. */
async function drawGroup() {
  const screen = (tabId: string, href: string, visitId = tabId) => (
    <KeptScrolls href={href} key={visitId} tabId={tabId} visitId={visitId}>
      <div data-scroller="" style={{ height: 200, overflow: "auto" }}>
        <div style={{ height: 3000 }} />
      </div>
    </KeptScrolls>
  );
  const rendered = await renderInBrowser(screen("tab-1", DOCUMENT));
  const scroller = () => {
    const found = document.querySelector("[data-scroller]");
    if (!found) {
      throw new Error("no scroller");
    }
    return found;
  };
  const show = async (tabId: string, href = DOCUMENT, visitId = tabId) => {
    await rendered.rerender(screen(tabId, href, visitId));
  };
  return { scroller, show };
}

/** Once what was scrolled has said so, and once what came back has been laid out and put back. */
const nextFrames = () =>
  new Promise<void>((resolve) => {
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        resolve();
      });
    });
  });

describe("a group tab's screen drawn again as its tab comes back up", () => {
  it("is scrolled where it was left", async () => {
    const group = await drawGroup();
    group.scroller().scrollTop = 900;
    await nextFrames();

    await group.show("tab-2");
    expect(group.scroller().scrollTop).toBe(0);
    await group.show("tab-1");
    await nextFrames();

    expect(group.scroller().scrollTop).toBe(900);
    forgetTab("tab-1");
  });

  it("starts at the top once the tab was sent somewhere else", async () => {
    const group = await drawGroup();
    group.scroller().scrollTop = 900;
    await nextFrames();

    await group.show("tab-2");
    await group.show("tab-1", "/files?file=%2Fhome%2Fother.md");
    await nextFrames();

    expect(group.scroller().scrollTop).toBe(0);
    forgetTab("tab-1");
  });

  it("starts at the top on another visit to the same address, and its own comes back", async () => {
    const group = await drawGroup();
    group.scroller().scrollTop = 900;
    await nextFrames();

    await group.show("tab-1", DOCUMENT, "visit-2");
    await nextFrames();
    expect(group.scroller().scrollTop).toBe(0);
    await group.show("tab-1");
    await nextFrames();

    expect(group.scroller().scrollTop).toBe(900);
    forgetTab("tab-1");
  });

  it("starts at the top once its tab was closed and its id is let go", async () => {
    const group = await drawGroup();
    group.scroller().scrollTop = 900;
    await nextFrames();

    await group.show("tab-2");
    forgetTab("tab-1");
    await group.show("tab-1");
    await nextFrames();

    expect(group.scroller().scrollTop).toBe(0);
  });
});

describe("a screen kept drawn behind another and shown again", () => {
  const draw = async () => {
    const screen = (isShown: boolean) => (
      <KeptScrolls href={DOCUMENT} isShown={isShown} tabId="tab-kept">
        <div data-scroller="" style={{ height: 200, overflow: "auto" }}>
          <div style={{ height: 3000 }} />
        </div>
      </KeptScrolls>
    );
    const rendered = await renderInBrowser(screen(true));
    const scroller = document.querySelector("[data-scroller]");
    if (!scroller) {
      throw new Error("no scroller");
    }
    return {
      scroller,
      show: (isShown: boolean) => rendered.rerender(screen(isShown)),
    };
  };

  it("stays where it was scrolled when something scrolls it as it comes back, as an editor given the caret does", async () => {
    const kept = await draw();
    kept.scroller.scrollTop = 900;
    await nextFrames();
    await kept.show(false);
    // The hold lasts a span of `performance.now()`, which a loaded run can
    // outlast between the screen coming back and the scroll reaching it.
    const clock = vi
      .spyOn(performance, "now")
      .mockReturnValue(performance.now());
    await kept.show(true);

    kept.scroller.scrollTop = 40;
    await nextFrames();

    expect(kept.scroller.scrollTop).toBe(900);
    clock.mockRestore();
    forgetTab("tab-kept");
  });

  it("goes where the person scrolls it", async () => {
    const kept = await draw();
    kept.scroller.scrollTop = 900;
    await nextFrames();
    await kept.show(false);
    await kept.show(true);

    kept.scroller.dispatchEvent(new WheelEvent("wheel", { bubbles: true }));
    kept.scroller.scrollTop = 40;
    await nextFrames();

    expect(kept.scroller.scrollTop).toBe(40);
    forgetTab("tab-kept");
  });

  it("is scrolled freely while it was never out of sight", async () => {
    const kept = await draw();
    kept.scroller.scrollTop = 900;
    await nextFrames();

    kept.scroller.scrollTop = 40;
    await nextFrames();

    expect(kept.scroller.scrollTop).toBe(40);
    forgetTab("tab-kept");
  });
});
