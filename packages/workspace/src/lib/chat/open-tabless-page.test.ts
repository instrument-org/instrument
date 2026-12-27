import path from "node:path";
import { expect, it } from "vitest";

import { ChatIdSchema } from "../../schemas/chat-id";
import { StoreId } from "../../schemas/store-id";
import { eventsOf } from "../../test/helpers/browser-events";
import {
  createMockChatConfig,
  MOCK_WORKSPACE_DIRS,
} from "../../test/helpers/mock-chat-config";
import { type BrowserTargetId, type WorkspaceConfig } from "../../types";
import { getWorkspaceConfig, setWorkspaceConfig } from "../workspace-config";
import { openTablessPage } from "./open-tabless-page";
import { notePageDownload, pageDownloadsNote } from "./page-downloads";

const chatId = ChatIdSchema.parse("2026-11-27-reports");
const downloads = path.join(MOCK_WORKSPACE_DIRS.work, chatId, "downloads");

it("makes the page with the chat's downloads folder, and tells the session of a download its first address starts", async () => {
  createMockChatConfig(chatId);
  const sessionId = StoreId.newSessionId();
  const madeWith: (string | undefined)[] = [];
  const config = getWorkspaceConfig();
  setWorkspaceConfig({
    ...config,
    browser: {
      ...config.browser,
      closeTarget: () => Promise.resolve(),
      createTarget: (_targetId, _partitionDir, _host, _restoreUrl, folder) => {
        madeWith.push(folder);
        return Promise.resolve();
      },
      events: eventsOf(() => () => undefined),
      // An address that is a file: the download starts, and no page loads.
      sendCommand: ((targetId: BrowserTargetId, method: string) => {
        if (method !== "Page.navigate") {
          return Promise.resolve({});
        }
        notePageDownload(targetId, "d1", {
          path: path.join(downloads, "report.csv"),
          state: "completed",
        });
        return Promise.reject(new Error("net::ERR_ABORTED"));
        // The command's answer goes by its method, which nothing here reads.
      }) as WorkspaceConfig["browser"]["sendCommand"],
    },
  });

  await openTablessPage({
    chatId,
    sessionId,
    url: "https://example.com/report.csv",
  });

  expect(madeWith).toEqual([downloads]);
  expect(pageDownloadsNote({ sessionId })).toContain("downloaded report.csv");
});
