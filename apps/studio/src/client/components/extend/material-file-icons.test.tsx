import { beforeAll, expect, it } from "vitest";

import { resolveFileTypeIcon } from "@/client/components/extend/file-system-icons";
import { loadMaterialFileIcons } from "@/client/components/extend/material-file-icons";

beforeAll(async () => {
  await loadMaterialFileIcons();
});

it.each([
  // Blank pages in the set, filled in by Material.
  ["sprite.aseprite", "material-file-icon-image"],
  ["passwords.kdbx", "material-file-icon-database"],
  ["MainMenu.xib", "material-file-icon-xml"],
  // The set's own icons, preferred to Material's.
  ["report.pdf", "file-system-icon-pdf"],
  ["deck.key", "file-system-icon-presentation"],
  ["budget.numbers", "file-system-icon-numbers"],
  ["index.html", "file-system-icon-html"],
  // Brand marks Material draws better.
  ["poster.psd", "material-file-icon-adobe-photoshop"],
  ["logo.AI", "material-file-icon-adobe-illustrator"],
  ["homepage.fig", "material-file-icon-figma"],
  ["app.sketch", "material-file-icon-sketch"],
  // Neither knows it.
  ["notes.qqqq", "file-tree-builtin-default"],
])("draws %s with %s", (fileName, icon) => {
  expect(resolveFileTypeIcon(fileName).name).toBe(icon);
});

it("fills in a blank page from the type the file is known by", () => {
  expect(resolveFileTypeIcon("download", "aseprite").name).toBe(
    "material-file-icon-image",
  );
});
