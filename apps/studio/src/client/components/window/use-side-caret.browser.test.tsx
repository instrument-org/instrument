import {
  installKeyboardHome,
  isPersonInPage,
  setHomeFocus,
} from "@/client/lib/keyboard-home";
import { PAGE_ON_SCREEN } from "@/client/lib/keyboard-place";
import { setPagePool } from "@/client/lib/page-keyboard";
import { renderInBrowser } from "@/tests/render-browser";
import { browserTargetOf, StoreId } from "@instrument-org/workspace/client";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { afterEach, beforeEach, expect, it } from "vitest";
import { userEvent } from "vitest/browser";

import { useSideCaret } from "./use-side-caret";

// The page every group but the chat shows.
const pageTab = StoreId.newTabId();
const pageUp = browserTargetOf(pageTab);

// A page's guest, drawn on the body away from the tab that shows it.
let guest: HTMLElement;
let uninstall: () => void;

beforeEach(() => {
  uninstall = installKeyboardHome();
  guest = document.createElement("webview");
  guest.tabIndex = -1;
  guest.textContent = "Wireframe";
  document.body.append(guest);
});

afterEach(() => {
  uninstall();
  guest.remove();
});

const frames = (count: number) =>
  new Promise<void>((resolve) => {
    const step = (left: number) => {
      if (left === 0) {
        resolve();
      } else {
        requestAnimationFrame(() => {
          step(left - 1);
        });
      }
    };
    step(count);
  });

function PageHome({ delay = 0 }: { delay?: number }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let stop: (() => void) | undefined;
    const timer = setTimeout(() => {
      stop =
        ref.current === null
          ? undefined
          : setHomeFocus(ref.current, {
              focus: () => {
                guest.focus();
              },
              holds: () => document.activeElement === guest,
            });
    }, delay);
    return () => {
      clearTimeout(timer);
      stop?.();
    };
  }, [delay]);
  return <div data-keyboard-home="2" ref={ref} style={{ height: 20 }} />;
}

function Content({ group }: { group: string }) {
  if (group === "chat") {
    return (
      <div data-keyboard-home="1">
        <div
          aria-label="Reply"
          contentEditable
          suppressContentEditableWarning
        />
      </div>
    );
  }
  return (
    <>
      {group === "folder" && (
        <div data-keyboard-home="1">
          <div aria-label="Row" aria-selected role="option" tabIndex={0}>
            file.html
          </div>
        </div>
      )}
      {group === "stuck" && (
        <div data-keyboard-home="1">
          <div aria-disabled aria-selected role="option">
            cannot take it
          </div>
        </div>
      )}
      <PageHome delay={group === "slow" ? 700 : 0} />
    </>
  );
}

function Window({ first, prefix }: { first: string; prefix: string }) {
  const [group, setGroup] = useState(first);
  const cardRef = useRef<HTMLDivElement>(null);
  const isPressed = useRef(false);
  // The pool's mark on a page a slot shows: a chat shows none, and the page
  // of the group that left is put away.
  useLayoutEffect(() => {
    guest.toggleAttribute(PAGE_ON_SCREEN, group !== "chat");
  }, [group]);
  useSideCaret({
    cardRef,
    hasKeyboard: true,
    isCaretOnOtherSide: () =>
      document.activeElement?.closest("[data-other-side]") != null,
    isPressed,
    shown: group,
  });
  return (
    <div data-app-tab-active="">
      {["folder", "page", "chat", "slow", "stuck"].map((each) => (
        <div
          aria-label={each}
          key={each}
          onClick={() => {
            setGroup(each);
          }}
          role="button"
        >
          {each}
        </div>
      ))}
      <input aria-label="Address" />
      <div data-other-side="">
        <input aria-label="Other side's address" />
      </div>
      <div
        data-group-side="0"
        data-keyboard=""
        data-page-tab={group === "chat" ? undefined : pageTab}
        data-tab-up={`${prefix}-${group}`}
        ref={cardRef}
      >
        <Content group={group} key={group} />
      </div>
    </div>
  );
}

const go = async (group: string) => {
  const row = document.querySelector<HTMLElement>(
    `[role="button"][aria-label="${group}"]`,
  );
  if (!row) {
    throw new Error("no row");
  }
  await userEvent.click(row);
  await frames(4);
};
const at = () =>
  document.activeElement === guest
    ? "page"
    : (document.activeElement?.getAttribute("aria-label") ?? "nothing");

it("puts the keyboard back in a page that is all a group shows", async () => {
  await renderInBrowser(<Window first="page" prefix="alone" />);
  await go("chat");
  expect(at()).toBe("Reply");
  await go("page");
  expect(at()).toBe("page");
  await go("chat");
  await go("page");
  expect(at()).toBe("page");
});

it("goes back to the folder or the page, whichever the tab was last worked from", async () => {
  await renderInBrowser(<Window first="folder" prefix="beside" />);
  await frames(4);
  expect(at()).toBe("Row");
  await go("chat");
  await go("folder");
  expect(at()).toBe("Row");
  guest.focus();
  await go("chat");
  await go("folder");
  expect(at()).toBe("page");
  document.querySelector<HTMLElement>('[aria-label="Row"]')?.focus();
  await go("chat");
  await go("folder");
  expect(at()).toBe("Row");
});

it("makes a page theirs that an agent's press put the keyboard in before they came to it", async () => {
  await renderInBrowser(<Window first="chat" prefix="agent" />);
  await frames(4);
  setPagePool({
    count: () => 1,
    guestOf: () => guest,
    guests: () => [[pageUp, guest]],
    isShownInSlot: () => guest.hasAttribute(PAGE_ON_SCREEN),
    readyGuestOf: () => guest,
  });
  // Put away, a page still becomes the active element at an agent's press.
  guest.focus();
  document
    .querySelector<HTMLElement>('[role="button"][aria-label="page"]')
    ?.click();
  await frames(4);
  expect(at()).toBe("page");
  expect(isPersonInPage(guest)).toBe(true);
});

it("goes back to a page that was pressed, which only blurs the window", async () => {
  await renderInBrowser(<Window first="folder" prefix="pressed" />);
  await frames(4);
  expect(at()).toBe("Row");
  // A real guest takes a press in another process: no `focusin` here.
  const swallow = (event: Event) => {
    event.stopImmediatePropagation();
  };
  window.addEventListener("focusin", swallow, { capture: true });
  guest.focus();
  window.removeEventListener("focusin", swallow, { capture: true });
  window.dispatchEvent(new Event("blur"));
  await go("chat");
  await go("folder");
  expect(at()).toBe("page");
});

it("waits for a page that is still loading, unless the keyboard goes elsewhere", async () => {
  await renderInBrowser(<Window first="chat" prefix="slow" />);
  await go("slow");
  expect(at()).toBe("nothing");
  await expect.poll(at, { timeout: 3000 }).toBe("page");

  await go("chat");
  await go("slow");
  document.querySelector<HTMLElement>('[aria-label="Address"]')?.focus();
  await new Promise((resolve) => setTimeout(resolve, 1000));
  expect(at()).toBe("Address");
});

it("leaves a home whose target refuses the keyboard for one that takes it", async () => {
  await renderInBrowser(<Window first="chat" prefix="stuck" />);
  await go("stuck");
  await expect.poll(at, { timeout: 2000 }).toBe("page");
});

it("follows a group that comes up with no press, as a link or a chord brings one up", async () => {
  await renderInBrowser(<Window first="chat" prefix="link" />);
  await frames(4);
  expect(at()).toBe("Reply");
  // A click with no press before it, which the window's press rules ignore.
  document
    .querySelector<HTMLElement>('[role="button"][aria-label="page"]')
    ?.click();
  await expect.poll(at, { timeout: 1000 }).toBe("page");
  document
    .querySelector<HTMLElement>('[role="button"][aria-label="folder"]')
    ?.click();
  await frames(4);
  guest.blur();
  document
    .querySelector<HTMLElement>('[role="button"][aria-label="chat"]')
    ?.click();
  await frames(4);
  expect(at()).toBe("Reply");
});

it("leaves the other side's address field while its suggestions are open", async () => {
  await renderInBrowser(<Window first="chat" prefix="suggestions" />);
  await frames(4);
  document
    .querySelector<HTMLElement>('[aria-label="Other side\'s address"]')
    ?.focus();
  // What Radix marks the window with while the suggestions are up, which
  // close as the field loses the caret.
  const mark = document.createElement("span");
  mark.setAttribute("data-radix-focus-guard", "");
  document.body.append(mark);
  try {
    document
      .querySelector<HTMLElement>('[role="button"][aria-label="page"]')
      ?.click();
    await expect.poll(at, { timeout: 1000 }).toBe("page");
  } finally {
    mark.remove();
  }
});

it("keeps the keyboard when the row of the group already up is pressed", async () => {
  await renderInBrowser(<Window first="folder" prefix="same" />);
  await frames(4);
  await go("folder");
  expect(at()).toBe("Row");
});
