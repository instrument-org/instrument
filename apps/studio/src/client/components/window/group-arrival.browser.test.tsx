// First: React reads the counter's hook as it loads.
import { settled } from "@/tests/render-count";
import { renderAppWindow } from "@/tests/app-window";
import { getDefaultStore } from "jotai";
import { expect, it, vi } from "vitest";

import { groupOnScreenAtom } from "./window-tabs";

// What main sends the window over its command stream, as a test can feed it.
const stream = vi.hoisted(() => {
  const queued: unknown[] = [];
  let wake: (() => void) | undefined;
  return {
    push(command: unknown) {
      queued.push(command);
      wake?.();
    },
    async *read() {
      for (;;) {
        const next = queued.shift();
        if (next !== undefined) {
          yield next;
          continue;
        }
        await new Promise<void>((resolve) => {
          wake = resolve;
        });
      }
    },
  };
});

// The real client, but for the window's command stream, which the test feeds.
vi.mock("@/client/rpc/client", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/client/rpc/client")>();
  const commands = { call: () => Promise.resolve(stream.read()) };
  const events = new Proxy(real.rpcClient.window.events, {
    get: (target, key, receiver) =>
      key === "command" ? commands : Reflect.get(target, key, receiver),
  });
  const windowRoutes = new Proxy(real.rpcClient.window, {
    get: (target, key, receiver) =>
      key === "events" ? events : Reflect.get(target, key, receiver),
  });
  return {
    ...real,
    rpcClient: new Proxy(real.rpcClient, {
      get: (target, key, receiver) =>
        key === "window" ? windowRoutes : Reflect.get(target, key, receiver),
    }),
  };
});

const FOLDER = "/files?path=Pictures&root=%7E&view=columns";

/** A folder a link from outside the app names, in a group of its own; resolves once that group is up and has settled in. */
async function linkFolderFromOutside(before: string | undefined) {
  stream.push({ fromOutside: true, href: FOLDER, type: "openScreen" });
  await expect
    .poll(() => getDefaultStore().get(groupOnScreenAtom))
    .not.toBe(before);
  const up = document.querySelector<HTMLElement>(
    "[data-app-tab-active] [data-group-up]",
  );
  const settle = up?.getAnimations() ?? [];
  expect(settle).not.toEqual([]);
  await Promise.all(settle.map((animation) => animation.finished));
  await settled();
}

function rowOf(group: string | undefined) {
  const row = document.querySelector<HTMLElement>(
    `[data-group-row="${CSS.escape(group ?? "")}"]`,
  );
  if (!row) {
    throw new Error(`No sidebar row for ${String(group)}`);
  }
  return row;
}

it("marks only the group a link from outside brought up", async () => {
  await renderAppWindow();
  window.__studioDrive?.goto("/release-notes");
  await settled();
  const before = getDefaultStore().get(groupOnScreenAtom);
  await linkFolderFromOutside(before);
  // The group left looks as any other row does: no ring beside the group up.
  expect(getComputedStyle(rowOf(before)).boxShadow).toBe("none");
});

it("fits the folder's path in the bar of a group that settled in", async () => {
  await renderAppWindow();
  window.__studioDrive?.goto("/release-notes");
  await settled();
  await linkFolderFromOutside(getDefaultStore().get(groupOnScreenAtom));
  const trail = [
    ...document.querySelectorAll<HTMLElement>(
      "[data-app-tab-active] [data-group-up] span",
    ),
  ].find(
    (span) =>
      span.className.includes("interpolate-size") && span.checkVisibility(),
  );
  expect(trail).toBeDefined();
  // The whole path shows from its start: nothing folded to a ··· and
  // nothing scrolled off the front.
  const folded = [...(trail?.querySelectorAll("span") ?? [])].filter(
    (span) =>
      span.textContent === "···" &&
      span.checkVisibility({ visibilityProperty: true }),
  );
  expect(folded).toEqual([]);
  expect(trail?.scrollLeft).toBe(0);
  expect(trail?.scrollWidth).toBeLessThanOrEqual(trail?.clientWidth ?? 0);
});
