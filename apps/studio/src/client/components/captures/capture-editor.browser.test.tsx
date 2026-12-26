// React hands a key pressed in "Discard changes?" on to the editor it was
// asked over, whose own Return saves. Marking a picture takes a real canvas.
import { createStore } from "jotai";
import { expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

// Relative for oxlint, as in capture-layer.browser.test.tsx.
import { renderInBrowser } from "../../../tests/render-browser";
import { CaptureEditor } from "./capture-editor";
import { captureEditorAtom } from "./capture-store";

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient(),
}));

vi.mock("@/shared/captures", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/shared/captures")>()),
  // The editor adds to the address, which lands in the fragment here.
  captureUrl: () =>
    `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300"/>')}#`,
}));

it("asks before discarding a crop, and Return there discards it", async () => {
  // Saving starts by making the picture, before anything it waits on.
  const makePicture = vi.spyOn(HTMLCanvasElement.prototype, "toBlob");
  const capture = { name: "capture.png", path: "/capture.png", stamp: 1 };
  const store = createStore();
  store.set(captureEditorAtom, capture);
  await renderInBrowser(<CaptureEditor capture={capture} />, { store });

  const canvas = document.querySelector("canvas");
  if (!canvas) {
    throw new Error("no canvas");
  }
  await vi.waitFor(() => {
    expect(canvas.width).toBe(400);
  });
  await userEvent.dragAndDrop(canvas, canvas, {
    sourcePosition: { x: 20, y: 20 },
    targetPosition: { x: 200, y: 150 },
  });
  await expect.element(page.getByText("Click to clear the crop")).toBeVisible();

  await userEvent.keyboard("{Escape}");
  await expect.element(page.getByText("Discard changes?")).toBeVisible();
  expect(store.get(captureEditorAtom)).toEqual(capture);

  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => {
    expect(store.get(captureEditorAtom)).toBeNull();
  });
  expect(makePicture).not.toHaveBeenCalled();
});
