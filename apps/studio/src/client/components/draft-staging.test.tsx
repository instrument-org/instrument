import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { applyDraftOps, type Draft, type DraftsBridge } from "@/shared/drafts";

import { itemsOf, useDraftStaging, useFolderItems } from "./draft-staging";
import {
  type AttachedItem,
  type FileToCopy,
  type PromptInputRef,
} from "./prompt-input";

// Made with the mock rather than beside it: the factory below is hoisted
// above everything this file declares.
const { sayError, stage, trash } = vi.hoisted(() => ({
  sayError: vi.fn(),
  stage: vi.fn<DraftsBridge["stage"]>(),
  trash: vi.fn<(input: unknown) => Promise<void>>(),
}));

vi.mock("@/client/drafts/store", () => ({
  stageIntoDraft: stage,
  trashFromDraft: trash,
}));

vi.mock("@/client/lib/toast", () => ({ toast: { error: sayError } }));

/** What the composer holds for bytes that arrived without a file. */
function pasted(id: string, name: string): FileToCopy {
  return {
    id,
    mimeType: "image/png",
    name,
    size: 2,
    source: { file: new Blob(["hi"]) },
    type: "file",
  };
}

/** A file dropped from a place that only lends it, as Messages does. */
function lent(id: string, file: Blob = new Blob(["hi"])): FileToCopy {
  return {
    id,
    mimeType: "video/quicktime",
    name: "IMG_1.mov",
    size: 2,
    source: { file, from: "/Users/sam/Library/Messages/Attachments/IMG_1.mov" },
    type: "file",
  };
}

/** A file whose read fails, as one the system refuses does. */
function unreadable(): Blob {
  const file = new Blob(["hi"]);
  file.arrayBuffer = () => Promise.reject(new Error("NotReadableError"));
  return file;
}

function staging() {
  return renderHook(() =>
    useDraftStaging({
      apply: () => undefined,
      draftFor: () => "d1",
      input: { current: null },
    }),
  );
}

/** Lets the staging write settle, which happens a promise later. */
async function settle() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

beforeEach(() => {
  sayError.mockReset();
  stage.mockReset();
  trash.mockReset();
  trash.mockResolvedValue(undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
});

/** A file from disk in the box, by its path. */
function fromDisk(id: string, path: string): AttachedItem {
  return {
    id,
    mimeType: "application/pdf",
    name: path.split("/").pop() ?? path,
    path,
    size: 4,
    type: "file",
  };
}

/** The drafts as the ops the staging sends leave them, by id. */
function draftsMoved(ids: string[]) {
  let drafts: Draft[] = ids.map((id) => ({
    createdAt: 1,
    id,
    updatedAt: 1,
    words: "",
  }));
  return {
    apply: (ops: Parameters<typeof applyDraftOps>[1]) => {
      drafts = applyDraftOps(drafts, ops);
    },
    attachedTo: (id: string) =>
      drafts
        .find((draft) => draft.id === id)
        ?.attached?.map((item) => item.path),
  };
}

describe("a paste that lands after the box moved on", () => {
  it("is added to the draft it was pasted into, beside what that draft had, and to no other", async () => {
    let land = (_written: { path: string; size: number }) => {};
    stage.mockReturnValue(
      new Promise((resolve) => {
        land = resolve;
      }),
    );
    let box = "d1";
    const drafts = draftsMoved(["d1", "d2"]);
    const { result } = renderHook(() =>
      useDraftStaging({
        apply: drafts.apply,
        draftFor: () => box,
        input: { current: null },
      }),
    );

    act(() => {
      result.current.keepItems([
        fromDisk("f", "/Users/sam/quote.pdf"),
        pasted("i1", "image.png"),
      ]);
    });
    box = "d2";
    act(() => {
      result.current.keepItems([fromDisk("g", "/Users/sam/notes.pdf")]);
    });
    land({ path: "/ws/Drafts/d1/image.png", size: 2 });
    await settle();

    expect(drafts.attachedTo("d1")).toEqual([
      "/Users/sam/quote.pdf",
      "/ws/Drafts/d1/image.png",
    ]);
    expect(drafts.attachedTo("d2")).toEqual(["/Users/sam/notes.pdf"]);
  });
});

describe("an item the box no longer holds", () => {
  it("is taken out of its draft by its path, leaving the rest", async () => {
    stage.mockResolvedValue({ path: "/ws/Drafts/d1/image.png", size: 2 });
    const drafts = draftsMoved(["d1"]);
    const { result } = renderHook(() =>
      useDraftStaging({
        apply: drafts.apply,
        draftFor: () => "d1",
        input: { current: null },
      }),
    );
    const paste = pasted("i1", "image.png");
    const quote = fromDisk("f", "/Users/sam/quote.pdf");
    const notes = fromDisk("g", "/Users/sam/notes.pdf");

    act(() => {
      result.current.keepItems([quote, notes, paste]);
    });
    await settle();
    act(() => {
      result.current.keepItems([notes, paste]);
    });
    act(() => {
      result.current.removeItem(paste);
      result.current.keepItems([notes]);
    });

    expect(drafts.attachedTo("d1")).toEqual(["/Users/sam/notes.pdf"]);
  });
});

describe("a draft's pasted files at send", () => {
  it("sends the name the file was written under, not the one pasted twice", async () => {
    stage.mockResolvedValue({
      path: "/ws/Drafts/2026-10-17/image 2.png",
      size: 2,
    });
    const { result } = staging();

    const paste = pasted("i1", "image.png");
    act(() => {
      result.current.keepItems([paste]);
    });
    await settle();

    const [file] = (await result.current.filesOf([paste])) ?? [];

    expect(file).toEqual({
      filename: "image 2.png",
      mimeType: "image/png",
      path: "/ws/Drafts/2026-10-17/image 2.png",
      size: 2,
    });
  });

  it("sends the paste the box still holds, not one taken out before it", async () => {
    stage
      .mockResolvedValueOnce({ path: "/ws/Drafts/d/image.png", size: 2 })
      .mockResolvedValueOnce({ path: "/ws/Drafts/d/image 2.png", size: 2 });
    const { result } = staging();

    act(() => {
      result.current.keepItems([pasted("i1", "image.png")]);
    });
    await settle();
    // Taken out of the box, and another of the same name pasted after it.
    const second = pasted("i2", "image.png");
    act(() => {
      result.current.keepItems([second]);
    });
    await settle();

    const [file] = (await result.current.filesOf([second])) ?? [];

    expect(file).toMatchObject({ path: "/ws/Drafts/d/image 2.png" });
  });
});

describe("a file that is only lent", () => {
  const COPY = { path: "/ws/Drafts/d1/IMG_1.mov", size: 2 };

  /** A box given `item`, with what its host tells it to change. */
  function given(item: FileToCopy, draftFor?: () => string) {
    const mergeItems = vi.fn<PromptInputRef["mergeItems"]>();
    const { result } = renderHook(() =>
      useDraftStaging({
        ...(draftFor && { draftFor }),
        input: { current: { mergeItems } },
      }),
    );
    act(() => {
      result.current.keepItems([item]);
    });
    return { mergeItems, result };
  }

  it("is copied by main from where it lies, none of it read here, and holds a send until it is whole", async () => {
    let land = (_: typeof COPY) => {};
    stage.mockReturnValue(
      new Promise((resolve) => {
        land = resolve;
      }),
    );
    const item = lent("i1", unreadable());
    const { result } = given(item, () => "d1");
    expect(stage.mock.calls).toEqual([
      [
        {
          content: { path: item.source.from },
          draftId: "d1",
          itemId: "i1",
          name: "IMG_1.mov",
        },
      ],
    ]);

    const sent = vi.fn();
    void result.current.filesOf([item]).then(sent);
    // The box empties at the press.
    act(() => {
      result.current.keepItems([]);
    });
    await settle();
    expect(sent).not.toHaveBeenCalled();

    land(COPY);
    await vi.waitFor(() => {
      expect(sent).toHaveBeenCalledWith([
        {
          filename: "IMG_1.mov",
          mimeType: "video/quicktime",
          ...COPY,
        },
      ]);
    });
  });

  it("is read here where main may not read it", async () => {
    stage.mockResolvedValueOnce(null).mockResolvedValueOnce(COPY);
    const item = lent("i1");
    const { result } = given(item, () => "d1");

    await expect(result.current.filesOf([item])).resolves.toMatchObject([COPY]);
    const read = stage.mock.lastCall?.[0].content;
    expect(read && "byteLength" in read && [...read]).toEqual([104, 105]);
    expect(sayError).not.toHaveBeenCalled();
  });

  it.each([
    ["neither main nor the window may read it", null, unreadable()],
    ["the disk is full", new Error("ENOSPC"), new Blob(["hi"])],
  ])(
    "leaves the box with a toast, and stops its send, where %s",
    async (_case, answer, file) => {
      if (answer === null) {
        stage.mockResolvedValue(null);
      } else {
        stage.mockRejectedValue(answer);
      }
      const item = lent("i1", file);
      const { mergeItems, result } = given(item, () => "d1");
      const sent = result.current.filesOf([item]);
      act(() => {
        result.current.keepItems([]);
      });

      await expect(sent).rejects.toThrow("IMG_1.mov");
      expect(sayError).toHaveBeenCalledOnce();
      expect(sayError.mock.calls[0]?.[0]).toBe("Couldn’t attach the file");

      // The send that failed puts back what the box had.
      stage.mockClear();
      act(() => {
        result.current.keepItems([item]);
      });
      expect(mergeItems).toHaveBeenLastCalledWith({ added: [], gone: ["i1"] });
      expect(stage).not.toHaveBeenCalled();
    },
  );

  it("says nothing of a copy its draft was thrown away under", async () => {
    let refuse = (_: Error) => {};
    stage.mockReturnValue(
      new Promise((_resolve, reject) => {
        refuse = reject;
      }),
    );
    const { result } = given(lent("i1"), () => "d1");
    act(() => {
      result.current.keepItems([]);
    });
    refuse(new Error("Draft d1 was thrown away"));
    await settle();
    expect(sayError).not.toHaveBeenCalled();
  });

  it("goes from a box with no draft as a temporary copy", async () => {
    stage.mockResolvedValue({ path: "/tmp/i1/IMG_1.mov", size: 2 });
    const item = lent("i1");
    const { result } = given(item);
    expect(stage).toHaveBeenCalledWith(
      expect.objectContaining({ draftId: undefined }),
    );
    await expect(result.current.filesOf([item])).resolves.toMatchObject([
      { path: "/tmp/i1/IMG_1.mov", temporary: true },
    ]);
  });
});

describe("a paste that cannot be read whole", () => {
  it("leaves the box with a toast rather than going empty", async () => {
    const file = new Blob(["hi"]);
    file.arrayBuffer = () => Promise.resolve(new ArrayBuffer(0));
    const mergeItems = vi.fn<PromptInputRef["mergeItems"]>();
    const { result } = renderHook(() =>
      useDraftStaging({
        draftFor: () => "d1",
        input: { current: { mergeItems } },
      }),
    );
    act(() => {
      result.current.keepItems([
        { ...pasted("i1", "image.png"), source: { file } },
      ]);
    });
    await vi.waitFor(() => {
      expect(sayError).toHaveBeenCalledOnce();
    });
    expect(mergeItems).toHaveBeenCalledWith({ added: [], gone: ["i1"] });
    expect(stage).not.toHaveBeenCalled();
  });
});

describe("an item taken out of the box", () => {
  it("is no longer its draft's while it is copied, nor once the copy lands in a box drawn before too", async () => {
    let land = (_: { path: string; size: number }) => {};
    stage.mockReturnValue(
      new Promise((resolve) => {
        land = resolve;
      }),
    );
    const item = lent("i1");
    let [draft]: (Draft | undefined)[] = [
      {
        copying: [
          {
            from: "/Users/sam/Library/Messages/Attachments/IMG_1.mov",
            id: "i1",
            mediaType: "video/quicktime",
            name: "IMG_1.mov",
            size: 2,
          },
        ],
        createdAt: 1,
        id: "d1",
        updatedAt: 1,
        words: "",
      },
    ];
    const open = () =>
      renderHook(() =>
        useDraftStaging({
          apply: (ops) => {
            [draft] = applyDraftOps(draft ? [draft] : [], ops);
          },
          draftFor: () => "d1",
          input: { current: null },
        }),
      );
    for (const { result } of [open(), open()]) {
      act(() => {
        result.current.keepItems([item]);
      });
      if (stage.mock.calls.length === 2) {
        result.current.removeItem(item);
      }
    }
    expect(draft).not.toHaveProperty("copying");

    land({ path: "/ws/Drafts/d1/IMG_1.mov", size: 2 });
    await settle();
    expect(trash).toHaveBeenCalledOnce();
    expect(draft).not.toHaveProperty("attached");
  });

  it("goes to the Trash by its path", () => {
    const { result } = staging();
    result.current.removeItem({
      id: "f",
      mimeType: "application/pdf",
      name: "quote.pdf",
      path: "/ws/Drafts/d/quote.pdf",
      size: 4,
      type: "file",
    });
    expect(trash).toHaveBeenCalledWith({
      draftId: "d1",
      path: "/ws/Drafts/d/quote.pdf",
    });
  });

  it("goes to the Trash once its paste lands, where it was taken out while being written, and holds a send until then", async () => {
    let land = (_: { path: string; size: number }) => {};
    stage.mockReturnValue(
      new Promise((resolve) => {
        land = resolve;
      }),
    );
    const { result } = staging();
    const item = pasted("i1", "image.png");
    act(() => {
      result.current.keepItems([item]);
    });
    result.current.removeItem(item);
    let isReady = false;
    void result.current.whenRemoved("d1").then(() => {
      isReady = true;
    });
    await settle();
    expect(trash).not.toHaveBeenCalled();
    expect(isReady).toBe(false);

    land({ path: "/ws/Drafts/d/image.png", size: 2 });
    await settle();
    await vi.waitFor(() => {
      expect(isReady).toBe(true);
    });

    expect(trash).toHaveBeenCalledWith({
      draftId: "d1",
      path: "/ws/Drafts/d/image.png",
    });
    expect(result.current.knows("/ws/Drafts/d/image.png")).toBe(false);
  });

  /** A box writing into `d1`, with an item just taken out whose move to the Trash has not answered. */
  async function takenOut(item: AttachedItem) {
    let answer: { move: () => void; refuse: () => void } | undefined;
    trash.mockReturnValue(
      new Promise((resolve, reject) => {
        answer = {
          move: resolve,
          refuse: () => {
            reject(new Error("In use"));
          },
        };
      }),
    );
    stage.mockResolvedValue({ path: "/ws/Drafts/d1/image.png", size: 2 });
    const mergeItems = vi.fn<PromptInputRef["mergeItems"]>();
    const { rerender, result } = renderHook(
      ({ box }) =>
        useDraftStaging({
          apply: () => undefined,
          draftFor: () => box,
          input: { current: { mergeItems } },
        }),
      { initialProps: { box: "d1" } },
    );
    act(() => {
      result.current.keepItems([item]);
    });
    await settle();
    result.current.removeItem(item);
    const back = () =>
      mergeItems.mock.calls.flatMap(([{ added }]) =>
        added.map((each) => "path" in each && each.path),
      );
    return { answer, back, rerender, result };
  }

  it("holds its draft's send until it is out of the folder, and no other's", async () => {
    const { answer, back, result } = await takenOut(
      fromDisk("f", "/ws/Drafts/d1/quote.pdf"),
    );
    let isReady = false;
    void result.current.whenRemoved("d1").then(() => {
      isReady = true;
    });
    await result.current.whenRemoved("d2");
    await settle();
    expect(isReady).toBe(false);

    answer?.move();
    await settle();
    expect(isReady).toBe(true);
    expect(back()).toEqual([]);
  });

  it.each([
    ["a file from disk", fromDisk("f", "/ws/Drafts/d1/quote.pdf")],
    ["a paste", pasted("i1", "image.png")],
  ])(
    "is back in the box, and its send stopped, where %s could not be moved",
    async (_case, item) => {
      const { answer, back, result } = await takenOut(item);
      const ready = result.current.whenRemoved("d1");
      answer?.refuse();

      await expect(ready).rejects.toThrow("In use");
      expect(back()).toEqual([
        "path" in item ? item.path : "/ws/Drafts/d1/image.png",
      ]);
      // Said once: the item is in the box, so the next send takes it.
      await expect(result.current.whenRemoved("d1")).resolves.toEqual([]);
    },
  );

  it("stays out of a box that has moved on to another draft", async () => {
    const { answer, back, rerender } = await takenOut(
      fromDisk("f", "/ws/Drafts/d1/quote.pdf"),
    );
    rerender({ box: "d2" });
    answer?.refuse();
    await settle();
    expect(back()).toEqual([]);
  });
});

describe("a paste that could not be written", () => {
  it("stays in the box, its only copy, as its draft goes", async () => {
    stage
      .mockRejectedValueOnce(new Error("The disk is full"))
      .mockResolvedValueOnce({ path: "/ws/Drafts/d1/kept.png", size: 2 });
    const held = [pasted("lost", "lost.png"), pasted("kept", "kept.png")];
    const mergeItems = vi.fn<PromptInputRef["mergeItems"]>();
    const input = {
      current: { mergeItems, snapshot: () => ({ items: held, prompt: "" }) },
    };
    const draft: Draft = { createdAt: 1, id: "d1", updatedAt: 1, words: "" };
    const { rerender, result } = renderHook(
      ({ shown }: { shown: Draft | undefined }) => {
        const box = useDraftStaging({
          apply: () => undefined,
          draftFor: () => shown?.id,
          input,
        });
        useFolderItems({ draft: shown, input, staging: box });
        return box;
      },
      { initialProps: { shown: draft as Draft | undefined } },
    );
    act(() => {
      result.current.keepItems(held);
    });
    await settle();

    rerender({ shown: undefined });

    expect(mergeItems).toHaveBeenLastCalledWith({ added: [], gone: ["kept"] });
  });
});

describe("a box following its draft's folder", () => {
  const file = (name: string) => ({
    kind: "file" as const,
    mediaType: "image/png",
    name,
    path: `/ws/Drafts/d/${name}`,
    size: 2,
  });
  const withFolder = (names: string[]): Draft => ({
    createdAt: 1,
    id: "d1",
    ...(names.length > 0 ? { inFolder: names.map(file) } : {}),
    updatedAt: 1,
    words: "",
  });

  function follow({
    held = [file("a.png")].map((item) => ({
      id: "held",
      mimeType: item.mediaType,
      name: item.name,
      path: item.path,
      size: item.size,
      type: "file" as const,
    })),
    knows = () => false,
    forget = () => [],
  }: {
    forget?: (path: string) => string[];
    held?: AttachedItem[];
    knows?: (path: string) => boolean;
  } = {}) {
    const mergeItems = vi.fn<PromptInputRef["mergeItems"]>();
    const input = {
      current: { mergeItems, snapshot: () => ({ items: held, prompt: "" }) },
    };
    const hook = renderHook(
      ({ draft }: { draft: Draft | undefined }) => {
        useFolderItems({
          draft,
          input,
          staging: { forget, isUnwritten: () => false, knows },
        });
      },
      { initialProps: { draft: withFolder(["a.png"]) as Draft | undefined } },
    );
    return { hook, mergeItems };
  }

  it("adds a file dropped into the folder and drops one taken out, not what it opened with", () => {
    const { hook, mergeItems } = follow();
    expect(mergeItems).not.toHaveBeenCalled();

    hook.rerender({ draft: withFolder(["a.png", "b.png"]) });
    expect(mergeItems).toHaveBeenLastCalledWith({
      added: [expect.objectContaining({ path: "/ws/Drafts/d/b.png" })],
      gone: [],
    });

    hook.rerender({ draft: withFolder(["b.png"]) });
    expect(mergeItems).toHaveBeenLastCalledWith({
      added: [],
      gone: ["/ws/Drafts/d/a.png"],
    });
  });

  it("shows a file elsewhere that another box on the draft was given, until that box lets it go", () => {
    const { hook, mergeItems } = follow();
    const quote = { ...file("quote.pdf"), path: "/Users/sam/quote.pdf" };
    const draft = {
      ...withFolder(["a.png"]),
      attached: [file("a.png")],
      folder: "/ws/Drafts/d",
    };
    hook.rerender({ draft: { ...draft, attached: [file("a.png"), quote] } });
    expect(mergeItems.mock.lastCall?.[0]).toMatchObject({
      added: [{ path: quote.path }],
      gone: [],
    });

    hook.rerender({ draft });
    expect(mergeItems.mock.lastCall?.[0]).toMatchObject({
      added: [],
      gone: [quote.path],
    });

    // A reply another side of the split made as the file was dropped on it.
    hook.rerender({ draft: { ...draft, attached: [quote], id: "d2" } });
    expect(mergeItems.mock.lastCall?.[0].added).toMatchObject([
      { path: quote.path },
    ]);
  });

  it("empties as its draft goes, sent from another window, and has it all again should the draft come back", () => {
    const quote = { ...file("quote.png"), path: "/Users/sam/quote.png" };
    const held = [fromDisk("f", quote.path), pasted("i1", "a.png")];
    const { hook, mergeItems } = follow({ held });
    hook.rerender({ draft: undefined });
    expect(mergeItems).toHaveBeenLastCalledWith({
      added: [],
      gone: [quote.path, "i1"],
    });

    held.length = 0;
    hook.rerender({ draft: { ...withFolder(["a.png"]), attached: [quote] } });
    expect(
      mergeItems.mock.lastCall?.[0].added.map(
        (item) => "path" in item && item.path,
      ),
    ).toEqual([quote.path, "/ws/Drafts/d/a.png"]);
  });

  it("leaves out a paste the box already shows by its bytes", () => {
    const { hook, mergeItems } = follow({
      knows: (path) => path === "/ws/Drafts/d/pasted.png",
    });
    hook.rerender({ draft: withFolder(["a.png", "pasted.png"]) });
    expect(mergeItems).not.toHaveBeenCalled();
  });

  it("adds what the folder has that a box put back from where it was put away does not show", () => {
    const { mergeItems } = follow({ held: [] });
    expect(mergeItems).toHaveBeenCalledWith(
      expect.objectContaining({
        added: [expect.objectContaining({ path: "/ws/Drafts/d/a.png" })],
        gone: [],
      }),
    );
  });

  it("drops a file that left the folder while the box was put away", () => {
    const mergeItems = vi.fn<PromptInputRef["mergeItems"]>();
    const input = {
      current: { mergeItems, snapshot: () => ({ items: [], prompt: "" }) },
    };
    renderHook(() => {
      useFolderItems({
        draft: { ...withFolder(["kept.png"]), folder: "/ws/Drafts/d" },
        input,
        staging: {
          forget: () => [],
          isUnwritten: () => false,
          knows: () => false,
        },
      });
    });
    const keep = mergeItems.mock.calls[0]?.[0].keep;
    expect(keep?.("/ws/Drafts/d/removed.png")).toBe(false);
    expect(keep?.("/ws/Drafts/d/kept.png")).toBe(true);
    expect(keep?.("/Users/sam/notes.txt")).toBe(true);
    expect(keep?.("/ws/Drafts/d 2/other.png")).toBe(true);
  });

  it("leaves out what the draft records the box was given, which a restore has not drawn yet", () => {
    const mergeItems = vi.fn<PromptInputRef["mergeItems"]>();
    // The box's snapshot still reads the render before the restore.
    const input = {
      current: { mergeItems, snapshot: () => ({ items: [], prompt: "" }) },
    };
    renderHook(() => {
      useFolderItems({
        draft: {
          ...withFolder(["image 2.png"]),
          attached: [file("image 2.png")],
        },
        input,
        staging: {
          forget: () => [],
          isUnwritten: () => false,
          knows: () => false,
        },
      });
    });
    expect(mergeItems).not.toHaveBeenCalled();
  });

  it("takes out a paste the box shows by its bytes when its file leaves the folder", () => {
    const { hook, mergeItems } = follow({
      forget: (path) => (path === "/ws/Drafts/d/a.png" ? ["paste-1"] : []),
    });
    hook.rerender({ draft: withFolder([]) });
    expect(mergeItems).toHaveBeenLastCalledWith({
      added: [],
      gone: ["/ws/Drafts/d/a.png", "paste-1"],
    });
  });

  const video = {
    from: "/Users/sam/Library/Messages/Attachments/IMG_1.mov",
    id: "i1",
    mediaType: "video/quicktime",
    name: "IMG_1.mov",
    size: 2,
  };
  /** The same file as the box it was dropped on had it, by its path alone. */
  const inBox = { ...lent("i1"), source: { from: video.from } };

  it("opens with a file being copied as the item it was given as, which joins the copy", () => {
    const [item] = itemsOf({ ...withFolder([]), copying: [video] });
    expect(item).toEqual(inBox);
  });

  it("adds a file being copied that a box put back from where it was put away does not show", () => {
    const { hook, mergeItems } = follow();
    hook.rerender({
      draft: { ...withFolder(["a.png"]), copying: [video], id: "d2" },
    });
    expect(mergeItems.mock.lastCall?.[0].added).toEqual([inBox]);
  });

  it("opens with what the composer was given and what the folder has, each once", () => {
    const items = itemsOf({
      ...withFolder(["a.png", "b.png"]),
      attached: [file("a.png")],
    });
    expect(items.map((item) => ("path" in item ? item.path : ""))).toEqual([
      "/ws/Drafts/d/a.png",
      "/ws/Drafts/d/b.png",
    ]);
  });
});
