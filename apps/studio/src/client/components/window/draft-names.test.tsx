import { type WindowTab } from "@/client/atoms/window";
import { renderWithProviders } from "@/tests/render";
import { type ChatId } from "@instrument-org/workspace/client";
import { describe, expect, it, vi } from "vitest";

import { type Chat } from "./chats";
import { groupsPastTheirDraft } from "./draft-names";
import { GroupRowLines } from "./group-row-lines";
import { RowSourcesContext } from "./row-half";
import { joinTabGroups, splitTabGroups } from "./tab-members";
import { type WindowTabs, withGroupOwn } from "./tab-model";
import { chatHref, newChatHref } from "./window-href";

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

const GROUP = "group:a";
const CHAT = "2026-12-11-weekend-in-porto-a1b2" as ChatId;
const TITLE = "A weekend in Porto";
const REPLY = "Here’s your weekend in Porto.";

const draftTab: WindowTab = {
  group: GROUP,
  href: newChatHref("draft-1"),
  id: "screen-1",
  kind: "screen",
};
const chatTab: WindowTab = { ...draftTab, href: chatHref(CHAT) };

/** The group as Getting started lists it, its one tab on its draft, then however the person named it. */
function listed(change: { name?: string } = {}): WindowTabs {
  const named = withGroupOwn(
    { activeByGroup: { [GROUP]: draftTab.id }, tabs: [draftTab] },
    GROUP,
    { name: "Make a page", namedForDraft: "draft-1" },
  );
  return "name" in change ? withGroupOwn(named, GROUP, change) : named;
}

/** The tabs once the draft was sent and its tab went to the chat, through a relaunch, with the upkeep's change made. */
function afterSend(state: WindowTabs): WindowTabs {
  const sent = joinTabGroups(splitTabGroups({ ...state, tabs: [chatTab] }));
  return groupsPastTheirDraft(sent.groups ?? {}, sent.tabs).reduce(
    (each, group) =>
      withGroupOwn(each, group, {
        name: undefined,
        namedForDraft: undefined,
      }),
    sent,
  );
}

function rowLines(state: WindowTabs) {
  const chat = {
    archived: false,
    id: CHAT,
    lastUserMessageAt: 0,
    latest: { at: 0, kind: "reply", text: REPLY },
    status: "idle",
    title: TITLE,
    unread: false,
  };
  renderWithProviders(
    <RowSourcesContext
      value={{
        // A stand-in for the whole wire row: the row reads only these.
        chats: [chat as unknown as Chat],
        drafts: [],
      }}
    >
      <GroupRowLines
        chatTitles={new Map([[CHAT, TITLE]])}
        isOnScreen={false}
        name={state.groups?.[GROUP]?.name}
        sides={[{ tabs: [chatTab], up: chatTab }]}
      />
    </RowSourcesContext>,
  );
  return [...document.querySelectorAll("[data-row-half] > div")].map(
    (line) => line.textContent,
  );
}

describe("a Getting started group once its chat starts", () => {
  it("drops its name, so its row shows the chat's title and last reply", () => {
    expect(rowLines(afterSend(listed()))).toEqual([TITLE, REPLY]);
  });

  it("keeps a name the person gave it", () => {
    expect(afterSend(listed({ name: "Porto" })).groups?.[GROUP]?.name).toBe(
      "Porto",
    );
  });

  it("drops its name once another chat opens beside the draft", () => {
    const state = listed();
    const beside = { ...chatTab, id: "screen-2" };
    expect(
      groupsPastTheirDraft(state.groups ?? {}, [...state.tabs, beside]),
    ).toEqual([GROUP]);
  });

  it("keeps its name while its tab is still on the draft", () => {
    const state = listed();
    expect(groupsPastTheirDraft(state.groups ?? {}, state.tabs)).toEqual([]);
  });
});
