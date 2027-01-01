import assert from "node:assert/strict";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { routesIn, routesNear, routesOf } from "./routes.mjs";

const REPO_ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "../../../../..");

const FILES = {
  "index.ts": `
    import { chats, models as listed } from "./chats";
    export const router = { chats, listed, /* a, b */ own: { deep: route } };`,
  "chats.ts": `
    const live = { asks: base.handler(async function* () { yield { a: 1, b: 2 }; }), rows };
    const parts = { byId, live: { files } };
    const computer = base.input(z.object({ x, y }));
    export const models = { live };
    export const chats = { ...parts, computer, live: { ...live, extra: rows, ...parts.live } };`,
};

void test("a router's routes are read through its imports, spreads and literals", () => {
  const routes = routesIn("index.ts", "router", {
    find: (_file, from) => `${from.slice(2)}.ts`,
    read: (file) => FILES[file],
  });
  assert.deepEqual([...new Set(routes)].sort(), [
    "chats.byId",
    "chats.computer",
    "chats.live.asks",
    "chats.live.extra",
    "chats.live.files",
    "chats.live.rows",
    "listed.live.asks",
    "listed.live.rows",
    "own.deep",
  ]);
});

void test("a wrong route is offered the ones beside it", () => {
  const routes = routesOf(REPO_ROOT);
  assert.ok(routesNear("workspace.chats.list", routes).includes("workspace.chats.live.rows"));
  assert.equal(routesNear("workspace.chats.byID", routes)[0], "workspace.chats.byId");
  assert.ok(routes.includes("preferences.setTheme"));
});
