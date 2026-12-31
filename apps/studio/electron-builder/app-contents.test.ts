import { describe, expect, it } from "vitest";

import {
  joinContents,
  pnpmLockPackages,
  programsIn,
  uvLockPackages,
} from "./app-contents";

const named = (packages: { name: string; version: string }[]) =>
  packages.map(({ name, version }) => `${name} ${version}`);

describe("programsIn", () => {
  it("takes each program's own version out of its license entry", () => {
    expect(
      programsIn([
        { folder: "git", version: "2.56.1-2, from dugite 3.3.2" },
        { folder: "7zip", version: "26.07" },
        { folder: "data-tools", version: "jq 1.8.2, SQLite 3.55.0" },
        { folder: "uv", version: "0.13.17" },
        { folder: "uutils", version: "coreutils 0.13.0, grep 0.2.0" },
        { folder: "react-docx", version: "1.2.3" },
      ]).map(
        ({ ecosystem, name, version }) => `${ecosystem} ${name} ${version}`,
      ),
    ).toMatchInlineSnapshot(`
      [
        "GitHub git/git 2.56.1",
        "GitHub ip7z/7zip 26.07",
        "GitHub jqlang/jq 1.8.2",
        "GitHub sqlite/sqlite 3.55.0",
        "PyPI uv 0.13.17",
        "GitHub uutils/coreutils 0.13.0",
        "GitHub uutils/grep 0.2.0",
      ]
    `);
  });
});

describe("uvLockPackages", () => {
  it("lists a skill's dependencies and theirs, without its test extra", () => {
    const lock = `version = 1

[[package]]
name = "numpy"
version = "2.4.1"
source = { registry = "https://pypi.org/simple" }

[[package]]
name = "pandas"
version = "3.0.3"
source = { registry = "https://pypi.org/simple" }
dependencies = [
    { name = "numpy", marker = "python_full_version >= '3.12'" },
]

[[package]]
name = "pytest"
version = "9.1.0"
source = { registry = "https://pypi.org/simple" }

[[package]]
name = "skill-example"
version = "0.0.0"
source = { virtual = "." }
dependencies = [
    { name = "pandas" },
]

[package.optional-dependencies]
test = [
    { name = "pytest" },
]
`;
    expect(named(uvLockPackages(lock))).toEqual([
      "numpy 2.4.1",
      "pandas 3.0.3",
    ]);
  });
});

describe("pnpmLockPackages", () => {
  it("follows production dependencies through peers and aliases", () => {
    const lock = `lockfileVersion: '9.0'
importers:
  .:
    dependencies:
      viewer:
        specifier: ^2.0.0
        version: 2.0.1(react@19.3.0)
      old-parser:
        specifier: npm:@scope/parser@1.0.0
        version: '@scope/parser@1.0.0'
    devDependencies:
      vitest:
        specifier: ^5.0.0
        version: 5.1.2
snapshots:
  '@scope/parser@1.0.0': {}
  react@19.3.0: {}
  vitest@5.1.2: {}
  viewer@2.0.1(react@19.3.0):
    dependencies:
      react: 19.3.0
`;
    expect(named(pnpmLockPackages(lock)).toSorted()).toEqual([
      "@scope/parser 1.0.0",
      "react 19.3.0",
      "viewer 2.0.1",
    ]);
  });
});

describe("joinContents", () => {
  it("keeps every place a version is, and versions apart", () => {
    const item = (version: string, place: string) => ({
      ecosystem: "npm" as const,
      in: [place],
      name: "ws",
      version,
    });
    expect(
      joinContents([
        item("8.23.4", "pdf"),
        item("8.23.4", "app"),
        item("7.5.0", "docx"),
      ]).map((each) => `${each.version} ${each.in.join("+")}`),
    ).toEqual(["7.5.0 docx", "8.23.4 app+pdf"]);
  });
});
