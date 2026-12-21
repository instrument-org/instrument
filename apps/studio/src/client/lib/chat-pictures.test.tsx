import { type ChatId } from "@instrument-org/workspace/client";
import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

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

  it("keep their place while their row is drawn as a box far from view, and only then", async () => {
    const pane = document.body.appendChild(document.createElement("div"));
    const row = () => {
      const element = pane.appendChild(document.createElement("div"));
      element.setAttribute("data-message-scroller-item", "");
      return element;
    };
    const far = row();
    const near = row();
    const { result } = renderHook(() => useChatPictures(chatId));
    const goes: (() => void)[] = [];
    act(() => {
      goes.push(
        registerChatPicture({
          chatId,
          element: card(far),
          hostPath: "/w/a.png",
        }),
        registerChatPicture({
          chatId,
          element: card(far),
          hostPath: "/w/b.png",
        }),
      );
      release.push(
        registerChatPicture({
          chatId,
          element: card(near),
          hostPath: "/w/c.png",
        }),
      );
    });
    // The far row's cards go, and then it is marked a box, as a turn far from view is drawn.
    act(() => {
      for (const go of goes) {
        go();
      }
      far.replaceChildren();
      far.setAttribute("data-placeholder", "");
    });
    await act(async () => {
      await Promise.resolve();
    });
    expect(result.current).toEqual(["/w/a.png", "/w/b.png", "/w/c.png"]);

    // A card going from a row that stays drawn takes its picture with it.
    let goesFromNear = () => {};
    act(() => {
      goesFromNear = registerChatPicture({
        chatId,
        element: card(near),
        hostPath: "/w/d.png",
      });
    });
    act(goesFromNear);
    await act(async () => {
      await Promise.resolve();
    });
    expect(result.current).toEqual(["/w/a.png", "/w/b.png", "/w/c.png"]);
  });

  it("bring the one a step shows back into view, and not the one first opened", () => {
    const pane = document.body.appendChild(document.createElement("div"));
    const bringBackIntoView = vi.fn();
    const second = card(pane);
    act(() => {
      release.push(
        registerChatPicture({
          bringBackIntoView,
          chatId,
          element: card(pane, second),
          hostPath: "/w/a.png",
        }),
        registerChatPicture({
          bringBackIntoView,
          chatId,
          element: second,
          hostPath: "/w/b.png",
        }),
      );
    });
    let stopA = () => {};
    act(() => {
      stopA = showChatPicture(chatId, "/w/a.png");
    });
    expect(bringBackIntoView).not.toHaveBeenCalled();
    // A step lets go of one picture and shows the next in the same work.
    act(() => {
      stopA();
      release.push(showChatPicture(chatId, "/w/b.png"));
    });
    expect(bringBackIntoView).toHaveBeenCalledExactlyOnceWith(second);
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
