import { type WindowTab } from "@/client/atoms/window";
import { renderWithProviders } from "@/tests/render";
import { screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { GroupRowLines } from "./group-row-lines";
import { RowSourcesContext } from "./row-half";
import { newChatHref } from "./window-href";

// Every query stays pending, and nothing is called.
vi.mock("@/client/rpc/client", () => {
  const pending = () => new Promise(() => undefined);
  const procedure = (path: string[]): unknown =>
    new Proxy(() => undefined, {
      apply: pending,
      get(_target, key) {
        if (key === "queryOptions" || key === "experimental_liveOptions") {
          return () => ({ queryFn: pending, queryKey: path });
        }
        if (key === "mutationOptions") {
          return (options: object) => ({ mutationFn: pending, ...options });
        }
        return typeof key === "string" ? procedure([...path, key]) : undefined;
      },
    });
  return { rpcClient: procedure([]) };
});

const WORDS = "Make me a page";

const DRAFT_TAB: WindowTab = {
  group: "group:a",
  href: newChatHref("draft-1"),
  id: "screen-1",
  kind: "screen",
};

function renderRow(tabs: readonly [WindowTab, ...WindowTab[]]) {
  renderWithProviders(
    <RowSourcesContext
      value={{
        chats: [],
        drafts: [{ createdAt: 0, id: "draft-1", updatedAt: 0, words: WORDS }],
      }}
    >
      <GroupRowLines
        chatTitles={new Map()}
        isOnScreen={false}
        name="Make a page"
        sides={[{ tabs, up: tabs[0] }]}
      />
    </RowSourcesContext>,
  );
  return screen.getByText("Make a page");
}

describe("a named group's row", () => {
  it("is one line, its name alone, for the one new chat in it", () => {
    renderRow([DRAFT_TAB]);
    const lines = [...document.querySelectorAll("[data-row-half] > div")].map(
      (line) => line.textContent,
    );
    expect(lines).toEqual(["Make a page"]);
  });

  it("keeps the name as a chip under the title once the group has more", () => {
    renderRow([
      DRAFT_TAB,
      { group: "group:a", href: newChatHref(), id: "screen-2", kind: "screen" },
    ]);
    const [first] = document.querySelectorAll("[data-row-half] > div");
    expect(first?.textContent).toBe(WORDS);
  });
});
