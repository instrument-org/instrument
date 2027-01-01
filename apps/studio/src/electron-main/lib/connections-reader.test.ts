import { publisher } from "@/electron-main/rpc/publisher";
import { expect, it, vi } from "vitest";

import { type KnownFacts } from "./agent-facts";
import { connectionsReader } from "./connections-reader";
import { noteSignedOut } from "./notices";

vi.mock("./notices", () => ({ noteSignedOut: vi.fn() }));

const published: string[] = [];
for (const event of ["provider-config.updated", "notices.updated"] as const) {
  publisher.subscribe(event, () => {
    published.push(event);
  });
}

type Connections = NonNullable<KnownFacts["connections"]>;

/** What was recorded and published as the workspace said its connections are these. */
function hear(connections: Connections) {
  published.length = 0;
  vi.mocked(noteSignedOut).mockClear();
  connectionsReader.facts?.({
    atWork: { chats: [], pages: [] },
    connections,
    schedules: { any: false, here: false, underWay: [], waiting: [] },
  });
  return {
    published: [...published],
    signedOut: Object.fromEntries(vi.mocked(noteSignedOut).mock.calls),
  };
}

it("records the accounts signed out and has the connections read again, only as they change", () => {
  const work = {
    id: "work",
    label: "work@example.com",
    type: "chatgpt-account",
  } as const;
  const connections: Connections = {
    accounts: [],
    disabled: [],
    keys: [],
    people: [],
    signedOut: [work],
  };
  const both = { "chatgpt-account": [work], "grok-account": [] };
  expect(hear(connections)).toEqual({
    published: ["provider-config.updated"],
    signedOut: both,
  });

  // Every change of the facts says the connections again.
  expect(hear({ ...connections })).toEqual({ published: [], signedOut: {} });

  // How loud a notice is follows the connection new chats run on.
  expect(hear({ ...connections, newChatsRunOn: { id: "work" } })).toEqual({
    published: ["provider-config.updated", "notices.updated"],
    signedOut: both,
  });

  expect(hear({ ...connections, signedOut: [] }).signedOut).toEqual({
    "chatgpt-account": [],
    "grok-account": [],
  });
});
