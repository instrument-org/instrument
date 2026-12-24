// A skill's address names it the way a task loads it, and what opens is the
// folder the workspace has it in.
import { folderHref } from "@/shared/computer-href";
import { installWindowStubs } from "@/tests/window-stubs";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { setFilesTabOpener, showSkillFolder } from "./show-in-files";

const { list, toast } = vi.hoisted(() => ({
  list: vi.fn(),
  toast: vi.fn(),
}));
vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient({
    workspace: { skill: { list: { call: list } } },
  }),
}));
vi.mock("@/client/lib/toast", () => ({
  toast: Object.assign(vi.fn(), { error: vi.fn(), info: toast }),
}));

const SKILLS = [
  {
    aliases: ["agents:handoff"],
    path: "/Users/sam/.agents/skills/handoff",
    qualifiedName: "agents:handoff",
  },
  {
    aliases: ["workspace:handoff"],
    path: "/Users/sam/Instrument/Skills/handoff",
    qualifiedName: "handoff",
  },
];

/** The addresses the window was asked to open as tabs. */
let opened: string[] = [];

describe("showSkillFolder", () => {
  beforeEach(() => {
    installWindowStubs();
    Object.assign(window.api, { windowType: "app" });
    list.mockReset().mockResolvedValue(SKILLS);
    toast.mockReset();
    opened = [];
    setFilesTabOpener((href) => {
      opened.push(href);
    });
  });

  it.each([
    [
      "a source's own id",
      "agents:handoff",
      "/Users/sam/.agents/skills/handoff",
    ],
    [
      "the name it is invoked by",
      "handoff",
      "/Users/sam/Instrument/Skills/handoff",
    ],
  ])("opens the folder of the skill named by %s", async (_case, name, path) => {
    await showSkillFolder(name);
    expect(opened).toEqual([folderHref(path)]);
  });

  it("says so when no skill has the name", async () => {
    await showSkillFolder("gone");
    expect(opened).toEqual([]);
    expect(toast).toHaveBeenCalledWith(
      "That skill isn’t installed on this computer",
      { line: "gone" },
    );
  });
});
