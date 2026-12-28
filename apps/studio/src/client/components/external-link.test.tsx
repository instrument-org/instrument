// Where each gesture over a link sends the page.
import { renderWithProviders } from "@/tests/render";
import { installWindowStubs } from "@/tests/window-stubs";
import { ChatIdSchema } from "@instrument-org/workspace/client";
import { fireEvent, screen } from "@testing-library/react";
import { type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ExternalLink } from "./external-link";
import { PageOpenContext } from "./page-open-context";
import { WindowContext, type WindowContextValue } from "./window/context";

const openPageHere = vi.fn();
const openExternalLink = vi.fn();

vi.mock("@/client/hooks/use-open-external-link", () => ({
  useOpenExternalLink: () => openExternalLink,
}));

const CHAT_ID = ChatIdSchema.parse("2026-10-01-links");

/** A surface that says where a page goes. */
function onSurface(children: ReactNode) {
  return <PageOpenContext value={openPageHere}>{children}</PageOpenContext>;
}

function inWindow(
  children: ReactNode,
  surface?: Partial<WindowContextValue>,
  { opensPages = true }: { opensPages?: boolean } = {},
) {
  const openPage = vi.fn();
  const browserOpen = vi.fn();
  const context = {
    ask: vi.fn(),
    browser: {
      navigate: vi.fn(),
      navigateTab: vi.fn(),
      open: browserOpen,
      openBehind: vi.fn(),
      openBeside: vi.fn(),
      openForAnotherWindow: vi.fn(),
      openOrFocus: vi.fn(),
      pageInPlaceOf: vi.fn(),
      readPage: vi.fn(),
      readPageText: vi.fn(),
      restore: vi.fn(),
    },
    openPage,
    openPath: vi.fn(),
    openScreen: vi.fn(),
    chatId: CHAT_ID,
    ...surface,
  } satisfies WindowContextValue;
  return {
    browserOpen,
    element: (
      <WindowContext value={context}>
        {opensPages ? onSurface(children) : children}
      </WindowContext>
    ),
    openPage,
  };
}

/** The platform the link reads its modifier off, for the length of one test. */
function onPlatform(platform: string) {
  Object.defineProperty(window, "electron", {
    configurable: true,
    value: { process: { platform } },
  });
}

beforeEach(() => {
  openPageHere.mockClear();
  openExternalLink.mockClear();
});

// Back to the machine the suite says it is on, for whatever a test set it to.
afterEach(installWindowStubs);

describe("ExternalLink", () => {
  // No question in between: the click is the answer, and the app's own place
  // for the page is the one it gives.
  it("opens the page through the surface's opener on a plain click", () => {
    const { browserOpen, element } = inWindow(
      <ExternalLink href="https://example.com/page">A page</ExternalLink>,
    );
    renderWithProviders(element);
    fireEvent.click(screen.getByText("A page"));
    expect(openPageHere).toHaveBeenCalledWith("https://example.com/page");
    expect(browserOpen).not.toHaveBeenCalled();
    expect(openExternalLink).not.toHaveBeenCalled();
    expect(screen.queryByRole("menu")).toBeNull();
  });

  // One modifier, the one the platform means a tab by.
  it.each([
    { modifier: "metaKey", platform: "darwin" },
    { modifier: "ctrlKey", platform: "win32" },
  ])("opens a separate tab on $modifier click on $platform", (each) => {
    onPlatform(each.platform);
    const { element, openPage } = inWindow(
      <ExternalLink href="https://example.com/page">A page</ExternalLink>,
    );
    renderWithProviders(element);
    fireEvent.click(screen.getByText("A page"), { [each.modifier]: true });
    expect(openPage).toHaveBeenCalledWith("https://example.com/page", {
      gesture: "background",
    });
    expect(openPageHere).not.toHaveBeenCalled();
  });

  // On macOS that chord is the secondary click, so it is not asking for a tab.
  it("opens no tab on a ctrl click on macOS", () => {
    onPlatform("darwin");
    const { element, openPage } = inWindow(
      <ExternalLink href="https://example.com/page">A page</ExternalLink>,
    );
    renderWithProviders(element);
    fireEvent.click(screen.getByText("A page"), { ctrlKey: true });
    expect(openPage).not.toHaveBeenCalled();
  });

  // Left alone, Chromium answers this one by handing the address to the
  // window, which sends it out to the OS browser.
  it("opens a separate tab on a middle click", () => {
    const { element, openPage } = inWindow(
      <ExternalLink href="https://example.com/page">A page</ExternalLink>,
    );
    renderWithProviders(element);
    fireEvent(
      screen.getByText("A page"),
      new MouseEvent("auxclick", {
        bubbles: true,
        button: 1,
        cancelable: true,
      }),
    );
    expect(openPage).toHaveBeenCalledWith("https://example.com/page", {
      gesture: "background",
    });
  });

  // Refusing the gesture and answering nothing would be a dead click where it
  // used to at least reach the OS browser.
  it("sends a middle click to the surface's opener where there are no window tabs", () => {
    renderWithProviders(
      onSurface(
        <ExternalLink href="https://example.com/page">A page</ExternalLink>,
      ),
    );
    const event = new MouseEvent("auxclick", {
      bubbles: true,
      button: 1,
      cancelable: true,
    });
    fireEvent(screen.getByText("A page"), event);
    expect(openPageHere).toHaveBeenCalledWith("https://example.com/page");
    expect(event.defaultPrevented).toBe(true);
  });

  it("leaves for the OS browser where the surface opens no pages", () => {
    renderWithProviders(
      <ExternalLink href="https://example.com/page">A page</ExternalLink>,
    );

    fireEvent.click(screen.getByText("A page"));

    expect(openExternalLink).toHaveBeenCalledWith("https://example.com/page", {
      addReferral: true,
    });
  });

  // Settings over a chat is in the window but is not the chat's, so its
  // links leave rather than landing in the browser beside that chat.
  it("leaves for the OS browser in a window whose surface opens no pages", () => {
    const { browserOpen, element, openPage } = inWindow(
      <ExternalLink href="https://example.com/page">A page</ExternalLink>,
      undefined,
      { opensPages: false },
    );
    renderWithProviders(element);

    fireEvent.click(screen.getByText("A page"));

    expect(openExternalLink).toHaveBeenCalledWith("https://example.com/page", {
      addReferral: true,
    });
    expect(openPage).not.toHaveBeenCalled();
    expect(browserOpen).not.toHaveBeenCalled();
  });

  it("keeps the page in the app on a surface that opens pages", () => {
    renderWithProviders(
      onSurface(
        <ExternalLink href="https://example.com/page">A page</ExternalLink>,
      ),
    );

    fireEvent.click(screen.getByText("A page"));

    expect(openPageHere).toHaveBeenCalledWith("https://example.com/page");
    expect(openExternalLink).not.toHaveBeenCalled();
  });

  // A scheme the OS hands to an application has one destination wherever it is
  // clicked. Offering the app's browser for a `mailto:` would be offering to
  // open a page that does not exist.
  it("leaves for the OS handler on a surface that opens pages when the link is not a web page", () => {
    renderWithProviders(
      onSurface(
        <ExternalLink addReferral={false} href="mailto:someone@example.com">
          Email
        </ExternalLink>,
      ),
    );

    fireEvent.click(screen.getByText("Email"));

    expect(openExternalLink).toHaveBeenCalledWith(
      "mailto:someone@example.com",
      { addReferral: false },
    );
  });
});

it("stays put under a drag, all but where its caller says it drags", () => {
  renderWithProviders(
    <>
      <ExternalLink href="https://example.com/terms">Terms</ExternalLink>
      <ExternalLink draggable href="https://example.com/source">
        Source
      </ExternalLink>
    </>,
  );
  expect(
    ["Terms", "Source"].map(
      (name) => screen.getByRole<HTMLAnchorElement>("link", { name }).draggable,
    ),
  ).toEqual([false, true]);
});
