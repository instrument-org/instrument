import engineWasmUrl from "@embedpdf/engine-runtime-wasm32/embedpdf.wasm?url";
import { finishAllBeforeLeaving } from "@/client/lib/before-leaving";
import { isToastButton, toastList } from "@/client/lib/toast-list";
import { unsavedCopyOf } from "@/client/lib/unsaved-copies";
import { type OpenEditor, saveOpenEditors } from "@/client/lib/unsaved-files";
import { renderInBrowser } from "@/tests/render-browser";
import { beforeEach, expect, it, vi } from "vitest";
import { cdp, page, userEvent } from "vitest/browser";

import { bytesVersion } from "./bytes-version";
import { pdfText } from "@/tests/pdf-file";
import { PdfViewer } from "./pdf-viewer";

vi.mock("@/client/lib/document-viewers", () => ({
  PDF_ENGINE_WASM_URL: engineWasmUrl,
}));

type Bytes = Uint8Array<ArrayBuffer>;

/**
 * The one file on disk, and what is kept of its unsaved edits. Each test has
 * a path of its own, since a viewer left at the end of one keeps its edits
 * after the next has begun.
 */
const disk = vi.hoisted(() => ({
  bytes: new Uint8Array() as Uint8Array<ArrayBuffer>,
  isFull: false,
  kept: new Map<string, { baseVersion: string; data: Blob }>(),
  path: "",
}));

vi.mock("@/client/rpc/client", async (original) => {
  const actual = await original<typeof import("@/client/rpc/client")>();
  const files = {
    dropUnsavedEdits: {
      call: async ({ path }: { path: string }) => {
        disk.kept.delete(path);
      },
    },
    keepUnsavedEdits: {
      call: async ({
        path,
        ...kept
      }: {
        baseVersion: string;
        data: Blob;
        path: string;
      }) => {
        if (disk.isFull) {
          throw new Error("ENOSPC");
        }
        disk.kept.set(path, kept);
      },
    },
    unsavedEdits: {
      call: async ({ path }: { path: string }) => disk.kept.get(path) ?? null,
    },
    writeBytes: {
      call: async (input: { baseVersion: string; data: Blob }) => {
        const version = await bytesVersion(disk.bytes);
        if (version !== input.baseVersion) {
          return { ok: false, version };
        }
        disk.bytes = new Uint8Array(await input.data.arrayBuffer());
        return { ok: true, version: await bytesVersion(disk.bytes) };
      },
    },
  };
  return {
    ...actual,
    rpcClient: new Proxy(actual.rpcClient, {
      get: (target, key, receiver) =>
        key === "files" ? files : Reflect.get(target, key, receiver),
    }),
  };
});

const LOOK =
  "<< /Type /XObject /Subtype /Form /BBox [0 0 200 24] /Length 0 >>\nstream\n\nendstream";

/** A one-page form with a name, a box to tick and a place to sign, its name filled in with `name`. */
function formOf(name = ""): Bytes {
  const text = pdfText([
    "<< /Type /Catalog /Pages 2 0 R /AcroForm << /Fields [4 0 R 5 0 R 6 0 R] /DA (/Helv 12 Tf 0 g) /DR << /Font << /Helv 7 0 R >> >> >> >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Annots [4 0 R 5 0 R 6 0 R] >>",
    `<< /Type /Annot /Subtype /Widget /FT /Tx /T (name) /V (${name}) /DA (/Helv 12 Tf 0 g) /F 4 /P 3 0 R /Rect [100 700 300 724] /AP << /N 8 0 R >> >>`,
    "<< /Type /Annot /Subtype /Widget /FT /Btn /T (agree) /V /Off /AS /Off /F 4 /P 3 0 R /Rect [100 650 120 670] /AP << /N << /Yes 8 0 R /Off 8 0 R >> >> >>",
    "<< /Type /Annot /Subtype /Widget /FT /Sig /T (approval) /F 4 /P 3 0 R /Rect [100 560 300 620] >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    LOOK,
  ]);
  return new TextEncoder().encode(text);
}

const urlOf = (bytes: Bytes) =>
  URL.createObjectURL(new Blob([bytes], { type: "application/pdf" }));

const viewer = (url: string, props: { editable?: boolean } = {}) => (
  <div className="relative flex flex-col" style={{ height: 600, width: 760 }}>
    <PdfViewer
      editable
      filename="form.pdf"
      hostPath={disk.path}
      url={url}
      {...props}
    />
  </div>
);

const nameField = page.getByRole("textbox", { name: "name" });
const agree = page.getByRole("checkbox", { name: "agree" });
const save = page.getByRole("button", { exact: true, name: "Save" });
const toasts = () =>
  toastList
    .getToasts()
    .filter(({ leaving }) => leaving === undefined)
    .map(({ title }) => title);

/** Checks what a file has in its name and its box, as another viewer reads it. */
async function expectForm(
  bytes: Bytes,
  { isAgreed, name }: { isAgreed: boolean; name: string },
) {
  disk.kept.delete(disk.path);
  await renderInBrowser(viewer(urlOf(bytes)));
  await expect.element(nameField, { timeout: 10_000 }).toHaveValue(name);
  if (isAgreed) {
    await expect.element(agree).toBeChecked();
  } else {
    await expect.element(agree).not.toBeChecked();
  }
}

beforeEach(() => {
  disk.bytes = formOf();
  disk.isFull = false;
  disk.path = `/forms/${crypto.randomUUID()}.pdf`;
  toastList.dismiss();
});

it("writes a filled-in form to the file only on Save", async () => {
  const before = disk.bytes;
  const screen = await renderInBrowser(viewer(urlOf(disk.bytes)));
  await userEvent.click(nameField);
  expect(save.query()).toBeNull();
  await userEvent.keyboard("Rowan Ash");
  await userEvent.click(agree);
  await expect.element(agree).toBeChecked();
  await expect.poll(() => disk.kept.has(disk.path)).toBe(true);
  expect(disk.bytes).toBe(before);

  await userEvent.keyboard("{ControlOrMeta>}s{/ControlOrMeta}");
  await expect.poll(() => disk.bytes).not.toBe(before);
  await expect.element(save).not.toBeInTheDocument();
  expect(disk.kept.has(disk.path)).toBe(false);
  // What was there is still there, with the changes after it.
  expect(disk.bytes.slice(0, before.length)).toEqual(before);
  await screen.unmount();
  await expectForm(disk.bytes, { isAgreed: true, name: "Rowan Ash" });
});

it("keeps a word still being typed when the file is left, and opens with it", async () => {
  const before = disk.bytes;
  const first = await renderInBrowser(viewer(urlOf(disk.bytes)));
  await userEvent.click(nameField);
  await userEvent.keyboard("Rowan");
  await first.unmount();
  await expect.poll(toasts).toEqual(["Unsaved changes"]);
  expect(disk.bytes).toBe(before);

  await renderInBrowser(viewer(urlOf(disk.bytes)));
  await expect.element(nameField, { timeout: 10_000 }).toHaveValue("Rowan");
  expect(toasts()).toEqual([]);
  await userEvent.click(save);
  await expect.poll(() => disk.bytes).not.toBe(before);
});

it("keeps what is being typed as the window goes", async () => {
  await renderInBrowser(viewer(urlOf(disk.bytes)));
  await userEvent.click(nameField);
  await userEvent.keyboard("Rowan");
  await finishAllBeforeLeaving();
  expect(disk.kept.has(disk.path)).toBe(true);
});

it("has a close ask about edits only while they can't be kept", async () => {
  const unsavedOnClose = () =>
    new Promise<OpenEditor[]>((resolve) => {
      saveOpenEditors("all", resolve);
    });
  const screen = await renderInBrowser(viewer(urlOf(disk.bytes)));
  await userEvent.click(nameField);
  await userEvent.keyboard("Rowan");
  expect(await unsavedOnClose()).toEqual([]);
  expect(disk.kept.has(disk.path)).toBe(true);

  disk.isFull = true;
  await userEvent.click(nameField);
  await userEvent.keyboard(" Ash");
  const [unsaved] = await unsavedOnClose();
  expect(unsaved?.hostPath).toBe(disk.path);
  expect(unsaved?.hasFailed()).toBe(true);

  unsaved?.discard();
  expect(await unsavedOnClose()).toEqual([]);
  await screen.unmount();
});

it("never saves over what something else wrote, and has both", async () => {
  const screen = await renderInBrowser(viewer(urlOf(disk.bytes)));
  await userEvent.click(nameField);
  await userEvent.keyboard("Rowan");
  const theirs = formOf("Wren");
  disk.bytes = theirs;
  await screen.rerender(viewer(urlOf(theirs)));
  await expect
    .poll(toasts)
    .toContain("This file has changed since you opened it");
  await userEvent.click(save);
  await expect.element(save).toBeEnabled();
  expect(disk.bytes).toBe(theirs);
  const mine = await unsavedCopyOf(disk.path);
  await screen.unmount();
  await expectForm(mine ?? theirs, { isAgreed: false, name: "Rowan" });
});

it("goes back to the file on Discard, and to the edits on Undo", async () => {
  await renderInBrowser(viewer(urlOf(disk.bytes)));
  await userEvent.click(nameField);
  await userEvent.keyboard("Rowan");
  await userEvent.click(
    page.getByRole("button", { name: "More ways to save" }),
  );
  await userEvent.click(
    page.getByRole("menuitem", { name: "Discard Changes" }),
  );
  await expect.element(nameField, { timeout: 10_000 }).toHaveValue("");
  await expect.element(save).not.toBeInTheDocument();

  const [discarded] = toastList.getToasts();
  expect(discarded?.title).toBe("Changes discarded");
  if (isToastButton(discarded?.action)) {
    discarded.action.onClick(
      // The toast hands over the press, which this action does not read.
      new MouseEvent("click") as never,
    );
  }
  await expect.element(nameField, { timeout: 10_000 }).toHaveValue("Rowan");
  await expect.element(save).toBeInTheDocument();
});

/** Draws a line across the open pad, and puts it to use. */
async function drawSignature() {
  const pad = page.getByRole("img", { name: "Draw your signature" });
  await expect.element(pad).toBeInTheDocument();
  const frame = window.frameElement?.getBoundingClientRect() ?? new DOMRect();
  const box = pad.element().getBoundingClientRect();
  const session = cdp();
  const send = (
    type: "mouseMoved" | "mousePressed" | "mouseReleased",
    share: number,
  ) =>
    session.send("Input.dispatchMouseEvent", {
      button: "left",
      buttons: type === "mouseReleased" ? 0 : 1,
      clickCount: 1,
      type,
      x: frame.left + box.left + box.width * share,
      y: frame.top + box.top + box.height * (0.3 + share / 3),
    });
  await send("mousePressed", 0.2);
  for (const share of [0.3, 0.5, 0.7]) {
    await send("mouseMoved", share);
  }
  await send("mouseReleased", 0.7);
  await userEvent.click(page.getByRole("button", { name: "Add signature" }));
}

const writtenText = () => new TextDecoder("latin1").decode(disk.bytes);

it("puts one drawn signature where the page is clicked", async () => {
  await renderInBrowser(viewer(urlOf(disk.bytes)));
  await expect.element(nameField, { timeout: 10_000 }).toBeInTheDocument();
  const sign = page.getByRole("button", { name: "Sign" });
  await userEvent.click(sign);
  await drawSignature();
  await expect.element(sign).toHaveAttribute("aria-pressed", "true");
  const paper = document.querySelector("[data-pdf-page]") ?? document.body;
  await userEvent.click(paper, { position: { x: 300, y: 330 } });
  // The next click is an ordinary one.
  await expect.element(sign).toHaveAttribute("aria-pressed", "false");
  await userEvent.click(paper, { position: { x: 500, y: 400 } });
  await userEvent.click(save);
  await expect.poll(writtenText).toMatch(/\/Subtype\s*\/Stamp/);
  expect(writtenText().match(/\/Subtype\s*\/Stamp/g)).toHaveLength(1);
});

it("has a deleted signature to save again once it is undone", async () => {
  await renderInBrowser(viewer(urlOf(disk.bytes)));
  await expect.element(nameField, { timeout: 10_000 }).toBeInTheDocument();
  await userEvent.click(page.getByRole("button", { name: "Sign" }));
  await drawSignature();
  const paper = document.querySelector("[data-pdf-page]") ?? document.body;
  await userEvent.click(paper, { position: { x: 300, y: 330 } });
  await expect.element(save).toBeInTheDocument();
  await userEvent.keyboard("{Backspace}");
  // The document is as it is on disk again.
  await expect.element(save).not.toBeInTheDocument();
  await userEvent.keyboard("{ControlOrMeta>}z{/ControlOrMeta}");
  await userEvent.click(save);
  await expect.poll(writtenText).toMatch(/\/Subtype\s*\/Stamp/);
});

it("signs a form's signature field pressed", async () => {
  await renderInBrowser(viewer(urlOf(disk.bytes)));
  await userEvent.click(page.getByRole("button", { name: /approval/ }));
  await drawSignature();
  await userEvent.click(save);
  // The field shows the drawing, and nothing is certified.
  await expect
    .poll(writtenText)
    .toMatch(/\/AP[^\n]*\/T\(approval\)|\/T\(approval\)[^\n]*\/AP/);
  expect(writtenText()).not.toMatch(/\/ByteRange/);
});

it("only reads a file shown at a glance", async () => {
  await renderInBrowser(viewer(urlOf(disk.bytes), { editable: false }));
  await vi.waitFor(
    () => {
      expect(document.querySelector("[data-pdf-page] img")).not.toBeNull();
    },
    { timeout: 10_000 },
  );
  expect(nameField.query()).toBeNull();
  expect(page.getByRole("button", { name: "Sign" }).query()).toBeNull();
});
