// @vitest-environment jsdom
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { AccountMark } from "./account-mark";

/** The pictures asked for, by address, each settled when the test says. */
const asked = new Map<
  string,
  { reject: (error: Error) => void; resolve: () => void }
>();

beforeEach(() => {
  vi.stubGlobal(
    "Image",
    class {
      src = "";
      decode() {
        return new Promise<void>((resolve, reject) => {
          asked.set(this.src, { reject, resolve });
        });
      }
    },
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  asked.clear();
});

const mark = (picture: string) => (
  <AccountMark
    face={{
      label: "Sam",
      look: { color: "#007fc3", isChosen: false, picture },
    }}
    size={20}
  />
);

it("shows an account's letter until its picture is here, and where it can't be had", async () => {
  const { container, rerender } = render(mark("app://public-picture/sam"));
  expect(container.textContent).toBe("S");
  expect(container.querySelector("img")).toBeNull();

  await act(async () => {
    asked.get("app://public-picture/sam")?.resolve();
    await Promise.resolve();
  });
  expect(container.querySelector("img")?.getAttribute("src")).toBe(
    "app://public-picture/sam",
  );

  rerender(mark("app://public-picture/gone"));
  await act(async () => {
    asked.get("app://public-picture/gone")?.reject(new Error("404"));
    await Promise.resolve();
  });
  expect(container.textContent).toBe("S");
});
