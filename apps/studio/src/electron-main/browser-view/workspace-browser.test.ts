import { browserTargetOf, StoreId } from "@instrument-org/workspace/schemas";
import { expect, it, vi } from "vitest";

import { type followHost } from "../lib/follow-host";
import {
  notePageOpening,
  notePageSession,
  notePageShown,
} from "./page-sessions";
import {
  agentDownloadsFolderNamed,
  followAgentDownloadsFolders,
} from "./workspace-browser";

const page = browserTargetOf(StoreId.newTabId());

// The workspace, naming the folder of the chat that last acted in the page.
vi.mock("../lib/follow-host", () => ({
  followHost: ((_open, { each }) => {
    void each(
      {
        entries: [[page, "/work/acted-in/downloads"]],
        whole: true,
      } as Parameters<typeof each>[0],
      { isRunOver: false },
    );
  }) satisfies typeof followHost,
}));
vi.mock("../lib/get-workspace-folder", () => ({}));
vi.mock("../lib/tell-host", () => ({}));

it("saves for the chat that sent a page where it is going, and once it has shown, for the one that last acted in it", () => {
  followAgentDownloadsFolders();
  notePageSession(page, { downloadsTo: "/work/sent-by/downloads" });

  notePageOpening(page, { address: "https://example.com/latest" });
  expect(agentDownloadsFolderNamed(page)).toBe("/work/sent-by/downloads");

  notePageShown(page);
  expect(agentDownloadsFolderNamed(page)).toBe("/work/acted-in/downloads");
});
