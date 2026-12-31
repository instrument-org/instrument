import { finishAllBeforeLeaving } from "@/client/lib/before-leaving";
import { renderInBrowser } from "@/tests/render-browser";
import { expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import "../../styles/globals.css";
import { CsvEditor } from "./csv-editor";

const disk = vi.hoisted(() => ({ text: "", version: 0 }));

vi.mock("@/client/rpc/client", async () => {
  const read = () => ({
    content: disk.text,
    saveable: true,
    version: String(disk.version),
  });
  return {
    rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient(
      {
        files: {
          live: {
            info: {
              experimental_liveOptions: () => ({
                queryFn: () => ({ modifiedAt: disk.version }),
                queryKey: ["disk-watch"],
              }),
            },
          },
          write: {
            call: (input: { baseVersion: string; content: string }) => {
              if (input.baseVersion !== String(disk.version)) {
                return Promise.resolve({ ...read(), ok: false });
              }
              disk.text = input.content;
              disk.version += 1;
              return Promise.resolve({
                ok: true,
                version: String(disk.version),
              });
            },
          },
        },
      },
      {
        call: (route) => (route === "files.read" ? read() : undefined),
        query: (route) => (route === "files.read" ? read() : undefined),
      },
    ),
  };
});

const PATH = "/shop/prices.csv";
const PRICES = "item,price\nApples,1\nBananas,2\nCherries,3\nDates,4\n";

async function open() {
  disk.text = PRICES;
  disk.version = 0;
  const screen = await renderInBrowser(
    <div className="flex h-96 w-[48rem] flex-col">
      <CsvEditor filename="prices.csv" hostPath={PATH} />
    </div>,
  );
  await expect.element(cell("Bananas")).toBeVisible();
  return screen;
}

const cell = (text: string) => page.getByRole("gridcell", { name: text });

/** The price beside an item: the cell after its name. */
function price(item: string) {
  const beside = cell(item).element().nextElementSibling;
  if (!(beside instanceof HTMLElement)) {
    throw new Error(`No price beside ${item}`);
  }
  return page.elementLocator(beside);
}

it("saves what is typed in an open cell when the app quits and when the table closes", async () => {
  const screen = await open();
  await userEvent.click(price("Bananas"));
  await userEvent.keyboard("22");
  await finishAllBeforeLeaving();
  expect(disk.text).toBe(PRICES.replace("Bananas,2", "Bananas,22"));

  // The quit was called off.
  await userEvent.click(price("Cherries"));
  await userEvent.keyboard("33");
  await screen.unmount();
  await expect
    .poll(() => disk.text)
    .toBe("item,price\nApples,1\nBananas,22\nCherries,33\nDates,4\n");
});
