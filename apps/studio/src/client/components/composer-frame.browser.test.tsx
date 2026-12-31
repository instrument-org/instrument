// The frame's whole job is a measured one -- a box that stops at its cap with
// every row still inside it -- and jsdom has no layout engine, so an assertion
// about it there would pass whatever the classes said. The editor here is the
// real one: what overflowed the box was a long draft rendered by ProseMirror,
// not a stand-in of a known height.
import { describe, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";
import { renderInBrowser } from "@/tests/render-browser";

import { ComposerFrame } from "./composer-frame";
import { PromptEditor } from "./prompt-editor";

vi.mock("@/client/components/skill-mention", () => ({
  SkillMentionByName: ({ name }: { name: string }) => <span>/{name}</span>,
}));

const noop = () => {
  // These tests assert on layout, not on what the editor reports.
};

const LONG_DRAFT = Array.from(
  { length: 40 },
  (_, line) => `line ${line} of a draft long enough to need scrolling`,
).join("\n");

// One token with nowhere to wrap, the shape a pasted link arrives in. The
// address chip shortens a path but shows the whole site name, so the site name
// is what is long.
const LONG_URL = `https://${"a".repeat(120)}.example.com/page/`;

// The 48px square an attached file renders as, and the 40px button the composer
// sends with, without the icons and image loading either one really carries.
const CHIP_SIZE = 48;
const ACTION_SIZE = 40;

async function renderFrame({
  attachmentCount = 0,
  draft = "",
  maxHeight = 400,
}: {
  attachmentCount?: number;
  draft?: string;
  maxHeight?: number;
} = {}) {
  await renderInBrowser(
    <div style={{ width: 480 }}>
      <ComposerFrame
        actions={
          <button
            style={{ height: ACTION_SIZE, width: ACTION_SIZE }}
            type="button"
          >
            Send
          </button>
        }
        attachments={
          attachmentCount > 0 &&
          Array.from({ length: attachmentCount }, (_, index) => (
            <div
              key={index}
              style={{ flexShrink: 0, height: CHIP_SIZE, width: CHIP_SIZE }}
            />
          ))
        }
        maxHeight={maxHeight}
      >
        <PromptEditor
          apps={[]}
          autoFocus={false}
          // The editor places its menu against the composer around it.
          // Nothing here opens one, so there is no box to place it against.
          bounds={null}
          defaultValue={draft}
          disabled={false}
          onChange={noop}
          onPaste={() => false}
          onSubmit={noop}
          skills={[]}
        />
      </ComposerFrame>
    </div>,
  );

  const find = (selector: string) => {
    const element = document.querySelector<HTMLElement>(selector);
    if (!element) {
      throw new Error(`${selector} is not mounted`);
    }
    return element;
  };
  const scroller = find('[aria-label="Prompt"]').parentElement;
  if (!scroller) {
    throw new Error("the editor is not inside a scroller");
  }

  return {
    actions: find('[data-slot="composer-actions"]'),
    attachments: () => find('[data-slot="composer-attachments"]'),
    frame: find('[data-slot="composer-frame"]'),
    scroller,
  };
}

describe("ComposerFrame in a browser", () => {
  it("hugs a short draft", async () => {
    const { frame } = await renderFrame({ draft: "hello" });

    expect(frame.getBoundingClientRect().height).toBeLessThan(400);
  });

  it("stops growing at its cap", async () => {
    const { frame } = await renderFrame({ draft: LONG_DRAFT });

    expect(frame.getBoundingClientRect().height).toBeLessThanOrEqual(400);
  });

  // The regression, and what it looked like: the row holding the editor was
  // squeezed by everything else in the box while the editor inside it kept a
  // height of its own, so 60-odd px of draft was painted over the buttons. The
  // buttons themselves never moved, which is why this asks where the text ends
  // rather than where the actions row sits.
  it.each([
    { attachmentCount: 0, maxHeight: 400 },
    { attachmentCount: 1, maxHeight: 400 },
    // Enough chips to fill the attachments row past its own cap, in a box small
    // enough that the editor at its floor still does not leave room for it.
    { attachmentCount: 24, maxHeight: 240 },
  ])(
    "keeps the draft off the actions with $attachmentCount attached and a $maxHeight cap",
    async ({ attachmentCount, maxHeight }) => {
      const { actions, frame, scroller } = await renderFrame({
        attachmentCount,
        draft: LONG_DRAFT,
        maxHeight,
      });

      const box = frame.getBoundingClientRect();
      const buttons = actions.getBoundingClientRect();
      expect(box.height).toBeLessThanOrEqual(maxHeight);
      expect(scroller.getBoundingClientRect().bottom).toBeLessThanOrEqual(
        buttons.top,
      );
      // Inside the box's padding, not merely inside its border.
      expect(buttons.bottom).toBeLessThanOrEqual(box.bottom - 8);
      // The draft is long enough that the box is full: without this the
      // assertions above would hold for a composer with nothing in it.
      expect(scroller.scrollHeight).toBeGreaterThan(scroller.clientHeight);
    },
  );

  // A pasted link is one word the width of a paragraph. Nothing about the box
  // may widen to fit it: the frame's own track, the scroller inside it, and the
  // text itself all stop at the width the composer was given.
  it("keeps a long unbreakable draft inside its width", async () => {
    const { frame, scroller } = await renderFrame({ draft: LONG_URL });

    expect(frame.getBoundingClientRect().width).toBeLessThanOrEqual(480);
    expect(frame.scrollWidth).toBeLessThanOrEqual(frame.clientWidth);
    expect(scroller.scrollWidth).toBeLessThanOrEqual(scroller.clientWidth);
  });

  // Attachments give last: shrinking them while the editor still has room to
  // scroll would clip a chip nobody asked to hide.
  it("leaves the attachments at full height while the editor can give", async () => {
    const { attachments } = await renderFrame({
      attachmentCount: 1,
      draft: LONG_DRAFT,
    });

    // The chip inside the row's own 8px padding.
    expect(attachments().getBoundingClientRect().height).toBe(CHIP_SIZE + 16);
  });
});

describe("a chip at the head of the composer", () => {
  // A chip's ring is drawn a pixel outside its box, so a clip along the
  // chip's own edge cut the ring off its top and left.
  it("keeps its ring clear of every clip", async () => {
    const chip = (
      <span
        className="inline-flex h-6 items-center self-center rounded-full pl-2 ring-1 ring-border"
        data-testid="chip"
      >
        plan.md
      </span>
    );
    await renderInBrowser(
      <div style={{ padding: 40, width: 480 }}>
        <ComposerFrame
          actions={<button type="button">Send</button>}
          attachments={chip}
          maxHeight={400}
        >
          <div>words</div>
        </ComposerFrame>
      </div>,
    );
    const chipElement = document.querySelector<HTMLElement>(
      '[data-testid="chip"]',
    );
    if (!chipElement) {
      throw new Error("the chip is not mounted");
    }
    const ring = chipElement.getBoundingClientRect();
    const cuts: string[] = [];
    for (
      let clip = chipElement.parentElement;
      clip;
      clip = clip.parentElement
    ) {
      const style = getComputedStyle(clip);
      if (style.overflowX === "visible" && style.overflowY === "visible") {
        continue;
      }
      const box = clip.getBoundingClientRect();
      if (ring.left - 1 < box.left || ring.top - 1 < box.top) {
        cuts.push(clip.className);
      }
    }

    expect(cuts).toEqual([]);
  });
});

describe("the row of files in the composer", () => {
  it("goes in the frame the box is emptied, and fades as its last file is taken out", async () => {
    const frame = (attachments: string | null, emptied: number) => (
      <ComposerFrame
        actions={<button type="button">Send</button>}
        attachments={attachments}
        emptied={emptied}
        maxHeight={400}
      >
        <div>words</div>
      </ComposerFrame>
    );
    const row = () =>
      document.querySelector('[data-slot="composer-attachments"]');
    const screen = await renderInBrowser(frame("plan.md", 0));
    await screen.rerender(frame(null, 0));
    expect(row()).not.toBeNull();
    await screen.rerender(frame("plan.md", 0));
    await screen.rerender(frame(null, 1));
    expect(row()).toBeNull();
  });
});

describe("an overlay on the composer", () => {
  // A new tab's arrival glint once wrapped the note docked over the box too,
  // because it was placed against the box's host rather than the box.
  it("rings the box alone, never a note above it", async () => {
    await renderInBrowser(
      <div style={{ width: 480 }}>
        <div data-testid="note" style={{ height: 40 }} />
        <ComposerFrame
          actions={<button type="button">Send</button>}
          maxHeight={400}
          overlay={
            <span
              className="pointer-events-none absolute -inset-0.5"
              data-testid="glint"
            />
          }
        >
          <div>words</div>
        </ComposerFrame>
      </div>,
    );
    const rect = (selector: string) => {
      const element = document.querySelector<HTMLElement>(selector);
      if (!element) {
        throw new Error(`${selector} is not mounted`);
      }
      return element.getBoundingClientRect();
    };
    const box = rect('[data-slot="composer-frame"]');
    const glint = rect('[data-testid="glint"]');
    const note = rect('[data-testid="note"]');

    expect(glint.top).toBe(box.top - 2);
    expect(glint.bottom).toBe(box.bottom + 2);
    // Its 2px ring may touch the note's foot, never reach over the note.
    expect(glint.top).toBeGreaterThan(note.top);
  });
});

describe("a folding composer", () => {
  it("stays open while the window is away, and folds once the keyboard goes elsewhere in it", async () => {
    await renderInBrowser(
      <div style={{ width: 480 }}>
        <button type="button">Elsewhere</button>
        <ComposerFrame
          actions={<button type="button">Send</button>}
          folds="without-keyboard"
          maxHeight={400}
        >
          <div aria-label="Reply" contentEditable role="textbox" />
        </ComposerFrame>
      </div>,
    );
    const find = (selector: string) => {
      const element = document.querySelector<HTMLElement>(selector);
      if (!element) {
        throw new Error(`${selector} is not mounted`);
      }
      return element;
    };
    const height = () => find('[data-slot="composer-frame"]').offsetHeight;
    const settled = async () => {
      for (let frame = 0; frame < 5; frame += 1) {
        await new Promise(requestAnimationFrame);
      }
    };
    const folded = height();
    window.focus();
    find('[aria-label="Reply"]').focus();
    await settled();
    const open = height();
    expect(open).toBeGreaterThan(folded);

    // As a window loses the keyboard to another, the reply box stays the
    // active element and `:focus-within` matches nothing. A frame, the most a
    // test can take the keyboard from, forgets its active element, so that is
    // said here.
    const reply = find('[aria-label="Reply"]');
    const active = vi
      .spyOn(document, "activeElement", "get")
      .mockReturnValue(reply);
    const focused = vi.spyOn(document, "hasFocus").mockReturnValue(false);
    window.parent.focus();
    await settled();
    expect(reply.matches(":focus-within")).toBe(false);
    expect(height()).toBe(open);

    active.mockRestore();
    focused.mockRestore();
    window.focus();
    reply.focus();
    await settled();
    expect(height()).toBe(open);

    find("button").focus();
    await settled();
    expect(height()).toBe(folded);
  });
});

describe("a composer folded until it is used", () => {
  async function showFolded() {
    const screen = await renderInBrowser(
      <div style={{ width: 480 }}>
        <ComposerFrame
          actions={<button type="button">Send</button>}
          folds="until-used"
          maxHeight={400}
        >
          <div aria-label="Reply" contentEditable role="textbox" />
        </ComposerFrame>
        <button type="button">Elsewhere</button>
      </div>,
    );
    const reply = screen.getByRole("textbox", { name: "Reply" });
    const send = screen.getByRole("button", { name: "Send" });
    window.focus();
    // The keyboard lands in the box as its screen comes up.
    (reply.element() as HTMLElement).focus();
    await expect.element(reply).toHaveFocus();
    expect(send.elements()).toEqual([]);
    return { elsewhere: screen.getByText("Elsewhere"), reply, send };
  }

  it("opens at a click, and folds once the keyboard goes elsewhere", async () => {
    const { elsewhere, reply, send } = await showFolded();
    await userEvent.click(reply);
    await expect.element(send).toBeVisible();
    (elsewhere.element() as HTMLElement).focus();
    await expect.poll(() => send.elements()).toEqual([]);
  });

  it("opens as something is typed, and stays open once that is gone", async () => {
    const { send } = await showFolded();
    await userEvent.keyboard("a{Backspace}");
    await expect.element(send).toBeVisible();
  });

  it("reaches its buttons with Tab", async () => {
    const { send } = await showFolded();
    await userEvent.keyboard("{Tab}");
    await expect.element(send).toHaveFocus();
  });

  /** A menu open elsewhere in the window, which takes the keyboard. */
  function openLayer() {
    const menu = document.createElement("div");
    menu.setAttribute("role", "menu");
    menu.dataset.state = "open";
    menu.tabIndex = -1;
    document.body.append(menu);
    menu.focus();
    return menu;
  }

  it("stays folded under a menu opened from outside it", async () => {
    const { send } = await showFolded();
    const menu = openLayer();
    await expect.poll(() => document.activeElement).toBe(menu);
    expect(send.elements()).toEqual([]);
    menu.remove();
  });

  it("stays open through a menu that takes the keyboard and gives it back", async () => {
    const { reply, send } = await showFolded();
    await userEvent.click(reply);
    const menu = openLayer();
    await expect.element(send).toBeVisible();
    (reply.element() as HTMLElement).focus();
    menu.remove();
    for (let frame = 0; frame < 5; frame += 1) {
      await new Promise(requestAnimationFrame);
    }
    await expect.element(send).toBeVisible();
  });
});
