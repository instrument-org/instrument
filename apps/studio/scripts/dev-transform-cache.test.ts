import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { beforeEach, expect, it } from "vitest";

import { transformSalt } from "./dev-transform-cache.ts";

let root: string;
const lockfile = () => path.join(root, "pnpm-lock.yaml");

/** Installs a package for `dependent`, as the folder `node_modules` finds it in. */
function install(
  dependent: string,
  name: string,
  manifest: { dependencies?: Record<string, string>; version: string },
) {
  const folder = path.join(dependent, "node_modules", name);
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(
    path.join(folder, "package.json"),
    JSON.stringify({ name, ...manifest }),
  );
  return folder;
}

const salt = () =>
  transformSalt(root, {
    files: [],
    lockfile: lockfile(),
    packages: ["compiler"],
  });

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "transform-salt-"));
  const compiler = install(root, "compiler", {
    dependencies: { "@scope/parser": "^1.0.0" },
    version: "1.0.0",
  });
  install(compiler, "@scope/parser", { version: "1.0.0" });
  fs.writeFileSync(lockfile(), "lockfileVersion: '9.0'\n");
});

it("changes with a package the compiler depends on", () => {
  const before = salt();
  install(path.join(root, "node_modules/compiler"), "@scope/parser", {
    version: "1.0.1",
  });
  expect(salt()).not.toBe(before);
});

it("changes with a patch to such a package, and with nothing else in the lockfile", () => {
  const before = salt();
  const withPatch = (line: string) =>
    fs.writeFileSync(
      lockfile(),
      `lockfileVersion: '9.0'\n\npatchedDependencies:\n  ${line}\n\nimporters: {}\n`,
    );
  withPatch("'@scope/other@1.0.0': abc");
  expect(salt()).toBe(before);
  withPatch("'@scope/parser@1.0.0': abc");
  expect(salt()).not.toBe(before);
});
