import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";

import { WorkspaceDirSchema } from "../schemas/paths";
import { createMockChatConfigForDir } from "../test/helpers/mock-chat-config";
import { readDismissals, writeDismissals } from "./dismissals";
import { DEVICE_B } from "./records/test-records";
import { closeHeldStores, heldStore } from "./synced-store/held-stores";
import { getWorkspaceConfig, setWorkspaceConfig } from "./workspace-config";

let root: string;

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), "dismissals-"));
  createMockChatConfigForDir(path.join(root, "tasks", "dismissals"));
  setWorkspaceConfig({
    ...getWorkspaceConfig(),
    rootDir: WorkspaceDirSchema.parse(root),
  });
});

afterEach(async () => {
  await closeHeldStores();
  await fs.rm(root, { force: true, recursive: true });
});

it("reads another computer's dismissals beside this one's, leaving out a value it cannot read", async () => {
  const other = await heldStore("dismissals", {
    device: DEVICE_B,
    rootDir: root,
  });
  await other.apply([
    { key: "billing-note/search:paused", t: "set", value: { at: 1000 } },
    { key: "from-a-newer-build", t: "set", value: { when: "later" } },
  ]);
  await writeDismissals({
    "project-offer/chat-1": { about: "garden", at: 2000 },
  });
  // A store opens from the local copy without waiting for it to take in
  // the other computer's file.
  const store = await heldStore("dismissals");
  await store.look();

  expect(await readDismissals()).toEqual({
    "billing-note/search:paused": { at: 1000 },
    "project-offer/chat-1": { about: "garden", at: 2000 },
  });
});
