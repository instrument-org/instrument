import { promptDraftRefAtom } from "@/client/atoms/prompt-value";
import {
  PromptEditor,
  type PromptEditorRef,
} from "@/client/components/prompt-editor";
import { NEW_SKILL_ASK } from "@/client/lib/new-skill-ask";
import { renderWithProviders } from "@/tests/render";
import { act, renderHook } from "@testing-library/react";
import { createStore, Provider } from "jotai";
import { createRef, type ReactNode } from "react";
import { expect, it, vi } from "vitest";

import { useScreenWays } from "./use-screen-ways";
import { seedWindowTabsAtom, useWindowTabs } from "./window-tabs";

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient(),
}));
vi.mock("./apps-by-slug", () => ({
  namesService: () => false,
  useAppsBySlug: () => new Map(),
}));

const GROUP = "g";
const SETTINGS = "tab_settings";
const NEW_CHAT = "tab_new_chat";

/** Settings with the keyboard on the left, a new chat's box on the right with `typed` in it. */
function settingsBesideNewChat(typed = "") {
  const store = createStore();
  store.set(seedWindowTabsAtom, {
    activeByGroup: { [GROUP]: SETTINGS },
    besideByGroup: { [GROUP]: NEW_CHAT },
    groups: {},
    tabs: [
      { group: GROUP, href: "/settings/skills", id: SETTINGS, kind: "screen" },
      { group: GROUP, href: "/chats", id: NEW_CHAT, kind: "screen", side: 1 },
    ],
  });
  const editor = createRef<PromptEditorRef>();
  renderWithProviders(
    <PromptEditor
      apps={[]}
      autoFocus={false}
      bounds={null}
      defaultValue={typed}
      disabled={false}
      onChange={() => undefined}
      onPaste={() => false}
      onSubmit={() => undefined}
      ref={editor}
      skills={[]}
    />,
  );
  store.set(
    promptDraftRefAtom({ scope: "newChat", tabId: NEW_CHAT }),
    editor.current,
  );
  const { result } = renderHook(
    () => {
      const windowTabs = useWindowTabs();
      // Only `ask` is called, which reads no other part of the window.
      const ways = useScreenWays({
        windowTabs,
      } as unknown as Parameters<typeof useScreenWays>[0]);
      return { ways, windowTabs };
    },
    {
      wrapper: ({ children }: { children: ReactNode }) => (
        <Provider store={store}>{children}</Provider>
      ),
    },
  );
  return {
    ask: () => {
      act(() => {
        result.current.ways.ask(NEW_SKILL_ASK, { from: SETTINGS });
      });
    },
    editor,
    keyboardSide: () => result.current.windowTabs.layoutOf(GROUP).focused,
  };
}

it("adds a line a button hands over once, however often it is pressed, after what was typed", () => {
  const { ask, editor } = settingsBesideNewChat("Mine first.");
  ask();
  ask();
  expect(editor.current?.getValue()).toBe(`Mine first. ${NEW_SKILL_ASK}`);

  // Words typed after it are the person's, and a press then adds the line anew.
  act(() => {
    editor.current?.insertText("sorts receipts");
  });
  ask();
  expect(editor.current?.getValue()).toBe(
    `Mine first. ${NEW_SKILL_ASK}sorts receipts ${NEW_SKILL_ASK}`,
  );
});

it("gives the side the box is on the keyboard, on every press", () => {
  const { ask, editor, keyboardSide } = settingsBesideNewChat(NEW_SKILL_ASK);
  expect(keyboardSide()).toBe(0);
  ask();
  expect(keyboardSide()).toBe(1);
  expect(document.activeElement?.className).toContain("prompt-editor");
  expect(editor.current?.isCaretAtEnd()).toBe(true);
});
