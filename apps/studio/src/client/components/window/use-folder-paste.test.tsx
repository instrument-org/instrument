import { filesCutAtom } from "@/client/atoms/window";
import { fireEvent, render } from "@testing-library/react";
import { createStore, Provider } from "jotai";
import { useRef } from "react";
import { expect, it, vi } from "vitest";

import { type useFolderDrop } from "./use-folder-drop";

const clipboardFiles = vi.hoisted(() => vi.fn());
vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient({
    files: { clipboardFiles: { call: clipboardFiles } },
  }),
}));

const { useFolderPaste } = await import("./use-folder-paste");

const copyInto = vi.fn();
const moveInto = vi.fn();

function Folder() {
  const browserRef = useRef<HTMLDivElement>(null);
  useFolderPaste({
    browserRef,
    current: "/home",
    // The three of its handlers a paste reaches.
    dropHandlers: {
      copyInto,
      dropHostPathOf: (at: string) => at,
      moveInto,
    } as unknown as ReturnType<typeof useFolderDrop>["dropHandlers"],
    isDropOpen: true,
  });
  return <div data-testid="folder" ref={browserRef} />;
}

it.each([
  ["moves files still cut on the clipboard", true, "moved"],
  ["copies the same files copied again since they were cut", false, "copied"],
])("%s", async (_what, isCut, done) => {
  copyInto.mockReset();
  moveInto.mockReset();
  clipboardFiles.mockResolvedValue({
    files: [{ isFolder: false, path: "/other/notes.txt" }],
    isCut,
  });
  const store = createStore();
  store.set(filesCutAtom, ["/other/notes.txt"]);
  const { getByTestId } = render(
    <Provider store={store}>
      <Folder />
    </Provider>,
  );
  fireEvent.paste(getByTestId("folder"), { clipboardData: { items: [] } });
  await vi.waitFor(() => {
    expect(copyInto.mock.calls.length + moveInto.mock.calls.length).toBe(1);
  });
  expect(moveInto.mock.calls.length === 1 ? "moved" : "copied").toBe(done);
});
