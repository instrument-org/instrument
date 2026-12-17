import { expect, it, vi } from "vitest";

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient(),
}));

import { type Project } from "./chats";
import { offeredProject } from "./project-offer";

const project = (id: string, more: Partial<Project> = {}): Project => ({
  created: new Date(0),
  id,
  name: id,
  ...more,
});

const PROJECTS = [
  project("travel"),
  project("garden"),
  project("old", { retired: true }),
  // The second id a 2.x build gave Travel's folder, folded into it.
  project("travel-2", { aliasOf: "travel", name: "travel", retired: true }),
];

it.each([
  [
    "a chat with no project in a well",
    undefined,
    "travel",
    undefined,
    "travel",
  ],
  ["a chat filed elsewhere in a well", "garden", "travel", undefined, "travel"],
  [
    "a chat in its own project's well",
    "travel",
    "travel",
    undefined,
    undefined,
  ],
  [
    "a chat under a folded-in id in its well",
    "travel-2",
    "travel",
    undefined,
    undefined,
  ],
  [
    "a chat in a well under a folded-in id",
    "travel",
    "travel-2",
    undefined,
    undefined,
  ],
  ["a chat in no well", "garden", undefined, undefined, undefined],
  [
    "a chat in a deleted project's group",
    undefined,
    "old",
    undefined,
    undefined,
  ],
  [
    "a chat that turned this offer down",
    undefined,
    "travel",
    "travel",
    undefined,
  ],
  ["a chat that turned another down", undefined, "travel", "garden", "travel"],
])("offers %s", (_, chatProject, groupProject, declined, offered) => {
  expect(
    offeredProject({ chatProject, declined, groupProject, projects: PROJECTS })
      ?.id,
  ).toBe(offered);
});
