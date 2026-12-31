import { NO_MODELS_THERE } from "@/tests/model-elsewhere";
import { renderWithProviders } from "@/tests/render";
import { AIGatewayModelURI } from "@instrument-org/ai-gateway/client";
import { ChatIdSchema } from "@instrument-org/workspace/client";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { createRef } from "react";
import { afterEach, expect, it, vi } from "vitest";

import {
  type AttachedItem,
  type FileToCopy,
  PromptInput,
  type PromptInputRef,
} from "./prompt-input";

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient(),
}));
vi.mock("@/client/components/theme-provider", () => ({
  useTheme: () => ({ setTheme: () => undefined, theme: "system" }),
}));

afterEach(() => {
  vi.unstubAllGlobals();
});

const LENT = "/Users/sam/Library/Messages/Attachments/ab/photo.png";
const OWN = "/Users/sam/Downloads/photo.png";

/** A chat's box, with what it has. */
function openBox(onSubmit: (value: object) => void = () => undefined) {
  const ref = createRef<PromptInputRef>();
  let items: AttachedItem[] = [];
  const { container } = renderWithProviders(
    <PromptInput
      draftKey={{
        chatId: ChatIdSchema.parse("2026-10-21-trip"),
        scope: "chat",
      }}
      isLoading={false}
      modelElsewhere={NO_MODELS_THERE}
      modelURI={AIGatewayModelURI.Schema.parse(
        "test/model?provider=openrouter&providerConfigId=x",
      )}
      onItemsChange={(current) => {
        items = current;
      }}
      onModelChange={() => undefined}
      onSubmit={onSubmit}
      ref={ref}
    />,
  );
  return { box: ref, container, items: () => items };
}

/** What the box has of a file it is given, which lies at `path`. */
async function given(file: File, path: string) {
  vi.stubGlobal("api", { ...window.api, getFilePath: () => path });
  const { container, items } = openBox();
  const input = container.querySelector("input[type=file]");
  if (!input) {
    throw new Error("No file input");
  }
  fireEvent.change(input, { target: { files: [file] } });
  await waitFor(() => {
    expect(items()).toHaveLength(1);
  });
  return items()[0];
}

it.each([
  [
    "is copied from where it lies when that only lends it",
    LENT,
    { from: LENT },
  ],
  ["is its own bytes when it lies nowhere", "", {}],
])("a picture %s, with its preview", async (_case, path, from) => {
  const file = new File(["hi"], "photo.png", { type: "image/png" });
  const item = await given(file, path);
  expect(item).toMatchObject({
    source: { file, ...from },
    url: "data:image/png;base64,aGk=",
  });
  expect(item).not.toHaveProperty("path");
});

it("a picture of the person's own stays where it lies", async () => {
  const file = new File(["hi"], "photo.png", { type: "image/png" });
  const item = await given(file, OWN);
  expect(item).toMatchObject({ path: OWN });
  expect(item).not.toHaveProperty("source");
});

it("a file given twice is one item, and another of its name is one of its own", () => {
  const paths = new Map<File, string>();
  vi.stubGlobal("api", {
    ...window.api,
    getFilePath: (file: File) => paths.get(file) ?? "",
  });
  const { box, container, items } = openBox();
  const give = (path: string, lastModified = 1) => {
    // With no type, so it lands at once, with no preview read first.
    const file = new File(["hi"], "photo.png", { lastModified });
    paths.set(file, path);
    const input = container.querySelector("input[type=file]");
    if (!input) {
      throw new Error("No file input");
    }
    fireEvent.change(input, { target: { files: [file] } });
  };
  // As a box has a file another window's box on the same draft was given.
  act(() => {
    box.current?.mergeItems({
      added: [
        {
          id: "i1",
          mimeType: "image/png",
          name: "photo.png",
          path: OWN,
          size: 2,
          type: "file",
        },
      ],
      gone: [],
    });
  });
  give(OWN);
  give(LENT);
  give(LENT);
  // The owner of a lent file's place wrote another file there.
  give(LENT, 2);
  give("/Users/sam/Desktop/photo.png");
  give("");
  give("");
  expect(
    items().map((item) => ("path" in item ? item.path : item.source.from)),
  ).toEqual([
    OWN,
    LENT,
    LENT,
    "/Users/sam/Desktop/photo.png",
    undefined,
    undefined,
  ]);
});

it("a file sent with no words asks for a review of it, in words its draft does not keep", () => {
  const onSubmit = vi.fn();
  const { box } = openBox(onSubmit);
  act(() => {
    box.current?.swapIn({
      items: [
        {
          id: "i1",
          mimeType: "image/png",
          name: "photo.png",
          path: OWN,
          size: 2,
          type: "file",
        },
      ],
      prompt: "",
    });
  });
  fireEvent.click(screen.getByRole("button", { name: /^send/i }));
  expect(onSubmit).toHaveBeenCalledWith(
    expect.objectContaining({
      prompt: "Review the 1 added file to help with this request.",
      words: "",
    }),
  );
});

it("a file being copied shows once in a box put back with it, which its draft says is being copied too", () => {
  const { box, items } = openBox();
  const copying = (source: FileToCopy["source"]): FileToCopy => ({
    id: "i1",
    mimeType: "video/quicktime",
    name: "clip.mov",
    size: 2,
    source,
    type: "file",
  });
  const putBack = copying({ file: new Blob(["hi"]), from: LENT });
  act(() => {
    // One after the other before the box draws, as a tab brought back does.
    box.current?.swapIn({ items: [putBack], prompt: "" });
    box.current?.mergeItems({ added: [copying({ from: LENT })], gone: [] });
  });
  expect(items()).toEqual([putBack]);
});
