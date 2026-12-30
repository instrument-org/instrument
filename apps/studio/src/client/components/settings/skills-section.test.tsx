import { RevealPath } from "@/client/components/reveal-path";
import {
  type WindowContextValue,
  WindowContext,
} from "@/client/components/window/context";
import { folderHref } from "@/shared/computer-href";
import { renderWithProviders } from "@/tests/render";
import { fireEvent, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { SkillsSection } from "./skills-section";

const { data } = vi.hoisted(() => ({ data: new Map<string, unknown>() }));

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient(
    {},
    {
      call: () => null,
      mutate: () => null,
      query: (route) => data.get(route) ?? null,
    },
  ),
}));

const openScreen = vi.fn();
const appWindow = {
  ask: vi.fn(),
  browser: null,
  openPage: vi.fn(),
  openPath: vi.fn(),
  openScreen,
} satisfies WindowContextValue;

beforeEach(() => {
  data.clear();
  openScreen.mockClear();
  // Files is where the app window shows a folder.
  vi.stubGlobal("api", { ...window.api, windowType: "app" });
});
afterEach(() => {
  vi.unstubAllGlobals();
});

// Each goes through the screen's own opener, which gives the next folder
// the place of the last one's (`CLICK_PLACES.list`).
it("opens a skill that can't load where the page's plain clicks open", async () => {
  const folder = "/Users/sam/Instrument/Skills/invoices";
  data.set("workspace.skill.list", []);
  data.set("workspace.skill.skippedFolders", []);
  data.set("workspace.skill.broken", [
    { folder, name: "invoices", problem: "no-skill-file" },
  ]);
  renderWithProviders(
    <WindowContext value={appWindow}>
      <SkillsSection />
    </WindowContext>,
  );
  fireEvent.click(await screen.findByText("invoices"));
  expect(openScreen.mock.calls).toEqual([[folderHref(folder)]]);
});

it("opens another agent's skills folder there too", () => {
  const folder = "/Users/sam/.claude/skills";
  renderWithProviders(
    <WindowContext value={appWindow}>
      <RevealPath path={folder} />
    </WindowContext>,
  );
  fireEvent.click(screen.getByRole("button"));
  expect(openScreen.mock.calls).toEqual([[folderHref(folder)]]);
});
