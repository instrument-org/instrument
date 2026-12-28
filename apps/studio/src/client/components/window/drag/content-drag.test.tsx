import { renderWithProviders } from "@/tests/render";
import { act, fireEvent, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";

import {
  type Content,
  contentOfAddress,
  isOwnLinkSlip,
  ownLinkInAir,
  useContentDrag,
} from "./content-drag";
import { currentDrag } from "./session";

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient({
    utils: {
      prepareDrag: { call: vi.fn(() => Promise.resolve()) },
    },
  }),
}));

/** The bridge the shared preload stub leaves off, since it is Electron-only. */
function installFileDragBridge() {
  const api = window.api;
  const startFileDrag = vi.fn();
  Object.defineProperty(window, "api", {
    configurable: true,
    value: { ...api, startFileDrag },
  });
  onTestFinished(() => {
    Object.defineProperty(window, "api", { configurable: true, value: api });
  });
  return startFileDrag;
}

/** What a drag start hands the system, as a page's `DataTransfer` takes it. */
function transfer() {
  const data = new Map<string, string>();
  return {
    data,
    dataTransfer: {
      clearData: () => {
        data.clear();
      },
      effectAllowed: "all",
      setData: (type: string, value: string) => {
        data.set(type, value);
      },
      setDragImage: vi.fn(),
    },
  };
}

function Handle({
  afterHold = false,
  content,
}: {
  afterHold?: boolean;
  content: Content;
}) {
  const dragProps = useContentDrag(content, { afterHold });
  return <div {...dragProps}>Handle</div>;
}

let startFileDrag: ReturnType<typeof installFileDragBridge>;

beforeEach(() => {
  startFileDrag = installFileDragBridge();
});

describe("contentOfAddress", () => {
  it.each([
    [
      "file:///Users/mac-user/Book%20one.xlsx",
      { hostPath: "/Users/mac-user/Book one.xlsx", kind: "file" },
    ],
    [
      "file:///Users/mac-user/Reports/",
      { hostPath: "/Users/mac-user/Reports", kind: "file" },
    ],
    [
      "https://example.com/a",
      { kind: "link", title: "A", url: "https://example.com/a" },
    ],
    [
      "instrument://chat/abc",
      { kind: "link", title: "A", url: "instrument://chat/abc" },
    ],
  ])("%s carries %o", (address, expected) => {
    expect(contentOfAddress(address, "A")).toEqual(expected);
  });
});

describe("a content drag's start", () => {
  it("puts a link in the system's drag, by its address and its name, and holds nothing by the pointer", () => {
    renderWithProviders(
      <Handle
        content={{
          kind: "link",
          title: "Example",
          url: "https://example.com/",
        }}
      />,
    );
    const handle = screen.getByText("Handle");
    expect(handle.getAttribute("draggable")).toBe("true");

    const { data, dataTransfer } = transfer();
    fireEvent.pointerDown(handle, {
      button: 0,
      clientX: 0,
      clientY: 0,
      isPrimary: true,
    });
    fireEvent.dragStart(handle, { dataTransfer });
    fireEvent.pointerMove(window, {
      buttons: 1,
      clientX: 60,
      clientY: 0,
      isPrimary: true,
    });

    expect(Object.fromEntries(data)).toEqual({
      "text/html": '<a href="https://example.com/">Example</a>',
      "text/plain": "https://example.com/",
      "text/uri-list": "https://example.com/",
    });
    expect(ownLinkInAir()).toEqual({
      title: "Example",
      url: "https://example.com/",
    });
    expect(currentDrag()).toBeUndefined();

    fireEvent.dragEnd(handle);
    expect(ownLinkInAir()).toBeUndefined();
  });

  it.each(["instrument://chat/abc", "file:///Users/mac-user/Reports/"])(
    "gives other apps nothing to read of %s, which only the app opens",
    (url) => {
      renderWithProviders(
        <Handle content={{ kind: "link", title: "Example", url }} />,
      );
      const { data, dataTransfer } = transfer();

      fireEvent.dragStart(screen.getByText("Handle"), { dataTransfer });

      expect(Object.fromEntries(data)).toEqual({
        "application/x-instrument-link": JSON.stringify({
          title: "Example",
          url,
        }),
      });
      fireEvent.dragEnd(screen.getByText("Handle"));
    },
  );

  it("hands a file to the system as the file once the pointer means it", () => {
    renderWithProviders(
      <Handle
        content={{ hostPath: "/Users/mac-user/Book.xlsx", kind: "file" }}
      />,
    );
    const handle = screen.getByText("Handle");

    fireEvent.pointerDown(handle, { clientX: 0, clientY: 0 });
    fireEvent.dragStart(handle);
    fireEvent.pointerMove(window, { clientX: 40, clientY: 30 });

    expect(startFileDrag).toHaveBeenCalledWith(["/Users/mac-user/Book.xlsx"]);
    expect(currentDrag()).toBeUndefined();
  });
});

describe("a link that drags after a hold", () => {
  const link = {
    kind: "link",
    title: "Example",
    url: "https://example.com/",
  } satisfies Content;

  it("drags only once the press has sat still, and stops at the release", () => {
    vi.useFakeTimers();
    onTestFinished(() => {
      vi.useRealTimers();
    });
    renderWithProviders(<Handle afterHold content={link} />);
    const handle = screen.getByText("Handle");
    expect(handle.getAttribute("draggable")).toBe("false");

    fireEvent.pointerDown(handle, { button: 0 });
    act(() => {
      vi.advanceTimersByTime(100);
    });
    expect(handle.getAttribute("draggable")).toBe("false");

    act(() => {
      vi.advanceTimersByTime(50);
    });
    expect(handle.getAttribute("draggable")).toBe("true");

    fireEvent.pointerUp(window);
    expect(handle.getAttribute("draggable")).toBe("false");
  });

  it("is not held by a press with another button", () => {
    vi.useFakeTimers();
    onTestFinished(() => {
      vi.useRealTimers();
    });
    renderWithProviders(<Handle afterHold content={link} />);
    const handle = screen.getByText("Handle");

    fireEvent.pointerDown(handle, { button: 2 });
    act(() => {
      vi.advanceTimersByTime(500);
    });
    expect(handle.getAttribute("draggable")).toBe("false");
  });
});

describe("a link's drag let go where it started", () => {
  const link = {
    kind: "link",
    title: "Example",
    url: "https://example.com/",
  } satisfies Content;

  /** A drag of the link that goes over the window to `to` and ends there, as Blink sends it: started a few px from the press. */
  function dragTo(to: { x: number; y: number }) {
    const onClick = vi.fn();
    renderWithProviders(
      <div onClick={onClick}>
        <Handle content={link} />
      </div>,
    );
    const handle = screen.getByText("Handle");
    fireEvent(
      handle,
      Object.assign(
        new MouseEvent("dragstart", { bubbles: true, clientX: 3, clientY: 0 }),
        { dataTransfer: transfer().dataTransfer },
      ),
    );
    window.dispatchEvent(
      new MouseEvent("dragover", { clientX: to.x, clientY: to.y }),
    );
    const isSlip = isOwnLinkSlip(to);
    fireEvent(handle, new MouseEvent("dragend", { bubbles: true }));
    return { isSlip, onClick };
  }

  it("is a click: nothing takes it there, and what was pressed is clicked", () => {
    const { isSlip, onClick } = dragTo({ x: 10, y: 6 });
    expect(isSlip).toBe(true);
    expect(onClick).toHaveBeenCalledOnce();
    expect(isOwnLinkSlip({ x: 10, y: 6 })).toBe(false);
  });

  it("is a drag once it goes farther", () => {
    const { isSlip, onClick } = dragTo({ x: 60, y: 0 });
    expect(isSlip).toBe(false);
    expect(onClick).not.toHaveBeenCalled();
  });
});
