import { afterEach, expect, it, vi } from "vitest";

import { getWorkspaceConfig } from "../workspace-config";

/**
 * The workspace's modules as main loads them, afresh and with the tests'
 * config set: what main reaches of the workspace until it says the
 * workspace runs in its host process.
 */
async function mainsModules() {
  vi.resetModules();
  const config = await import("../workspace-config");
  config.setWorkspaceConfig(getWorkspaceConfig());
  const modules = {
    ...config,
    ...(await import("../workspace-places")),
    ...(await import("../records/chat-records")),
    ...(await import("../synced-store/held-stores")),
  };
  closing.push(() => modules.closeHeldStores());
  return modules;
}

const closing: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const close of closing.splice(0)) {
    await close();
  }
});

it("refuses the chats' records once main says the workspace runs in its host process", async () => {
  const main = await mainsModules();
  await main.chatRecords().dispose();

  main.refuseChatRecordsHere();

  expect(() => main.chatRecords()).toThrow(
    "Chat records are written and read in the workspace's host process",
  );
});

it("refuses the workspace's synced stores once main says the workspace runs in its host process", async () => {
  const main = await mainsModules();
  await main.heldStore("projects");

  main.refuseHeldStoresHere();

  expect(() => main.heldStore("projects")).toThrow(
    "The workspace's synced stores are held in its host process",
  );
});

it("refuses the workspace's config, and the question whether there is one, once main says the workspace runs in its host process", async () => {
  const main = await mainsModules();
  expect(main.hasWorkspaceConfig()).toBe(true);

  main.refuseWorkspaceConfigHere();

  expect(() => main.hasWorkspaceConfig()).toThrow(
    "The workspace's config is read in its host process",
  );
  expect(() => main.getWorkspaceConfig()).toThrow(
    "The workspace's config is read in its host process",
  );
});

it("refuses the workspace's places, read or installed, once main says the workspace runs in its host process", async () => {
  const main = await mainsModules();
  const places = main.workspacePlaces();

  main.refuseWorkspacePlacesHere();

  expect(() => main.workspacePlaces()).toThrow(
    "The workspace's places are read in its host process",
  );
  expect(() => {
    main.installPlaces(places);
  }).toThrow("The workspace's places are read in its host process");
});
