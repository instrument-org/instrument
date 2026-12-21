import { expect, it, vi } from "vitest";

import { recordedPageIcon } from "./page-icons";
import { type Deps } from "./site-icons";

const keepIcon = vi.hoisted(() => vi.fn(() => true));
vi.mock("@/electron-main/browser-view/history-store", () => ({
  getHistoryStore: () => ({
    keepIcon,
    pageIcon: () => ({ iconUrl: "data:image/png;base64,AAAA" }),
  }),
}));

// Only what a `data:` icon asks of them, which is fetched from nowhere.
const deps = (readOnly: boolean) =>
  ({ now: () => 1, readOnly }) as unknown as Deps;
const page = { host: "example.com", pageUrl: "https://example.com/a" };

it("keeps a page's icon in the history, and nothing for a private window", async () => {
  expect(await recordedPageIcon(page, deps(true))).toBeDefined();
  expect(keepIcon).not.toHaveBeenCalled();

  expect(await recordedPageIcon(page, deps(false))).toBeDefined();
  expect(keepIcon).toHaveBeenCalledOnce();
});
