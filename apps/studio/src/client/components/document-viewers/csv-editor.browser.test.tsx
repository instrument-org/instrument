import { finishAllBeforeLeaving } from "@/client/lib/before-leaving";
import { flushFileWrites } from "@/client/lib/file-flush";
import { renderInBrowser } from "@/tests/render-browser";
import { type QueryClient } from "@tanstack/react-query";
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
const WITH_ZUCCHINI = PRICES.replace("Apples", "Zucchini,9\nApples");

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

/** Someone else writes the file, and the open table sees it. */
async function writeFromOutside(queryClient: QueryClient, text: string) {
  disk.text = text;
  disk.version += 1;
  await queryClient.invalidateQueries({ queryKey: ["disk-watch"] });
}

const selected = () =>
  [...document.querySelectorAll('[aria-selected="true"]')].map(
    (each) => each.textContent,
  );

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

it("goes on to the next row's cell when a row was added above the open one", async () => {
  const { queryClient } = await open();
  await userEvent.click(price("Bananas"));
  await userEvent.keyboard("22");
  await writeFromOutside(queryClient, WITH_ZUCCHINI);
  await userEvent.keyboard("{Enter}");
  await expect.element(cell("Zucchini")).toBeVisible();
  await userEvent.keyboard("33{Enter}");
  await flushFileWrites(PATH);
  expect(disk.text).toBe(
    "item,price\nZucchini,9\nApples,1\nBananas,22\nCherries,33\nDates,4\n",
  );
});

it("goes on to the next row's cell when the typed value sorts its row away", async () => {
  await open();
  await userEvent.click(page.getByRole("button", { name: "price" }));
  await userEvent.click(price("Apples"));
  await userEvent.keyboard("5{Enter}");
  await expect.poll(selected).toEqual(["2"]);
  await userEvent.keyboard("22{Enter}");
  await flushFileWrites(PATH);
  expect(disk.text).toBe(
    "item,price\nApples,5\nBananas,22\nCherries,3\nDates,4\n",
  );
});

it("deletes the row the menu was opened on when a row was added above it", async () => {
  const { queryClient } = await open();
  await userEvent.click(price("Bananas"), { button: "right" });
  await writeFromOutside(queryClient, WITH_ZUCCHINI);
  await expect.element(page.getByText("Zucchini")).toBeInTheDocument();
  await userEvent.click(page.getByText("Delete Row"));
  await flushFileWrites(PATH);
  expect(disk.text).toBe(WITH_ZUCCHINI.replace("Bananas,2\n", ""));
});

it("selects the row that takes a deleted one's place", async () => {
  await open();
  // Sorted by price, the highest first: Dates, Cherries, Bananas, Apples.
  await userEvent.click(page.getByRole("button", { name: "price" }));
  await userEvent.click(page.getByRole("button", { name: "price" }));
  await userEvent.click(cell("Cherries"), { button: "right" });
  await userEvent.click(page.getByText("Delete Row"));
  await expect.poll(selected).toEqual(["Bananas"]);
  await userEvent.keyboard("{ArrowDown}");
  await expect.poll(selected).toEqual(["Apples"]);

  await userEvent.click(cell("Apples"), { button: "right" });
  await userEvent.click(page.getByText("Delete Row"));
  await expect.poll(selected).toEqual(["Bananas"]);
});

it("clears the selection when its row is removed or filtered out", async () => {
  const { queryClient } = await open();
  await userEvent.click(price("Bananas"));
  await writeFromOutside(queryClient, PRICES.replace("Bananas,2\n", ""));
  await expect.element(page.getByText("Bananas")).not.toBeInTheDocument();
  expect(selected()).toEqual([]);

  await userEvent.click(price("Cherries"));
  await userEvent.fill(page.getByRole("textbox", { name: "Filter rows" }), "a");
  await expect.element(page.getByText("Cherries")).not.toBeInTheDocument();
  expect(selected()).toEqual([]);
});

it("types in the cell opened from the menu", async () => {
  await open();
  await userEvent.click(price("Bananas"), { button: "right" });
  await userEvent.click(page.getByText("Rename “price”"));
  await userEvent.keyboard(" each{Enter}");
  await flushFileWrites(PATH);
  expect(disk.text).toBe(PRICES.replace("price", "price each"));
});

it("goes on from a row's last cell to the next row's first on Tab, and back", async () => {
  await open();
  await userEvent.click(price("Apples"));
  // The first Tab closes an open cell, and the last leaves a selected one.
  await userEvent.keyboard("41{Tab}Pears{Tab}5{Tab}{Shift>}{Tab}{/Shift}");
  expect(selected()).toEqual(["5"]);
  await expect
    .poll(() => disk.text)
    .toBe("item,price\nApples,41\nPears,5\nCherries,3\nDates,4\n");
});
