import { type ChatId } from "@instrument-org/workspace/client";
import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import {
  registerChatPicture,
  showChatPicture,
  useChatPictures,
  useIsChatPictureShown,
} from "./chat-pictures";

const chatId = "chat-a" as ChatId;
const otherChat = "chat-b" as ChatId;
let release: (() => void)[] = [];

/** A card in the chat's pane, `at` its place in the transcript. */
function card(pane: HTMLElement, at?: Element) {
  const element = document.createElement("button");
  pane.insertBefore(element, at ?? null);
  return element;
}

afterEach(() => {
  for (const done of release) {
    done();
  }
  release = [];
  document.body.replaceChildren();
});

describe("a chat's pictures", () => {
  it("are in the order the chat shows them, each once, whatever order they arrived in", () => {
    const pane = document.body.appendChild(document.createElement("div"));
    const last = card(pane);
    const first = card(pane, last);
    const { result } = renderHook(() => useChatPictures(chatId));
    act(() => {
      release.push(
        registerChatPicture({ chatId, element: last, hostPath: "/w/c.png" }),
        registerChatPicture({ chatId, element: first, hostPath: "/w/a.png" }),
        registerChatPicture({
          chatId,
          element: card(pane, last),
          hostPath: "/w/b.png",
        }),
        registerChatPicture({
          chatId,
          element: card(pane),
          hostPath: "/w/a.png",
        }),
        registerChatPicture({
          chatId: otherChat,
          element: card(pane),
          hostPath: "/w/z.png",
        }),
      );
    });
    expect(result.current).toEqual(["/w/a.png", "/w/b.png", "/w/c.png"]);
  });

  it("lose a picture once its card goes", () => {
    const pane = document.body.appendChild(document.createElement("div"));
    const { result } = renderHook(() => useChatPictures(chatId));
    let goes = () => {};
    act(() => {
      release.push(
        registerChatPicture({
          chatId,
          element: card(pane),
          hostPath: "/w/a.png",
        }),
      );
      goes = registerChatPicture({
        chatId,
        element: card(pane),
        hostPath: "/w/b.png",
      });
    });
    expect(result.current).toEqual(["/w/a.png", "/w/b.png"]);
    act(goes);
    expect(result.current).toEqual(["/w/a.png"]);
  });

  it("mark the one a tab beside the chat shows, until another takes its place", () => {
    const { result } = renderHook(() => ({
      a: useIsChatPictureShown(chatId, "/w/a.png"),
      b: useIsChatPictureShown(chatId, "/w/b.png"),
    }));
    let stopA = () => {};
    act(() => {
      stopA = showChatPicture(chatId, "/w/a.png");
    });
    expect(result.current).toEqual({ a: true, b: false });
    act(() => {
      release.push(showChatPicture(chatId, "/w/b.png"));
      // Letting go of a picture another already took the place of leaves that one marked.
      stopA();
    });
    expect(result.current).toEqual({ a: false, b: true });
  });
});
