import { finishAllBeforeLeaving } from "@/client/lib/before-leaving";
import { renderInBrowser } from "@/tests/render-browser";
import { TextWriter, Uint8ArrayReader, ZipReader } from "@zip.js/zip.js";
import { expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";

import "../../styles/globals.css";
import budgetUrl from "../../../tests/fixtures/xlsx/openpyxl-budget.xlsx?url";
import { bytesVersion } from "./xlsx-edit-session";
import { XlsxViewer } from "./xlsx-viewer";

const disk = vi.hoisted(() => ({ bytes: new Uint8Array() as Uint8Array }));

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient({
    files: {
      bytesVersion: { call: () => bytesVersion(disk.bytes) },
      writeBytes: {
        call: async (input: { data: Blob }) => {
          disk.bytes = new Uint8Array(await input.data.arrayBuffer());
          return { ok: true, version: await bytesVersion(disk.bytes) };
        },
      },
    },
  }),
}));

/** What the file has in a cell of its first sheet. */
async function cellOnDisk(name: string) {
  if (disk.bytes.length === 0) {
    return null;
  }
  const entries = await new ZipReader(
    new Uint8ArrayReader(disk.bytes),
  ).getEntries();
  const sheet = entries.find(
    ({ filename }) => filename === "xl/worksheets/sheet1.xml",
  );
  const xml = sheet?.directory ? "" : await sheet?.getData(new TextWriter());
  return new DOMParser()
    .parseFromString(xml ?? "", "application/xml")
    .querySelector(`c[r="${name}"] v`)?.textContent;
}

it("saves what is typed in an open cell when the app quits and when the workbook closes", async () => {
  const screen = await renderInBrowser(
    <div className="flex h-96 w-[48rem] flex-col">
      <XlsxViewer
        editable
        filename="budget.xlsx"
        hostPath="/shop/budget.xlsx"
        url={budgetUrl}
      />
    </div>,
  );
  const grid = screen.getByRole("grid");
  await expect.element(grid).toBeVisible();
  // In the second column, on the third row.
  await userEvent.click(grid, { position: { x: 230, y: 75 } });
  await userEvent.keyboard("91");
  await finishAllBeforeLeaving();
  expect(await cellOnDisk("B3")).toBe("91");

  // The quit was called off.
  await userEvent.keyboard("{ArrowDown}92");
  await screen.unmount();
  await expect.poll(() => cellOnDisk("B4")).toBe("92");
});
